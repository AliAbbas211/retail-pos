import { describe, expect, it } from 'vitest';
import { calculateSale, type SaleInput } from '../src/sale';
import { rs } from '../src/money';

const item = (over: Partial<SaleInput['items'][number]> = {}): SaleInput['items'][number] => ({
  productId: 'p1',
  name: 'Item',
  unitPrice: rs(100),
  costPrice: rs(80),
  quantity: 1,
  ...over,
});

describe('calculateSale() — basics', () => {
  it('matches a real-world cash memo (Rs 1,516 bill)', () => {
    const r = calculateSale({
      items: [
        item({ productId: 'a', name: 'Tapal Danedar 100gm', unitPrice: rs(150), costPrice: rs(130), quantity: 4 }),
        item({ productId: 'b', name: 'Daal 2gm', unitPrice: rs(111), costPrice: rs(95), quantity: 6 }),
        item({ productId: 'c', name: 'Water bottle', unitPrice: rs(250), costPrice: rs(200), quantity: 1 }),
      ],
    });
    expect(r.subtotal).toBe(rs(1_516));
    expect(r.netTotal).toBe(rs(1_516));
    expect(r.itemDiscountTotal).toBe(0);
    expect(r.billDiscount).toBe(0);
    expect(r.lines.map((l) => l.net)).toEqual([rs(600), rs(666), rs(250)]);
  });

  it('computes cost and profit from purchase prices', () => {
    const r = calculateSale({ items: [item({ unitPrice: rs(100), costPrice: rs(80), quantity: 3 })] });
    expect(r.costTotal).toBe(rs(240));
    expect(r.profit).toBe(rs(60));
  });

  it('supports fractional quantities for loose items (kg)', () => {
    const r = calculateSale({ items: [item({ unitPrice: rs(240), costPrice: rs(200), quantity: 0.5 })] });
    expect(r.lines[0]?.gross).toBe(rs(120));
    expect(r.netTotal).toBe(rs(120));
  });

  it('rejects an empty bill and non-positive quantities', () => {
    expect(() => calculateSale({ items: [] })).toThrow();
    expect(() => calculateSale({ items: [item({ quantity: 0 })] })).toThrow();
    expect(() => calculateSale({ items: [item({ quantity: -1 })] })).toThrow();
  });

  it('rejects fractional paisa prices', () => {
    expect(() => calculateSale({ items: [item({ unitPrice: 10.5 })] })).toThrow();
  });
});

describe('calculateSale() — item discounts (percent and fixed)', () => {
  it('applies a percent discount to a line', () => {
    const r = calculateSale({
      items: [item({ unitPrice: rs(500), quantity: 2, discount: { type: 'percent', value: 10 } })],
    });
    expect(r.lines[0]).toMatchObject({ gross: rs(1_000), discountAmount: rs(100), net: rs(900) });
    expect(r.itemDiscountTotal).toBe(rs(100));
    expect(r.netTotal).toBe(rs(900));
  });

  it('applies a fixed discount to the whole line, not per unit', () => {
    const r = calculateSale({
      items: [item({ unitPrice: rs(500), quantity: 2, discount: { type: 'fixed', value: rs(50) } })],
    });
    expect(r.lines[0]).toMatchObject({ gross: rs(1_000), discountAmount: rs(50), net: rs(950) });
  });

  it('mixes percent and fixed discounts on different lines', () => {
    const r = calculateSale({
      items: [
        item({ productId: 'a', unitPrice: rs(200), discount: { type: 'percent', value: 25 } }),
        item({ productId: 'b', unitPrice: rs(300), discount: { type: 'fixed', value: rs(30) } }),
      ],
    });
    expect(r.itemDiscountTotal).toBe(rs(50) + rs(30));
    expect(r.netTotal).toBe(rs(500) - rs(80));
  });
});

describe('calculateSale() — bill discount', () => {
  it('applies after item discounts', () => {
    const r = calculateSale({
      items: [item({ unitPrice: rs(1_000), discount: { type: 'percent', value: 10 } })],
      billDiscount: { type: 'percent', value: 5 },
    });
    // 1000 -> 900 after item discount -> 5% of 900 = 45 -> 855
    expect(r.afterItemDiscount).toBe(rs(900));
    expect(r.billDiscount).toBe(rs(45));
    expect(r.netTotal).toBe(rs(855));
  });

  it('supports a fixed bill discount', () => {
    const r = calculateSale({
      items: [item({ unitPrice: rs(1_000) })],
      billDiscount: { type: 'fixed', value: rs(100) },
    });
    expect(r.netTotal).toBe(rs(900));
  });

  it('never takes the bill below zero', () => {
    const r = calculateSale({
      items: [item({ unitPrice: rs(100) })],
      billDiscount: { type: 'fixed', value: rs(500) },
    });
    expect(r.netTotal).toBe(0);
    expect(r.billDiscount).toBe(rs(100));
  });
});

