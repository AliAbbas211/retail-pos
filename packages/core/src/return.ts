import { pointsToReverseOnReturn } from './loyalty';
import type { Paisa } from './money';

/**
 * Returns (wapsi). Pure rules; the services only store what this returns.
 *
 *  - The customer gets back what was actually PAID for the goods: the item discount, a share of the
 *    bill discount and a share of the loyalty points spent are all carved out of each line ("base").
 *  - Redeemed points come back in proportion (floor, in the shop's favour) and are not refunded in money.
 *  - The refund first cancels udhaar of that bill, the rest is paid back (cash, card, ...).
 *  - Earned points are taken back in proportion to the money refunded (rounded up, never more than earned).
 *  - Everything is cumulative per bill, so several part-returns add up to exactly the bill: no paisa lost or invented.
 */

export interface ReturnableSale {
  /** In bill order. `lineNo` in a request is the 1-based position in this list. */
  lines: Array<{ quantity: number; net: Paisa; cost: Paisa }>;
  /** Amount actually payable on the bill (after all discounts and points). */
  netTotal: Paisa;
  loyaltyRedeemed: number;
  loyaltyRedeemedAmount: Paisa;
  creditAmount: Paisa;
  loyaltyEarned: number;
}

/** Totals of the earlier returns of one bill. */
export interface ReturnHistory {
  lines: Array<{ quantity: number; base: Paisa; cost: Paisa }>;
  /** Sum of "base" (value before the points share is taken out). */
  base: Paisa;
  /** Money handed back so far (udhaar cancelled + cash paid). */
  refunded: Paisa;
  creditReversed: Paisa;
  pointsRestored: number;
  earnedPointsReversed: number;
}

export interface ReturnRequestLine {
  lineNo: number;
  quantity: number;
}

export interface ReturnResult {
  lines: Array<{ lineNo: number; quantity: number; base: Paisa; cost: Paisa }>;
  /** Value of the returned goods in money paid + points spent. */
  baseTotal: Paisa;
  /** Points spent on the bill that go back to the customer. */
  pointsRestored: number;
  /** Money going back: creditReversed + cashRefund. */
  refundTotal: Paisa;
  creditReversed: Paisa;
  cashRefund: Paisa;
  /** Points earned on the bill that are taken back (PER_BILL; MONTHLY is reconciled by the service). */
  earnedPointsReversed: number;
  /** Cost price of the returned goods. */
  costReturned: Paisa;
  /** True when nothing is left to return on this bill. */
  fullyReturned: boolean;
  nextHistory: ReturnHistory;
}

const milli = (q: number): number => Math.round(q * 1000);
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

export function emptyReturnHistory(sale: ReturnableSale): ReturnHistory {
  return {
    lines: sale.lines.map(() => ({ quantity: 0, base: 0, cost: 0 })),
    base: 0,
    refunded: 0,
    creditReversed: 0,
    pointsRestored: 0,
    earnedPointsReversed: 0,
  };
}

/** Quantity still returnable on each line. */
export function remainingReturnable(sale: ReturnableSale, history: ReturnHistory): number[] {
  return sale.lines.map((l, i) => (milli(l.quantity) - milli(history.lines[i]?.quantity ?? 0)) / 1000);
}

/** What each line carried of the bill's payable value (before points), adding up to exactly the bill. */
function lineBases(sale: ReturnableSale): Paisa[] {
  const base = sale.netTotal + sale.loyaltyRedeemedAmount;
  const afterItem = sum(sale.lines.map((l) => l.net));
  if (afterItem <= 0) return sale.lines.map(() => 0);
  let cum = 0;
  let prev = 0;
  return sale.lines.map((l) => {
    cum += l.net;
    const upTo = Math.round((base * cum) / afterItem);
    const share = upTo - prev;
    prev = upTo;
    return share;
  });
}

