import type { Paisa } from './money';

/**
 * Sending goods back to the supplier (maal wapsi). Pure rules; the services only store what this returns.
 *
 *  - The credit for a line is what was really paid for it (its net, after the bill discount), in proportion to
 *    the quantity sent back.
 *  - It is cumulative per line, so several part-returns add up to exactly the line's net: no paisa lost or invented.
 *  - The credit reduces what we owe the supplier (the service writes it to the supplier ledger).
 */

export interface ReturnablePurchase {
  /** In purchase order. `lineNo` in a request is the 1-based position in this list. */
  lines: Array<{ quantity: number; net: Paisa }>;
}

/** What the earlier returns of one purchase already took back, per line. */
export interface PurchaseReturnHistory {
  lines: Array<{ quantity: number; credit: Paisa }>;
}

export interface PurchaseReturnRequestLine {
  lineNo: number;
  quantity: number;
}

export interface PurchaseReturnResult {
  lines: Array<{ lineNo: number; quantity: number; credit: Paisa }>;
  /** Total credit from the supplier for this return. */
  creditTotal: Paisa;
  /** True when nothing is left to send back on this purchase. */
  fullyReturned: boolean;
  nextHistory: PurchaseReturnHistory;
}

const milli = (q: number): number => Math.round(q * 1000);

export function emptyPurchaseReturnHistory(purchase: ReturnablePurchase): PurchaseReturnHistory {
  return { lines: purchase.lines.map(() => ({ quantity: 0, credit: 0 })) };
}

/** Quantity still returnable on each line. */
export function remainingPurchaseReturnable(purchase: ReturnablePurchase, history: PurchaseReturnHistory): number[] {
  return purchase.lines.map((l, i) => (milli(l.quantity) - milli(history.lines[i]?.quantity ?? 0)) / 1000);
}

export function calculatePurchaseReturn(
  purchase: ReturnablePurchase,
  history: PurchaseReturnHistory,
  request: readonly PurchaseReturnRequestLine[],
): PurchaseReturnResult {
  if (request.length === 0) throw new RangeError('a return needs at least one item');

  const seen = new Set<number>();
  for (const item of request) {
    if (!Number.isInteger(item.lineNo) || item.lineNo < 1 || item.lineNo > purchase.lines.length) {
      throw new RangeError(`unknown purchase line ${item.lineNo}`);
    }
    if (seen.has(item.lineNo)) throw new RangeError(`line ${item.lineNo} appears twice`);
    seen.add(item.lineNo);
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
      throw new RangeError(`quantity must be greater than 0, got ${item.quantity}`);
    }
    const left = milli(purchase.lines[item.lineNo - 1]!.quantity) - milli(history.lines[item.lineNo - 1]?.quantity ?? 0);
    if (milli(item.quantity) > left) throw new RangeError(`line ${item.lineNo}: only ${left / 1000} left to return`);
  }

  const nextLines = history.lines.map((l) => ({ ...l }));
  const lines: PurchaseReturnResult['lines'] = [];

  for (const item of [...request].sort((a, b) => a.lineNo - b.lineNo)) {
    const i = item.lineNo - 1;
    const line = purchase.lines[i]!;
    const before = history.lines[i] ?? { quantity: 0, credit: 0 };
    const returnedMilli = milli(before.quantity) + milli(item.quantity);
    const creditNow = Math.round((line.net * returnedMilli) / milli(line.quantity)) - before.credit;
    nextLines[i] = { quantity: returnedMilli / 1000, credit: before.credit + creditNow };
    lines.push({ lineNo: item.lineNo, quantity: item.quantity, credit: creditNow });
  }

  const creditTotal = lines.reduce((a, l) => a + l.credit, 0);
  const fullyReturned = purchase.lines.every((l, i) => milli(nextLines[i]!.quantity) >= milli(l.quantity));
  return { lines, creditTotal, fullyReturned, nextHistory: { lines: nextLines } };
}