describe('calculateSale() — margin warnings', () => {
  it('flags a line sold below purchase price after discount', () => {
    const r = calculateSale({
      items: [item({ productId: 'x', unitPrice: rs(100), costPrice: rs(90), discount: { type: 'percent', value: 20 } })],
    });
    expect(r.warnings).toContainEqual({ code: 'LINE_BELOW_COST', productId: 'x' });
    expect(r.profit).toBe(rs(80) - rs(90));
  });

  it('flags the whole bill when a bill discount pushes it below cost', () => {
    const r = calculateSale({
      items: [item({ unitPrice: rs(100), costPrice: rs(90) })],
      billDiscount: { type: 'percent', value: 15 },
    });
    expect(r.warnings.map((w) => w.code)).toContain('BILL_BELOW_COST');
  });

  it('has no warnings for a healthy bill', () => {
    const r = calculateSale({ items: [item()] });
    expect(r.warnings).toEqual([]);
  });
});

describe('calculateSale() — loyalty', () => {
  it('earns nothing on a bill under Rs 10,000', () => {
    const r = calculateSale({ items: [item({ unitPrice: rs(9_999) })], loyalty: {} });
    expect(r.loyaltyEarned).toBe(0);
  });

  it('earns points on a Rs 10,000+ bill (based on the amount actually payable)', () => {
    const r = calculateSale({ items: [item({ unitPrice: rs(12_000) })], loyalty: {} });
    expect(r.netTotal).toBe(rs(12_000));
    expect(r.loyaltyEarned).toBe(120);
  });

  it('uses the post-discount total to decide eligibility', () => {
    // Rs 10,500 list, 10% off -> Rs 9,450 -> below threshold
    const r = calculateSale({
      items: [item({ unitPrice: rs(10_500), discount: { type: 'percent', value: 10 } })],
      loyalty: {},
    });
    expect(r.netTotal).toBe(rs(9_450));
    expect(r.loyaltyEarned).toBe(0);
  });

  it('redeems points as a payment-side reduction', () => {
    const r = calculateSale({
      items: [item({ unitPrice: rs(1_000) })],
      loyalty: { redeemPoints: 200, balance: 500 },
    });
    expect(r.loyaltyRedeemed).toBe(200);
    expect(r.loyaltyRedeemedAmount).toBe(rs(200));
    expect(r.netTotal).toBe(rs(800));
  });

  it('caps redemption at the customer balance', () => {
    const r = calculateSale({
      items: [item({ unitPrice: rs(1_000) })],
      loyalty: { redeemPoints: 900, balance: 100 },
    });
    expect(r.loyaltyRedeemed).toBe(100);
    expect(r.netTotal).toBe(rs(900));
  });

  it('caps redemption at the bill total', () => {
    const r = calculateSale({
      items: [item({ unitPrice: rs(300) })],
      loyalty: { redeemPoints: 5_000, balance: 5_000 },
    });
    expect(r.loyaltyRedeemed).toBe(300);
    expect(r.netTotal).toBe(0);
  });

  it('does not earn points on the portion paid with points', () => {
    // Rs 10,000 bill, redeem 500 points (Rs 500) -> payable Rs 9,500 -> below threshold
    const r = calculateSale({
      items: [item({ unitPrice: rs(10_000) })],
      loyalty: { redeemPoints: 500, balance: 500 },
    });
    expect(r.netTotal).toBe(rs(9_500));
    expect(r.loyaltyEarned).toBe(0);
  });
});

describe('calculateSale() — invariants', () => {
  it('line nets always add up to the pre-bill-discount total', () => {
    const r = calculateSale({
      items: [
        item({ productId: 'a', unitPrice: 3_333, quantity: 3, discount: { type: 'percent', value: 7.5 } }),
        item({ productId: 'b', unitPrice: 1_999, quantity: 0.75, discount: { type: 'fixed', value: 123 } }),
        item({ productId: 'c', unitPrice: 4_501, quantity: 2 }),
      ],
    });
    const sum = r.lines.reduce((s, l) => s + l.net, 0);
    expect(sum).toBe(r.afterItemDiscount);
    expect(Number.isInteger(r.netTotal)).toBe(true);
  });
});
