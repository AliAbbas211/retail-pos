import { calculateReturn, emptyReturnHistory, remainingReturnable, type ReturnHistory, type ReturnableSale } from '@retail-pos/core';
import type { Requester } from './catalog';
import { TransportError, type PaymentMethod } from './types';

/** One line of a bill, as the server shows it. `cost` is missing for a cashier. */
export interface BillLine {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  net: number;
  cost?: number;
  [more: string]: unknown;
}

/** A bill as the server shows it (only what returns need; the rest is passed through). */
export interface BillSummary {
  id: string;
  receiptNo: string;
  soldAt: string;
  customerId?: string;
  lines: BillLine[];
  netTotal: number;
  creditAmount: number;
  loyaltyRedeemed: number;
  loyaltyRedeemedAmount: number;
  loyaltyEarned: number;
  payments: Array<{ method: PaymentMethod; amount: number }>;
  [more: string]: unknown;
}

/** What an earlier return of the bill took (the server's record). */
export interface EarlierReturn {
  id: string;
  returnNo?: string;
  refundTotal: number;
  creditReversed: number;
  pointsRestored: number;
  loyaltyAdjustment: number;
  lines: Array<{ lineNo: number; quantity: number; refundBase: number; cost: number }>;
  [more: string]: unknown;
}

export interface BillForReturn {
  sale: BillSummary;
  earlier: EarlierReturn[];
  /** How much of each line can still come back, in bill order. */
  remaining: number[];
}

export interface ReturnItem {
  lineNo: number;
  quantity: number;
  /** False when the goods came back damaged: they do not go back on the shelf. */
  restock?: boolean;
}

export interface ReturnPreview {
  /** What the customer gets back in all. */
  refundTotal: number;
  /** Of that: udhaar of this bill that is cancelled... */
  creditReversed: number;
  /** ...and what is paid back to the customer. */
  cashRefund: number;
  pointsRestored: number;
}

export interface ReturnReceipt {
  id: string;
  returnNo: string;
  saleId: string;
  refundTotal: number;
  creditReversed: number;
  cashRefund: number;
  [more: string]: unknown;
}

export type ReturnsErrorCode = 'VALIDATION_FAILED' | 'NOTHING_TO_RETURN' | 'RETURN_EXCEEDS_SOLD' | 'NOT_FOUND' | 'NEEDS_INTERNET' | 'NOT_ALLOWED' | 'UNKNOWN';

export class ReturnsError extends Error {
  constructor(readonly code: ReturnsErrorCode) {
    super(code);
    this.name = 'ReturnsError';
  }
}

const milli = (q: number): number => Math.round(q * 1000);
const SERVER_REASONS: ReadonlySet<string> = new Set(['VALIDATION_FAILED', 'NOT_FOUND', 'RETURN_EXCEEDS_SOLD']);

const returnable = (sale: BillSummary): ReturnableSale => ({
  lines: sale.lines.map((l) => ({ quantity: l.quantity, net: l.net, cost: l.cost ?? 0 })),
  netTotal: sale.netTotal,
  loyaltyRedeemed: sale.loyaltyRedeemed ?? 0,
  loyaltyRedeemedAmount: sale.loyaltyRedeemedAmount ?? 0,
  creditAmount: sale.creditAmount ?? 0,
  loyaltyEarned: sale.loyaltyEarned ?? 0,
});

