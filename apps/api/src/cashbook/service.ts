import { randomUUID } from 'node:crypto';
import { closeCashDay, summarizeCashDay, type CashDayInput, type CashDaySummary, type MethodAmount } from '@retail-pos/core';
import { PAYMENT_METHODS, type PaymentMethod } from '../customers/types';
import type { Staff } from '../sales/service';
import { nextShopDate, shopDateOf, startOfShopDay } from '../shop-date';
import { UniqueViolationError, type Repos, type UnitOfWork } from '../store';
import {
  CASH_ENTRY_KINDS,
  type CashClosingInput,
  type CashClosingRecord,
  type CashEntryInput,
  type CashEntryRecord,
} from './types';

export type CashbookErrorCode = 'VALIDATION_FAILED' | 'DAY_ALREADY_CLOSED';

export class CashbookError extends Error {
  constructor(
    public readonly code: CashbookErrorCode,
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'CashbookError';
  }
}

const isPaisa = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

/** Do two summaries show the same money? (Stored closings may come back with their keys in another order.) */
function sameFigures(a: CashDaySummary, b: CashDaySummary): boolean {
  if (a.openingCash !== b.openingCash || a.expectedCash !== b.expectedCash) return false;
  for (const key of Object.keys(a.totals) as Array<keyof CashDaySummary['totals']>) if (a.totals[key] !== b.totals[key]) return false;
  for (const method of PAYMENT_METHODS) {
    if (a.byMethod[method].in !== b.byMethod[method].in || a.byMethod[method].out !== b.byMethod[method].out) return false;
  }
  return true;
}

export type DaySummaryView = CashDaySummary & {
  date: string;
  closing?: CashClosingRecord;
  /** Present only on a closed day: has money moved on that day since it was closed? */
  changedSinceClose?: boolean;
};