export function calculateReturn(sale: ReturnableSale, history: ReturnHistory, request: ReturnRequestLine[]): ReturnResult {
  if (request.length === 0) throw new RangeError('a return needs at least one item');

  const seen = new Set<number>();
  for (const item of request) {
    if (!Number.isInteger(item.lineNo) || item.lineNo < 1 || item.lineNo > sale.lines.length) {
      throw new RangeError(`unknown bill line ${item.lineNo}`);
    }
    if (seen.has(item.lineNo)) throw new RangeError(`line ${item.lineNo} appears twice`);
    seen.add(item.lineNo);
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
      throw new RangeError(`quantity must be greater than 0, got ${item.quantity}`);
    }
    const left = milli(sale.lines[item.lineNo - 1]!.quantity) - milli(history.lines[item.lineNo - 1]?.quantity ?? 0);
    if (milli(item.quantity) > left) throw new RangeError(`line ${item.lineNo}: only ${left / 1000} left to return`);
  }

  const bases = lineBases(sale);
  const nextLines = history.lines.map((l) => ({ ...l }));
  const lines: ReturnResult['lines'] = [];

  for (const item of [...request].sort((a, b) => a.lineNo - b.lineNo)) {
    const i = item.lineNo - 1;
    const line = sale.lines[i]!;
    const before = history.lines[i] ?? { quantity: 0, base: 0, cost: 0 };
    const returnedMilli = milli(before.quantity) + milli(item.quantity);
    const soldMilli = milli(line.quantity);
    const baseNow = Math.round((bases[i]! * returnedMilli) / soldMilli) - before.base;
    const costNow = Math.round((line.cost * returnedMilli) / soldMilli) - before.cost;
    nextLines[i] = { quantity: returnedMilli / 1000, base: before.base + baseNow, cost: before.cost + costNow };
    lines.push({ lineNo: item.lineNo, quantity: item.quantity, base: baseNow, cost: costNow });
  }

  const baseTotal = sum(lines.map((l) => l.base));
  const costReturned = sum(lines.map((l) => l.cost));
  const cumBase = history.base + baseTotal;
  const saleBase = sale.netTotal + sale.loyaltyRedeemedAmount;

  // Points spent on the bill come back in proportion; the money share they covered is not refunded.
  let pointsRestored = 0;
  let pointValue = 0;
  if (sale.loyaltyRedeemed > 0 && saleBase > 0) {
    pointValue = sale.loyaltyRedeemedAmount / sale.loyaltyRedeemed;
    const target = Math.floor((sale.loyaltyRedeemed * cumBase) / saleBase);
    const byShare = Math.max(0, target - history.pointsRestored);
    const byValue = pointValue > 0 ? Math.floor(baseTotal / pointValue) : byShare;
    pointsRestored = Math.min(byShare, byValue, sale.loyaltyRedeemed - history.pointsRestored);
  }

  const refundTotal = baseTotal - Math.round(pointsRestored * pointValue);

  const creditLeft = Math.max(0, sale.creditAmount - history.creditReversed);
  const creditReversed = Math.min(refundTotal, creditLeft);
  const cashRefund = refundTotal - creditReversed;

  const cumRefunded = history.refunded + refundTotal;
  const reverseTarget = pointsToReverseOnReturn({ earnedPoints: sale.loyaltyEarned, billNet: sale.netTotal, refundedAmount: cumRefunded });
  const earnedPointsReversed = Math.max(0, reverseTarget - history.earnedPointsReversed);

  const nextHistory: ReturnHistory = {
    lines: nextLines,
    base: cumBase,
    refunded: cumRefunded,
    creditReversed: history.creditReversed + creditReversed,
    pointsRestored: history.pointsRestored + pointsRestored,
    earnedPointsReversed: history.earnedPointsReversed + earnedPointsReversed,
  };

  const fullyReturned = sale.lines.every((l, i) => milli(nextLines[i]!.quantity) >= milli(l.quantity));

  return { lines, baseTotal, pointsRestored, refundTotal, creditReversed, cashRefund, earnedPointsReversed, costReturned, fullyReturned, nextHistory };
}