/** Rebuilds "what already came back" from the earlier returns, the way the server does. */
function historyOf(sale: BillSummary, earlier: EarlierReturn[]): ReturnHistory {
  const history = emptyReturnHistory(returnable(sale));
  for (const r of earlier) {
    for (const l of r.lines) {
      const h = history.lines[l.lineNo - 1];
      if (!h) continue;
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

/**
 * Taking goods back (wapsi) from a bill that is already on the server. Needs the internet and the right to give refunds
 * (owner or manager). The refund is worked out here first, so the cashier sees what to hand back before confirming;
 * the server works it out again with the same rules and its answer is the one that counts.
 */
export class Returns {
  constructor(private readonly api: Requester) {}

  /** The newest bills, optionally only those with `search` in their receipt number. */
  async recentBills(opts: { search?: string; limit?: number } = {}): Promise<BillSummary[]> {
    const search = opts.search?.trim();
    const path = `/sales?limit=${opts.limit ?? 30}${search ? `&search=${encodeURIComponent(search)}` : ''}`;
    const bills = await this.call<BillSummary[]>('GET', path);
    if (!Array.isArray(bills)) throw new ReturnsError('UNKNOWN');
    return bills;
  }

  /** One bill with everything needed to take goods back from it. */
  async open(saleId: string): Promise<BillForReturn> {
    const [sale, earlier] = await Promise.all([
      this.call<BillSummary>('GET', `/sales/${encodeURIComponent(saleId)}`),
      this.call<EarlierReturn[]>('GET', `/sales/${encodeURIComponent(saleId)}/returns`),
    ]);
    if (!sale || !Array.isArray(sale.lines) || !Array.isArray(earlier)) throw new ReturnsError('UNKNOWN');
    return { sale, earlier, remaining: remainingReturnable(returnable(sale), historyOf(sale, earlier)) };
  }

  /** What would go back for these items. Throws when the request is wrong (nothing, too much, a line that is not on the bill). */
  preview(bill: BillForReturn, items: ReturnItem[]): ReturnPreview {
    if (items.length === 0) throw new ReturnsError('NOTHING_TO_RETURN');
    const seen = new Set<number>();
    for (const it of items) {
      if (!Number.isInteger(it.lineNo) || it.lineNo < 1 || it.lineNo > bill.sale.lines.length || seen.has(it.lineNo)) throw new ReturnsError('VALIDATION_FAILED');
      seen.add(it.lineNo);
      if (!Number.isFinite(it.quantity) || it.quantity <= 0) throw new ReturnsError('VALIDATION_FAILED');
      if (milli(it.quantity) > milli(bill.remaining[it.lineNo - 1] ?? 0)) throw new ReturnsError('RETURN_EXCEEDS_SOLD');
    }
    const calc = calculateReturn(returnable(bill.sale), historyOf(bill.sale, bill.earlier), items.map((i) => ({ lineNo: i.lineNo, quantity: i.quantity })));
    return { refundTotal: calc.refundTotal, creditReversed: calc.creditReversed, cashRefund: calc.cashRefund, pointsRestored: calc.pointsRestored };
  }

  /**
   * Records the return. `clientId` is made once per return by the screen and kept until it works,
   * so pressing the button again after a lost answer can never take the goods back twice.
   */
  async submit(bill: BillForReturn, input: { clientId: string; items: ReturnItem[]; refundMethod?: PaymentMethod; reason?: string }): Promise<ReturnReceipt> {
    if (!input.clientId) throw new ReturnsError('VALIDATION_FAILED');
    this.preview(bill, input.items);
    const reason = input.reason?.trim();
    const made = await this.call<ReturnReceipt>('POST', `/sales/${encodeURIComponent(bill.sale.id)}/returns`, {
      clientId: input.clientId,
      items: input.items.map((i) => ({ lineNo: i.lineNo, quantity: i.quantity, ...(i.restock !== undefined && { restock: i.restock }) })),
      ...(input.refundMethod && { refundMethod: input.refundMethod }),
      ...(reason && { reason }),
    });
    if (!made || typeof made.id !== 'string') throw new ReturnsError('UNKNOWN');
    return made;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    try {
      return (await this.api.request(method, path, body)) as T;
    } catch (e) {
      if (e instanceof TransportError) {
        if (e.kind === 'NETWORK') throw new ReturnsError('NEEDS_INTERNET');
        if (e.kind === 'AUTH' && e.status === 403) throw new ReturnsError('NOT_ALLOWED');
        if (e.kind === 'BAD_REQUEST') throw new ReturnsError(SERVER_REASONS.has(e.message) ? (e.message as ReturnsErrorCode) : 'UNKNOWN');
        if (e.kind === 'SERVER') throw new ReturnsError('UNKNOWN');
      }
      throw e;
    }
  }
}