export class CashbookService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly now: () => Date,
  ) {}

  // -------------------------------------------------------------- entries
  async addEntry(staff: Staff, input: CashEntryInput): Promise<{ entry: CashEntryRecord; created: boolean }> {
    const { branchId } = staff;
    if (!input.clientId) throw new CashbookError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);

    const replay = await this.uow.run((r) => r.cashbook.findEntryByClientId(branchId, input.clientId));
    if (replay) return { entry: replay, created: false };

    const errors: string[] = [];
    const kindOk = CASH_ENTRY_KINDS.includes(input.kind);
    if (!kindOk) errors.push('KIND_INVALID');
    if (typeof input.amount !== 'number' || !Number.isInteger(input.amount) || input.amount <= 0) errors.push('AMOUNT_INVALID');

    let method: PaymentMethod = 'CASH';
    if (input.method !== undefined) {
      if (!PAYMENT_METHODS.includes(input.method) || (kindOk && input.kind !== 'EXPENSE' && input.method !== 'CASH')) errors.push('METHOD_INVALID');
      else method = input.method;
    }

    const category = input.category?.trim();
    if (kindOk && input.kind === 'EXPENSE') {
      if (!category) errors.push('CATEGORY_REQUIRED');
      else if (category.length > 60) errors.push('CATEGORY_INVALID');
    }
    const note = input.note?.trim();
    if (note !== undefined && note.length > 500) errors.push('NOTE_INVALID');
    if (errors.length > 0) throw new CashbookError('VALIDATION_FAILED', errors);

    const entry: CashEntryRecord = {
      id: randomUUID(),
      branchId,
      clientId: input.clientId,
      kind: input.kind,
      amount: input.amount,
      method,
      ...(input.kind === 'EXPENSE' && category && { category }),
      ...(note && { note }),
      userId: staff.id,
      createdAt: this.now().toISOString(),
    };
    try {
      await this.uow.run((r) => r.cashbook.insertEntry(entry));
    } catch (err) {
      if (err instanceof UniqueViolationError && err.constraint === 'cash_entries_branch_client_uq') {
        const winner = await this.uow.run((r) => r.cashbook.findEntryByClientId(branchId, input.clientId));
        if (winner) return { entry: winner, created: false };
      }
      throw err;
    }
    return { entry, created: true };
  }

  async listEntries(branchId: string, date?: string): Promise<CashEntryRecord[]> {
    const day = this.resolveDate(date);
    const from = startOfShopDay(day)!.toISOString();
    const to = startOfShopDay(nextShopDate(day))!.toISOString();
    return this.uow.run((r) => r.cashbook.listEntriesBetween(branchId, from, to));
  }

  // -------------------------------------------------------------- summary
  async daySummary(branchId: string, date?: string): Promise<DaySummaryView> {
    const day = this.resolveDate(date);
    return this.uow.run((r) => this.summarize(r, branchId, day));
  }

  // -------------------------------------------------------------- closing
  async closeDay(staff: Staff, input: CashClosingInput): Promise<{ closing: CashClosingRecord; created: boolean }> {
    const { branchId } = staff;
    if (!input.clientId) throw new CashbookError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);

    const replay = await this.uow.run((r) => r.cashbook.findClosingByClientId(branchId, input.clientId));
    if (replay) return { closing: replay, created: false };

    const errors: string[] = [];
    const today = shopDateOf(this.now());
    const date = input.date ?? today;
    if (!startOfShopDay(date)) errors.push('DATE_INVALID');
    else if (date > today) errors.push('DATE_IN_FUTURE');
    if (!isPaisa(input.countedCash)) errors.push('COUNTED_CASH_INVALID');
    const note = input.note?.trim();
    if (note !== undefined && note.length > 500) errors.push('NOTE_INVALID');
    if (errors.length > 0) throw new CashbookError('VALIDATION_FAILED', errors);

    try {
      return await this.uow.run(async (r) => {
        if (await r.cashbook.findClosingFromDate(branchId, date)) throw new CashbookError('DAY_ALREADY_CLOSED');
        const view = await this.summarize(r, branchId, date);
        const result = closeCashDay(view.expectedCash, input.countedCash);
        const { date: _d, closing: _c, changedSinceClose: _s, ...summary } = view;
        const closing: CashClosingRecord = {
          id: randomUUID(),
          branchId,
          clientId: input.clientId,
          businessDate: date,
          openingCash: view.openingCash,
          expectedCash: result.expectedCash,
          countedCash: result.countedCash,
          variance: result.variance,
          status: result.status,
          ...(note && { note }),
          userId: staff.id,
          closedAt: this.now().toISOString(),
          summary,
        };
        await r.cashbook.insertClosing(closing);
        return { closing, created: true };
      });
    } catch (err) {
      if (err instanceof UniqueViolationError) {
        if (err.constraint === 'cash_closings_branch_client_uq') {
          const winner = await this.uow.run((r) => r.cashbook.findClosingByClientId(branchId, input.clientId));
          if (winner) return { closing: winner, created: false };
        }
        throw new CashbookError('DAY_ALREADY_CLOSED');
      }
      throw err;
    }
  }

  async listClosings(branchId: string): Promise<CashClosingRecord[]> {
    return this.uow.run((r) => r.cashbook.listClosings(branchId));
  }

  // -------------------------------------------------------------- helpers
  private resolveDate(date: string | undefined): string {
    const day = date ?? shopDateOf(this.now());
    if (!startOfShopDay(day)) throw new CashbookError('VALIDATION_FAILED', ['DATE_INVALID']);
    return day;
  }

  /** From the end of the last closed day before `day` (or the beginning of time) up to the end of `day`. */
  private window(day: string, lastClosedDate: string | undefined): { from: string; to: string } {
    const from = lastClosedDate ? startOfShopDay(nextShopDate(lastClosedDate))! : new Date(0);
    const to = startOfShopDay(nextShopDate(day))!;
    return { from: from.toISOString(), to: to.toISOString() };
  }

  private async summarize(r: Repos, branchId: string, day: string): Promise<DaySummaryView> {
    const last = await r.cashbook.findLastClosingBefore(branchId, day);
    const { from, to } = this.window(day, last?.businessDate);

    const [sales, saleReturns, payments, supplierMoney, entries] = await Promise.all([
      r.sales.listSalesBetween(branchId, from, to),
      r.sales.listReturnsBetween(branchId, from, to),
      r.customers.listPaymentsBetween(branchId, from, to),
      r.purchasing.listSupplierMoneyBetween(branchId, from, to),
      r.cashbook.listEntriesBetween(branchId, from, to),
    ]);

    const money = (rows: Array<{ method?: PaymentMethod | undefined; amount: number }>): MethodAmount[] =>
      rows.filter((x) => x.amount > 0).map((x) => ({ method: x.method ?? 'CASH', amount: x.amount }));

    const input: CashDayInput = {
      salePayments: money(sales.flatMap((s) => s.payments)),
      saleRefunds: money(saleReturns.map((x) => ({ method: x.refundMethod, amount: x.cashRefund }))),
      customerPayments: money(payments.map((x) => ({ method: x.method, amount: -x.amount }))),
      supplierPayments: money(supplierMoney.filter((x) => x.type === 'PAYMENT').map((x) => ({ method: x.method, amount: -x.amount }))),
      supplierRefunds: money(supplierMoney.filter((x) => x.type === 'REFUND')),
      expenses: money(entries.filter((e) => e.kind === 'EXPENSE')),
      cashIn: entries.filter((e) => e.kind === 'CASH_IN').reduce((a, e) => a + e.amount, 0),
      cashOut: entries.filter((e) => e.kind === 'CASH_OUT').reduce((a, e) => a + e.amount, 0),
    };
    const summary = summarizeCashDay(last?.countedCash ?? 0, input);

    const closing = await r.cashbook.findClosingByDate(branchId, day);
    return {
      date: day,
      ...summary,
      ...(closing && { closing, changedSinceClose: !sameFigures(summary, closing.summary) }),
    };
  }
}
