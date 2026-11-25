import { describe, expect, it } from 'vitest';
import { calculateReturn, emptyReturnHistory, remainingReturnable, type ReturnableSale } from '../src/return';
import { rs } from '../src/money';

const sale = (over: Partial<ReturnableSale> = {}): ReturnableSale => ({
  lines: [{ quantity: 4, net: rs(400), cost: rs(300) }],
  netTotal: rs(400),
  loyaltyRedeemed: 0,
  loyaltyRedeemedAmount: 0,
  creditAmount: 0,
  loyaltyEarned: 0,
  ...over,
});

describe('calculateReturn() - money', () => {
  it('refunds the full line when everything is returned', () => {
    const s = sale();
    const r = calculateReturn(s, emptyReturnHistory(s), [{ lineNo: 1, quantity: 4 }]);
    expect(r.refundTotal).toBe(rs(400));
    expect(r.cashRefund).toBe(rs(400));
    expect(r.creditReversed).toBe(0);
    expect(r.costReturned).toBe(rs(300));
    expect(r.fullyReturned).toBe(true);
  });

  it('refunds a share for a partial quantity', () => {
    const s = sale();
    const r = calculateReturn(s, emptyReturnHistory(s), [{ lineNo: 1, quantity: 1 }]);
    expect(r.refundTotal).toBe(rs(100));
    expect(r.costReturned).toBe(rs(75));
    expect(r.fullyReturned).toBe(false);
  });

  it('gives back what was actually paid: the bill discount is shared across lines', () => {
    // Rs 1000 + Rs 3000, bill discount Rs 400 -> payable Rs 3600; line 1 carries Rs 900
    const s = sale({ lines: [{ quantity: 1, net: rs(1000), cost: rs(600) }, { quantity: 1, net: rs(3000), cost: rs(2000) }], netTotal: rs(3600) });
    const r = calculateReturn(s, emptyReturnHistory(s), [{ lineNo: 1, quantity: 1 }]);
    expect(r.refundTotal).toBe(rs(900));
    const both = calculateReturn(s, emptyReturnHistory(s), [{ lineNo: 1, quantity: 1 }, { lineNo: 2, quantity: 1 }]);
    expect(both.refundTotal).toBe(rs(3600));
  });

  it('never loses or invents a paisa: shares always add up to the bill', () => {
    const s = sale({ lines: [1, 2, 3].map(() => ({ quantity: 1, net: 100, cost: 50 })), netTotal: 100 });
    const parts = [1, 2, 3].map((n) => calculateReturn(s, emptyReturnHistory(s), [{ lineNo: n, quantity: 1 }]).refundTotal);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('returning a line in several steps adds up to the line amount', () => {
    const s = sale({ lines: [{ quantity: 3, net: 100, cost: 60 }], netTotal: 100 });
    let history = emptyReturnHistory(s);
    const refunds: number[] = [];
    for (let i = 0; i < 3; i++) {
      const r = calculateReturn(s, history, [{ lineNo: 1, quantity: 1 }]);
      refunds.push(r.refundTotal);
      history = r.nextHistory;
    }
    expect(refunds).toEqual([33, 34, 33]);
    expect(history.refunded).toBe(100);
  });

  it('supports loose quantities (kg)', () => {
    const s = sale({ lines: [{ quantity: 2.5, net: rs(500), cost: rs(400) }], netTotal: rs(500) });
    const r = calculateReturn(s, emptyReturnHistory(s), [{ lineNo: 1, quantity: 0.5 }]);
    expect(r.refundTotal).toBe(rs(100));
  });
});

describe('calculateReturn() - udhaar and cash', () => {
  const credit = sale({ lines: [{ quantity: 1, net: rs(10_000), cost: rs(7_000) }], netTotal: rs(10_000), creditAmount: rs(6_000) });

  it('a refund smaller than the udhaar of the bill only reduces udhaar', () => {
    const s = sale({ lines: [{ quantity: 10, net: rs(10_000), cost: rs(7_000) }], netTotal: rs(10_000), creditAmount: rs(6_000) });
    const r = calculateReturn(s, emptyReturnHistory(s), [{ lineNo: 1, quantity: 4 }]);
    expect(r.refundTotal).toBe(rs(4_000));
    expect(r.creditReversed).toBe(rs(4_000));
    expect(r.cashRefund).toBe(0);
  });

  it('refund beyond the udhaar is paid back in cash', () => {
    const r = calculateReturn(credit, emptyReturnHistory(credit), [{ lineNo: 1, quantity: 1 }]);
    expect(r.refundTotal).toBe(rs(10_000));
    expect(r.creditReversed).toBe(rs(6_000));
    expect(r.cashRefund).toBe(rs(4_000));
  });

  it('udhaar already reversed by an earlier return is not reversed twice', () => {
    const s = sale({ lines: [{ quantity: 2, net: rs(10_000), cost: rs(7_000) }], netTotal: rs(10_000), creditAmount: rs(6_000) });
    const first = calculateReturn(s, emptyReturnHistory(s), [{ lineNo: 1, quantity: 1 }]);
    expect(first.refundTotal).toBe(rs(5_000));
    expect(first.creditReversed).toBe(rs(5_000));
    const second = calculateReturn(s, first.nextHistory, [{ lineNo: 1, quantity: 1 }]);
    expect(second.creditReversed).toBe(rs(1_000));
    expect(second.cashRefund).toBe(rs(4_000));
  });
});

describe('calculateReturn() - loyalty', () => {
  const redeemed = sale({
    lines: [{ quantity: 2, net: rs(10_000), cost: rs(7_000) }],
    netTotal: rs(9_000), // Rs 10,000 less 1000 points x Rs 1
    loyaltyRedeemed: 1_000,
    loyaltyRedeemedAmount: rs(1_000),
    loyaltyEarned: 90,
  });

  it('gives back redeemed points in proportion and refunds only what was paid', () => {
    const r = calculateReturn(redeemed, emptyReturnHistory(redeemed), [{ lineNo: 1, quantity: 1 }]);
    expect(r.pointsRestored).toBe(500);
    expect(r.refundTotal).toBe(rs(4_500)); // Rs 5000 share less 500 points (Rs 500)
  });

  it('a full return restores every point and refunds the full payable amount', () => {
    const r = calculateReturn(redeemed, emptyReturnHistory(redeemed), [{ lineNo: 1, quantity: 2 }]);
    expect(r.pointsRestored).toBe(1_000);
    expect(r.refundTotal).toBe(rs(9_000));
  });

  it('reverses earned points proportionally, rounded up, never more than earned', () => {
    const s = sale({ lines: [{ quantity: 4, net: rs(10_000), cost: rs(7_000) }], netTotal: rs(10_000), loyaltyEarned: 100 });
    const a = calculateReturn(s, emptyReturnHistory(s), [{ lineNo: 1, quantity: 1 }]);
    expect(a.earnedPointsReversed).toBe(25);
    const b = calculateReturn(s, a.nextHistory, [{ lineNo: 1, quantity: 1 }]);
    expect(b.earnedPointsReversed).toBe(25);
    const rest = calculateReturn(s, b.nextHistory, [{ lineNo: 1, quantity: 2 }]);
    expect(a.earnedPointsReversed + b.earnedPointsReversed + rest.earnedPointsReversed).toBe(100);
  });

  it('a tiny return never produces a negative refund even when a whole point comes back', () => {
    const s = sale({
      lines: [{ quantity: 1000, net: rs(10_000), cost: rs(7_000) }],
      netTotal: rs(9_000),
      loyaltyRedeemed: 1_000,
      loyaltyRedeemedAmount: rs(1_000),
    });
    let history = emptyReturnHistory(s);
    let total = 0;
    for (let i = 0; i < 1000; i++) {
      const r = calculateReturn(s, history, [{ lineNo: 1, quantity: 1 }]);
      expect(r.refundTotal).toBeGreaterThanOrEqual(0);
      total += r.refundTotal;
      history = r.nextHistory;
    }
    expect(total).toBeLessThanOrEqual(rs(9_000));
  });
});

describe('calculateReturn() - refuses bad requests', () => {
  const s = sale();
  const h = () => emptyReturnHistory(s);
  it('refuses an empty request', () => expect(() => calculateReturn(s, h(), [])).toThrow(RangeError));
  it('refuses an unknown line', () => expect(() => calculateReturn(s, h(), [{ lineNo: 2, quantity: 1 }])).toThrow(RangeError));
  it('refuses zero, negative and non-numeric quantities', () => {
    for (const q of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => calculateReturn(s, h(), [{ lineNo: 1, quantity: q }])).toThrow(RangeError);
    }
  });
  it('refuses more than was sold', () => expect(() => calculateReturn(s, h(), [{ lineNo: 1, quantity: 5 }])).toThrow(RangeError));
  it('refuses more than what is left after earlier returns', () => {
    const first = calculateReturn(s, h(), [{ lineNo: 1, quantity: 3 }]);
    expect(() => calculateReturn(s, first.nextHistory, [{ lineNo: 1, quantity: 2 }])).toThrow(RangeError);
  });
  it('refuses the same line twice in one request', () =>
    expect(() => calculateReturn(s, h(), [{ lineNo: 1, quantity: 1 }, { lineNo: 1, quantity: 1 }])).toThrow(RangeError));
});

describe('remainingReturnable()', () => {
  it('shows what is still left on each line', () => {
    const s = sale({ lines: [{ quantity: 4, net: 400, cost: 300 }, { quantity: 1.5, net: 150, cost: 100 }], netTotal: 550 });
    const r = calculateReturn(s, emptyReturnHistory(s), [{ lineNo: 1, quantity: 1 }, { lineNo: 2, quantity: 0.5 }]);
    expect(remainingReturnable(s, r.nextHistory)).toEqual([3, 1]);
  });
});
