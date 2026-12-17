import { randomUUID } from 'node:crypto';
import {
  DEFAULT_LOYALTY_CONFIG,
  applyDiscount,
  calculateSale,
  can,
  dayBounds,
  discountExceedsCashierLimit,
  isLooseUnit,
  periodBounds,
  remainingAllowance,
  type Discount,
  type PeriodContext,
  type Role,
} from '@retail-pos/core';
import { PAYMENT_METHODS } from '../customers/types';
import type { ProductRecord } from '../products/types';
import { UniqueViolationError, type Repos, type UnitOfWork } from '../store';
import type { SaleInput, SaleRecord } from './types';

export type SaleErrorCode =
  | 'VALIDATION_FAILED'
  | 'PRODUCT_NOT_FOUND'
  | 'CUSTOMER_NOT_FOUND'
  | 'CUSTOMER_REQUIRED'
  | 'DISCOUNT_LIMIT_EXCEEDED'
  | 'PURCHASE_LIMIT_EXCEEDED'
  | 'PAYMENT_MISMATCH'
  | 'CREDIT_LIMIT_EXCEEDED'
  | 'NOT_FOUND';

export class SaleError extends Error {
  constructor(
    public readonly code: SaleErrorCode,
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'SaleError';
  }
}

export interface Staff {
  id: string;
  branchId: string;
  role: Role;
  /** Cashiers only. */
  maxDiscountPercent?: number;
}

/** A device clock may run a little fast; anything further ahead than this is rejected. */
const FUTURE_TOLERANCE_MS = 5 * 60_000;
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

function discountIsValid(d: Discount | undefined): boolean {
  if (!d) return true;
  try {
    applyDiscount(1_000_000, d);
    return true;
  } catch {
    return false;
  }
}

