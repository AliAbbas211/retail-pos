import { describe, expect, it } from 'vitest';
import { calculatePurchaseReturn, emptyPurchaseReturnHistory, remainingPurchaseReturnable, type ReturnablePurchase } from '../src';

const purchase: ReturnablePurchase = {
  lines: [
    { quantity: 10, net: 10000 }, // Rs 10 each
    { quantity: 3, net: 1000 }, // 333.33 each: rounding matters
    { quantity: 2.5, net: 5000 }, // loose goods
  ],
};

describe('calculatePurchaseReturn', () => {
  it('credits the net value of the goods sent back', () => {
    const r = calculatePurchaseReturn(purchase, emptyPurchaseReturnHistory(purchase), [{ lineNo: 1, quantity: 4 }]);
    expect(r.lines).toEqual([{ lineNo: 1, quantity: 4, credit: 4000 }]);
    expect(r.creditTotal).toBe(4000);
    expect(r.fullyReturned).toBe(false);
  });

  it('is not the discount-free price: it follows what was really paid per line (net)', () => {
    const discounted: ReturnablePurchase = { lines: [{ quantity: 4, net: 3999 }] };
    const r = calculatePurchaseReturn(discounted, emptyPurchaseReturnHistory(discounted), [{ lineNo: 1, quantity: 1 }]);
    expect(r.creditTotal).toBe(1000); // 3999 / 4 = 999.75 -> 1000
  });

  it('part returns add up to exactly the line net (no paisa lost or invented)', () => {
    let history = emptyPurchaseReturnHistory(purchase);
    let total = 0;
    for (const q of [1, 1, 1]) {
      const r = calculatePurchaseReturn(purchase, history, [{ lineNo: 2, quantity: q }]);
      total += r.creditTotal;
      history = r.nextHistory;
    }
    expect(total).toBe(1000);
    expect(history.lines[1]).toEqual({ quantity: 3, credit: 1000 });
  });

  it('handles loose quantities in thousandths', () => {
    const r = calculatePurchaseReturn(purchase, emptyPurchaseReturnHistory(purchase), [{ lineNo: 3, quantity: 0.5 }]);
    expect(r.creditTotal).toBe(1000);
  });

  it('is fully returned only when every line is gone', () => {
    const all = purchase.lines.map((l, i) => ({ lineNo: i + 1, quantity: l.quantity }));
    const r = calculatePurchaseReturn(purchase, emptyPurchaseReturnHistory(purchase), all);
    expect(r.fullyReturned).toBe(true);
    expect(r.creditTotal).toBe(16000);
  });

  it('shows what is left to return per line', () => {
    const first = calculatePurchaseReturn(purchase, emptyPurchaseReturnHistory(purchase), [{ lineNo: 1, quantity: 4 }, { lineNo: 3, quantity: 2.5 }]);
    expect(remainingPurchaseReturnable(purchase, first.nextHistory)).toEqual([6, 3, 0]);
  });

  it('refuses more than was bought, even across several returns', () => {
    const first = calculatePurchaseReturn(purchase, emptyPurchaseReturnHistory(purchase), [{ lineNo: 1, quantity: 8 }]);
    expect(() => calculatePurchaseReturn(purchase, first.nextHistory, [{ lineNo: 1, quantity: 2.001 }])).toThrow(RangeError);
    expect(() => calculatePurchaseReturn(purchase, first.nextHistory, [{ lineNo: 1, quantity: 2 }])).not.toThrow();
  });

  it('refuses an empty request, unknown or repeated lines and quantities that are not above zero', () => {
    const h = emptyPurchaseReturnHistory(purchase);
    expect(() => calculatePurchaseReturn(purchase, h, [])).toThrow(RangeError);
    expect(() => calculatePurchaseReturn(purchase, h, [{ lineNo: 0, quantity: 1 }])).toThrow(RangeError);
    expect(() => calculatePurchaseReturn(purchase, h, [{ lineNo: 4, quantity: 1 }])).toThrow(RangeError);
    expect(() => calculatePurchaseReturn(purchase, h, [{ lineNo: 1.5, quantity: 1 }])).toThrow(RangeError);
    expect(() => calculatePurchaseReturn(purchase, h, [{ lineNo: 1, quantity: 1 }, { lineNo: 1, quantity: 1 }])).toThrow(RangeError);
    expect(() => calculatePurchaseReturn(purchase, h, [{ lineNo: 1, quantity: 0 }])).toThrow(RangeError);
    expect(() => calculatePurchaseReturn(purchase, h, [{ lineNo: 1, quantity: -1 }])).toThrow(RangeError);
    expect(() => calculatePurchaseReturn(purchase, h, [{ lineNo: 1, quantity: Number.NaN }])).toThrow(RangeError);
  });

  it('does not change the history it was given', () => {
    const h = emptyPurchaseReturnHistory(purchase);
    calculatePurchaseReturn(purchase, h, [{ lineNo: 1, quantity: 4 }]);
    expect(h.lines[0]).toEqual({ quantity: 0, credit: 0 });
  });

  it('a free line (net 0) returns for 0 and still counts as returned', () => {
    const free: ReturnablePurchase = { lines: [{ quantity: 2, net: 0 }] };
    const r = calculatePurchaseReturn(free, emptyPurchaseReturnHistory(free), [{ lineNo: 1, quantity: 2 }]);
    expect(r.creditTotal).toBe(0);
    expect(r.fullyReturned).toBe(true);
  });
});
