import { randomUUID } from 'node:crypto';
import {
  DEFAULT_LOYALTY_CONFIG,
  calculateReturn,
  emptyReturnHistory,
  isLooseUnit,
  periodBounds,
  reconcilePeriodPoints,
  remainingReturnable,
  type ReturnHistory,
} from '@retail-pos/core';
import { PAYMENT_METHODS } from '../customers/types';
import { UniqueViolationError, type Repos, type UnitOfWork } from '../store';
import type { ReturnInput, SaleRecord, SaleReturnRecord } from './types';
import type { Staff } from './service';

export type ReturnErrorCode = 'VALIDATION_FAILED' | 'NOT_FOUND' | 'RETURN_EXCEEDS_SOLD';

export class ReturnError extends Error {
  constructor(
    public readonly code: ReturnErrorCode,
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'ReturnError';
  }
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const milli = (q: number): number => Math.round(q * 1000);

/** Rebuilds "what already came back" from the stored returns of a bill. */
function historyOf(sale: SaleRecord, returns: SaleReturnRecord[]): ReturnHistory {
  const history = emptyReturnHistory(toReturnable(sale));
  for (const r of returns) {
    for (const l of r.lines) {
      const h = history.lines[l.lineNo - 1]!;
      h.quantity = (milli(h.quantity) + milli(l.quantity)) / 1000;
      h.base += l.refundBase;
      h.cost += l.cost;
      history.base += l.refundBase;
    }
    history.refunded += r.refundTotal;
    history.creditReversed += r.creditReversed;
    history.pointsRestored += r.pointsRestored;
    history.earnedPointsReversed += Math.max(0, -r.loyaltyAdjustment);
  }
  return history;
}

const toReturnable = (sale: SaleRecord) => ({
  lines: sale.lines.map((l) => ({ quantity: l.quantity, net: l.net, cost: l.cost })),
  netTotal: sale.netTotal,
  loyaltyRedeemed: sale.loyaltyRedeemed,
  loyaltyRedeemedAmount: sale.loyaltyRedeemedAmount,
  creditAmount: sale.creditAmount,
  loyaltyEarned: sale.loyaltyEarned,
});

export class ReturnsService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly now: () => Date,
  ) {}

  /**
   * Takes goods back from one bill. Stock, udhaar, points and the return record are written in ONE
   * transaction. The bill is locked, so two returns of the same bill take turns and can never return more than was sold.
   */
  async createReturn(staff: Staff, saleId: string, input: ReturnInput): Promise<{ ret: SaleReturnRecord; created: boolean }> {
    const { branchId } = staff;
    if (!input.clientId) throw new ReturnError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);

    const replay = await this.uow.run((r) => r.sales.findReturnByClientId(branchId, input.clientId));
    if (replay) return { ret: replay, created: false };

    this.validateShape(input);

    try {
      return await this.uow.run((r) => this.write(r, staff, saleId, input));
    } catch (err) {
      if (err instanceof UniqueViolationError && err.constraint === 'sale_returns_branch_client_uq') {
        const winner = await this.uow.run((r) => r.sales.findReturnByClientId(branchId, input.clientId));
        if (winner) return { ret: winner, created: false };
      }
      throw err;
    }
  }

  async listReturns(branchId: string, saleId: string): Promise<SaleReturnRecord[]> {
    return this.uow.run(async (r) => {
      if (!(await r.sales.findSale(branchId, saleId))) throw new ReturnError('NOT_FOUND');
      return r.sales.listReturns(branchId, saleId);
    });
  }

  private validateShape(input: ReturnInput): void {
    const errors = new Set<string>();
    if (!Array.isArray(input.items) || input.items.length === 0) errors.add('EMPTY_RETURN');
    const seen = new Set<number>();
    for (const item of input.items ?? []) {
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) errors.add('QUANTITY_INVALID');
      if (!Number.isInteger(item.lineNo) || item.lineNo < 1) errors.add('LINE_INVALID');
      else if (seen.has(item.lineNo)) errors.add('LINE_REPEATED');
      seen.add(item.lineNo);
    }
    if (input.refundMethod !== undefined && !PAYMENT_METHODS.includes(input.refundMethod)) errors.add('REFUND_METHOD_INVALID');
    if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > 500)) errors.add('REASON_INVALID');
    if (errors.size > 0) throw new ReturnError('VALIDATION_FAILED', [...errors]);
  }

  private async write(r: Repos, staff: Staff, saleId: string, input: ReturnInput): Promise<{ ret: SaleReturnRecord; created: boolean }> {
    const { branchId } = staff;
    const sale = await r.sales.findSaleForUpdate(branchId, saleId);
    if (!sale) throw new ReturnError('NOT_FOUND');

    if (input.items.some((i) => i.lineNo > sale.lines.length)) throw new ReturnError('VALIDATION_FAILED', ['LINE_INVALID']);

    // Whole pieces only for items sold by the piece.
    const products = await Promise.all(input.items.map((i) => r.products.findProduct(branchId, sale.lines[i.lineNo - 1]!.productId)));
    if (input.items.some((i, idx) => !isLooseUnit(products[idx]!.unit) && !Number.isInteger(i.quantity))) {
      throw new ReturnError('VALIDATION_FAILED', ['QUANTITY_INVALID']);
    }

    const customer = sale.customerId ? await r.customers.findCustomerForUpdate(branchId, sale.customerId) : undefined;

    const earlier = await r.sales.listReturns(branchId, sale.id);
    const history = historyOf(sale, earlier);
    const left = remainingReturnable(sale, history);
    const tooMany = input.items.filter((i) => milli(i.quantity) > milli(left[i.lineNo - 1]!)).map((i) => String(i.lineNo));
    if (tooMany.length > 0) throw new ReturnError('RETURN_EXCEEDS_SOLD', tooMany);

    const calc = calculateReturn(toReturnable(sale), history, input.items.map((i) => ({ lineNo: i.lineNo, quantity: i.quantity })));

    const createdAt = this.now().toISOString();
    const restockOf = new Map(input.items.map((i) => [i.lineNo, i.restock !== false]));
    const config = (await r.settings.getLoyalty(branchId)) ?? { ...DEFAULT_LOYALTY_CONFIG };

    const ret: SaleReturnRecord = {
      id: randomUUID(),
      branchId,
      saleId: sale.id,
      returnNo: `${sale.receiptNo}-R${earlier.length + 1}`,
      clientId: input.clientId,
      userId: staff.id,
      createdAt,
      ...(input.reason !== undefined && input.reason !== '' && { reason: input.reason }),
      lines: calc.lines.map((l) => ({
        lineNo: l.lineNo,
        productId: sale.lines[l.lineNo - 1]!.productId,
        name: sale.lines[l.lineNo - 1]!.name,
        quantity: l.quantity,
        refundBase: l.base,
        cost: l.cost,
        restocked: restockOf.get(l.lineNo) ?? true,
      })),
      refundTotal: calc.refundTotal,
      creditReversed: calc.creditReversed,
      cashRefund: calc.cashRefund,
      refundMethod: input.refundMethod ?? 'CASH',
      pointsRestored: calc.pointsRestored,
      loyaltyAdjustment: 0,
      costReturned: calc.costReturned,
    };

    // Points: PER_BILL takes back a share of what the bill earned; MONTHLY re-checks the whole month.
    let adjustment = 0;
    if (customer && sale.customerId) {
      if (config.mode === 'PER_BILL') {
        adjustment = -calc.earnedPointsReversed;
      } else if (config.enabled) {
        adjustment = await this.monthlyAdjustment(r, branchId, sale, ret, config);
      }
    }
    ret.loyaltyAdjustment = adjustment;

    await r.sales.insertReturn(ret);

    for (const line of ret.lines) {
      await r.products.insertMovement({ id: randomUUID(), branchId, productId: line.productId, quantity: line.quantity, kind: 'RETURN', createdAt });
      if (!line.restocked) {
        await r.products.insertMovement({ id: randomUUID(), branchId, productId: line.productId, quantity: -line.quantity, kind: 'DAMAGE', createdAt });
      }
    }

    if (customer) {
      if (ret.creditReversed > 0) {
        await r.customers.insertLedger({ id: randomUUID(), branchId, customerId: customer.id, type: 'RETURN', amount: -ret.creditReversed, saleId: sale.id, createdAt });
      }
      if (ret.pointsRestored > 0) {
        await r.customers.insertLoyalty({ id: randomUUID(), branchId, customerId: customer.id, type: 'RESTORE', points: ret.pointsRestored, saleId: sale.id, createdAt });
      }
      if (adjustment !== 0) {
        await r.customers.insertLoyalty({ id: randomUUID(), branchId, customerId: customer.id, type: 'REVERSAL', points: adjustment, saleId: sale.id, createdAt });
      }
    }

    return { ret, created: true };
  }

  /** MONTHLY mode: points the customer is entitled to for the sale's month, after refunds, minus what the month already earned. */
  private async monthlyAdjustment(r: Repos, branchId: string, sale: SaleRecord, current: SaleReturnRecord, config: Parameters<typeof reconcilePeriodPoints>[2]): Promise<number> {
    const customerId = sale.customerId!;
    const { start, endExclusive } = periodBounds(new Date(sale.soldAt));
    const inPeriod = (iso: string) => new Date(iso) >= start && new Date(iso) < endExclusive;

    const sales = await r.sales.listCustomerSales(branchId, customerId);
    const monthSales = new Map(sales.filter((s) => inPeriod(s.soldAt)).map((s) => [s.id, s]));
    const refunded = sum((await r.sales.listCustomerReturns(branchId, customerId)).filter((x) => monthSales.has(x.saleId)).map((x) => x.refundTotal)) + current.refundTotal;
    const spend = sum([...monthSales.values()].map((s) => s.netTotal)) - refunded;

    const earned = sum(
      (await r.customers.listLoyalty(branchId, customerId))
        .filter((t) => (t.type === 'EARN' || t.type === 'REVERSAL') && monthSales.has(t.saleId ?? ''))
        .map((t) => t.points),
    );
    return reconcilePeriodPoints(spend, earned, config);
  }
}