export class SalesService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly now: () => Date,
  ) {}

  /**
   * Saves a bill. Everything (bill, stock, udhaar, points, receipt number) is written in ONE
   * database transaction: either the whole bill exists or nothing does.
   */
  async createSale(staff: Staff, input: SaleInput): Promise<{ sale: SaleRecord; created: boolean }> {
    const { branchId } = staff;

    if (!input.clientId) throw new SaleError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);

    // A retry from an offline device must not sell the same goods twice.
    const replay = await this.uow.run((r) => r.sales.findByClientId(branchId, input.clientId));
    if (replay) return { sale: replay, created: false };

    const soldAt = this.parseSoldAt(input.soldAt);
    this.validateShape(input, soldAt);

    try {
      return await this.uow.run((r) => this.writeSale(r, staff, input, soldAt));
    } catch (err) {
      // Two devices sent the same bill at the same moment: the database let only one through.
      if (err instanceof UniqueViolationError && err.constraint === 'sales_branch_client_uq') {
        const winner = await this.uow.run((r) => r.sales.findByClientId(branchId, input.clientId));
        if (winner) return { sale: winner, created: false };
      }
      throw err;
    }
  }

  /**
   * The actual write, given a transaction's repos -- public so a caller already inside its own
   * `uow.run` (OrderService.complete, turning a picked-up order into a real sale) can call it
   * directly instead of nesting a second, separate transaction. `createSale` above is the normal
   * entry point for a plain `POST /sales`; this is for a caller that must do more in the same
   * transaction.
   */
  async writeSale(r: Repos, staff: Staff, input: SaleInput, soldAt: Date): Promise<{ sale: SaleRecord; created: boolean }> {
    const { branchId } = staff;
    const { products, customers, sales } = r;

    const creditAmount = input.creditAmount ?? 0;
    const redeemPoints = input.redeemPoints ?? 0;
    if ((creditAmount > 0 || redeemPoints > 0) && !input.customerId) throw new SaleError('CUSTOMER_REQUIRED');

    // The customer row is locked until the bill is saved, so two bills for the same person at once
    // cannot both pass the udhaar limit or the per-day purchase limit.
    const customer = input.customerId ? await customers.findCustomerForUpdate(branchId, input.customerId) : undefined;
    if (input.customerId && !customer) throw new SaleError('CUSTOMER_NOT_FOUND');

    // NOTE: deliberately NOT locking/checking on-hand here — see "lets stock go below zero instead
    // of blocking the counter" in sales.service.test.ts. The checkout must never refuse a paying
    // customer over an inventory-count mismatch; see the Important #1 finding relayed to the client.
    const found = await Promise.all(input.items.map((i) => products.findProduct(branchId, i.productId)));
    const missing = input.items.filter((_, idx) => !found[idx]).map((i) => i.productId);
    if (missing.length > 0) throw new SaleError('PRODUCT_NOT_FOUND', missing);
    const productList = found as ProductRecord[];

    if (productList.some((p, idx) => !isLooseUnit(p.unit) && !Number.isInteger(input.items[idx]!.quantity))) {
      throw new SaleError('VALIDATION_FAILED', ['QUANTITY_INVALID']);
    }

    const calcItems = input.items.map((item, idx) => ({
      productId: item.productId,
      name: productList[idx]!.name,
      unitPrice: productList[idx]!.salePrice,
      costPrice: productList[idx]!.costPrice,
      quantity: item.quantity,
      ...(item.discount && { discount: item.discount }),
    }));

    if (staff.role === 'CASHIER') this.assertCashierLimit(staff, input, calcItems);

    // Managers and owners may sell above a limit; cashiers may not.
    if (!can(staff.role, 'products.manage')) await this.assertPurchaseLimits(r, branchId, customer?.id, input, productList, soldAt);

    const config = (await r.settings.getLoyalty(branchId)) ?? { ...DEFAULT_LOYALTY_CONFIG };
    let loyalty: Parameters<typeof calculateSale>[0]['loyalty'];
    if (customer) {
      const history = await customers.listLoyalty(branchId, customer.id);
      const balance = sum(history.map((t) => t.points));
      let period: PeriodContext | undefined;
      if (config.mode === 'MONTHLY') {
        const { start, endExclusive } = periodBounds(soldAt);
        const inPeriod = (iso: string) => new Date(iso) >= start && new Date(iso) < endExclusive;
        // Spend and points belong to the month of the BILL they came from, also when a return happened later.
        const monthSales = new Map((await sales.listCustomerSales(branchId, customer.id)).filter((s) => inPeriod(s.soldAt)).map((s) => [s.id, s]));
        const refunded = sum((await sales.listCustomerReturns(branchId, customer.id)).filter((x) => monthSales.has(x.saleId)).map((x) => x.refundTotal));
        const spendBefore = sum([...monthSales.values()].map((s) => s.netTotal)) - refunded;
        const pointsEarnedInPeriod = sum(
          history.filter((t) => (t.type === 'EARN' || t.type === 'REVERSAL') && monthSales.has(t.saleId ?? '')).map((t) => t.points),
        );
        period = { spendBefore, pointsEarnedInPeriod };
      }
      loyalty = { redeemPoints, balance, config, ...(period && { period }) };
    }

    const calc = calculateSale({
      items: calcItems,
      ...(input.billDiscount && { billDiscount: input.billDiscount }),
      ...(loyalty && { loyalty }),
    });

    if (sum(input.payments.map((p) => p.amount)) + creditAmount !== calc.netTotal) {
      throw new SaleError('PAYMENT_MISMATCH');
    }

    if (customer && creditAmount > 0 && customer.creditLimit !== undefined) {
      const owed = sum((await customers.listLedger(branchId, customer.id)).map((e) => e.amount));
      if (owed + creditAmount > customer.creditLimit) throw new SaleError('CREDIT_LIMIT_EXCEEDED');
    }

    // Everything is valid: write.
    const soldAtIso = soldAt.toISOString();
    const createdAt = this.now().toISOString();
    const receiptNo = String(await sales.nextReceiptNo(branchId)).padStart(6, '0');
    const sale: SaleRecord = {
      id: randomUUID(),
      branchId,
      receiptNo,
      clientId: input.clientId,
      cashierId: staff.id,
      ...(customer && { customerId: customer.id }),
      soldAt: soldAtIso,
      createdAt,
      lines: calc.lines.map((l) => ({
        productId: l.productId,
        name: l.name,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        gross: l.gross,
        discountAmount: l.discountAmount,
        net: l.net,
        cost: l.cost,
      })),
      subtotal: calc.subtotal,
      itemDiscountTotal: calc.itemDiscountTotal,
      billDiscount: calc.billDiscount,
      loyaltyRedeemed: calc.loyaltyRedeemed,
      loyaltyRedeemedAmount: calc.loyaltyRedeemedAmount,
      netTotal: calc.netTotal,
      costTotal: calc.costTotal,
      profit: calc.profit,
      loyaltyEarned: calc.loyaltyEarned,
      payments: input.payments.map((p) => ({ method: p.method, amount: p.amount })),
      creditAmount,
      warnings: calc.warnings,
      status: 'COMPLETED',
    };
    await sales.insertSale(sale);

    for (const line of sale.lines) {
      await products.insertMovement({
        id: randomUUID(),
        branchId,
        productId: line.productId,
        quantity: -line.quantity,
        kind: 'SALE',
        createdAt: soldAtIso,
      });
    }

    if (customer) {
      if (creditAmount > 0) {
        await customers.insertLedger({ id: randomUUID(), branchId, customerId: customer.id, type: 'SALE', amount: creditAmount, saleId: sale.id, createdAt: soldAtIso });
      }
      if (calc.loyaltyRedeemed > 0) {
        await customers.insertLoyalty({ id: randomUUID(), branchId, customerId: customer.id, type: 'REDEEM', points: -calc.loyaltyRedeemed, saleId: sale.id, createdAt: soldAtIso });
      }
      if (calc.loyaltyEarned > 0) {
        await customers.insertLoyalty({ id: randomUUID(), branchId, customerId: customer.id, type: 'EARN', points: calc.loyaltyEarned, saleId: sale.id, createdAt: soldAtIso });
      }
    }

    return { sale, created: true };
  }

  async getSale(branchId: string, id: string): Promise<SaleRecord> {
    const sale = await this.uow.run((r) => r.sales.findSale(branchId, id));
    if (!sale) throw new SaleError('NOT_FOUND');
    return sale;
  }

  /** The newest bills, optionally only those whose receipt number OR customer name has `search` in it. */
  async listSales(branchId: string, opts: { limit?: number; search?: string } = {}): Promise<SaleRecord[]> {
    return this.uow.run(async (r) => {
      const needle = opts.search?.trim().toLowerCase();
      let customerIds: string[] | undefined;
      if (needle) {
        const customers = await r.customers.listCustomers(branchId);
        customerIds = customers.filter((c) => c.name.toLowerCase().includes(needle)).map((c) => c.id);
      }
      return r.sales.listSales(branchId, { ...opts, ...(customerIds && { customerIds }) });
    });
  }

  private async assertPurchaseLimits(
    r: Repos,
    branchId: string,
    customerId: string | undefined,
    input: SaleInput,
    productList: ProductRecord[],
    soldAt: Date,
  ): Promise<void> {
    const requested = new Map<string, number>();
    input.items.forEach((item) => requested.set(item.productId, (requested.get(item.productId) ?? 0) + item.quantity));

    let todaysSales: SaleRecord[] | undefined;
    const violations: string[] = [];
    for (const [productId, quantity] of requested) {
      const limit = productList.find((p) => p.id === productId)?.purchaseLimit;
      if (!limit) continue;

      let alreadyBought = 0;
      if (limit.period === 'PER_DAY' && customerId) {
        if (!todaysSales) {
          const { start, endExclusive } = dayBounds(soldAt);
          todaysSales = (await r.sales.listCustomerSales(branchId, customerId)).filter(
            (s) => new Date(s.soldAt) >= start && new Date(s.soldAt) < endExclusive,
          );
        }
        alreadyBought = sum(todaysSales.flatMap((s) => s.lines.filter((l) => l.productId === productId).map((l) => l.quantity)));
      }
      if (Math.round(quantity * 1000) > Math.round(remainingAllowance(limit, alreadyBought) * 1000)) violations.push(productId);
    }
    if (violations.length > 0) throw new SaleError('PURCHASE_LIMIT_EXCEEDED', violations);
  }

  private parseSoldAt(value: string | undefined): Date {
    if (value === undefined) return this.now();
    const d = new Date(value);
    if (Number.isNaN(d.getTime()) || d.getTime() > this.now().getTime() + FUTURE_TOLERANCE_MS) {
      throw new SaleError('VALIDATION_FAILED', ['SOLD_AT_INVALID']);
    }
    return d;
  }

  private validateShape(input: SaleInput, _soldAt: Date): void {
    const errors = new Set<string>();
    if (input.items.length === 0) errors.add('EMPTY_CART');
    for (const item of input.items) {
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) errors.add('QUANTITY_INVALID');
      if (!discountIsValid(item.discount)) errors.add('DISCOUNT_INVALID');
    }
    if (!discountIsValid(input.billDiscount)) errors.add('DISCOUNT_INVALID');
    for (const p of input.payments) {
      if (!PAYMENT_METHODS.includes(p.method) || !Number.isInteger(p.amount) || p.amount < 0) errors.add('PAYMENT_INVALID');
    }
    if (input.creditAmount !== undefined && !(Number.isInteger(input.creditAmount) && input.creditAmount >= 0)) errors.add('PAYMENT_INVALID');
    const redeem = input.redeemPoints;
    if (redeem !== undefined && !(Number.isInteger(redeem) && redeem >= 0)) errors.add('REDEEM_INVALID');
    if (errors.size > 0) throw new SaleError('VALIDATION_FAILED', [...errors]);
  }

  private assertCashierLimit(staff: Staff, input: SaleInput, items: Parameters<typeof calculateSale>[0]['items']): void {
    const limit = staff.maxDiscountPercent ?? 0;
    const lineNets: number[] = [];
    for (const item of items) {
      const gross = Math.round(item.unitPrice * item.quantity);
      if (discountExceedsCashierLimit(item.discount, gross, limit)) throw new SaleError('DISCOUNT_LIMIT_EXCEEDED');
      lineNets.push(applyDiscount(gross, item.discount).net);
    }
    if (discountExceedsCashierLimit(input.billDiscount, sum(lineNets), limit)) throw new SaleError('DISCOUNT_LIMIT_EXCEEDED');
  }
}

/** Cost and profit are for managers and owners; cashiers must not see what the shop pays. */
export function viewSale(sale: SaleRecord, role: Role): Record<string, unknown> {
  if (can(role, 'reports.view')) return { ...sale };
  const { costTotal: _c, profit: _p, lines, ...rest } = sale;
  return { ...rest, lines: lines.map(({ cost: _lc, ...line }) => line) };
}
