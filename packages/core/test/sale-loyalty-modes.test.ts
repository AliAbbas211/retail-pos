import { describe, expect, it } from 'vitest';
import { DEFAULT_LOYALTY_CONFIG } from '../src/loyalty';
import { rs } from '../src/money';
import { calculateSale } from '../src/sale';

const bill = (unitPrice: number) => [
  { productId: 'p', name: 'Item', unitPrice, costPrice: rs(1), quantity: 1 },
];

describe('calculateSale() — loyalty mode chosen by the owner', () => {
  it('PER_BILL: a Rs 3,000 bill earns nothing even after a big month', () => {
    const r = calculateSale({
      items: bill(rs(3_000)),
      loyalty: { period: { spendBefore: rs(8_000), pointsEarnedInPeriod: 0 } },
    });
    expect(r.loyaltyEarned).toBe(0);
  });

  it('MONTHLY: the same Rs 3,000 bill earns once the month total crosses Rs 10,000', () => {
    const r = calculateSale({
      items: bill(rs(3_000)),
      loyalty: {
        config: { ...DEFAULT_LOYALTY_CONFIG, mode: 'MONTHLY' },
        period: { spendBefore: rs(8_000), pointsEarnedInPeriod: 0 },
      },
    });
    expect(r.loyaltyEarned).toBe(110); // 11,000 total -> 110 points
  });

  it('MONTHLY: counts the amount actually payable (after discounts and redeemed points)', () => {
    const r = calculateSale({
      items: bill(rs(3_000)),
      billDiscount: { type: 'fixed', value: rs(500) },
      loyalty: {
        config: { ...DEFAULT_LOYALTY_CONFIG, mode: 'MONTHLY' },
        period: { spendBefore: rs(7_600), pointsEarnedInPeriod: 0 },
      },
    });
    // payable 2,500 -> month total 10,100 -> 101 points
    expect(r.netTotal).toBe(rs(2_500));
    expect(r.loyaltyEarned).toBe(101);
  });

  it('MONTHLY without period context treats it as the first bill of the month', () => {
    const r = calculateSale({
      items: bill(rs(12_000)),
      loyalty: { config: { ...DEFAULT_LOYALTY_CONFIG, mode: 'MONTHLY' } },
    });
    expect(r.loyaltyEarned).toBe(120);
  });
});
