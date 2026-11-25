import { describe, expect, it } from 'vitest';
import { dayBounds, remainingAllowance, validateProductInput, type ProductInput } from '../src';
import { rs } from '../src/money';

const base: ProductInput = { name: 'Cheeni 1kg', unit: 'PACK', costPrice: rs(150), salePrice: rs(165), openingStock: 50 };

describe('purchaseLimit validation', () => {
  it('accepts a per-order or per-day limit', () => {
    expect(validateProductInput({ ...base, purchaseLimit: { quantity: 5, period: 'PER_ORDER' } }).valid).toBe(true);
    expect(validateProductInput({ ...base, purchaseLimit: { quantity: 5, period: 'PER_DAY' } }).valid).toBe(true);
  });

  it('rejects zero, negative, unknown period', () => {
    for (const purchaseLimit of [
      { quantity: 0, period: 'PER_ORDER' },
      { quantity: -2, period: 'PER_ORDER' },
      { quantity: 5, period: 'PER_WEEK' },
    ]) {
      expect(validateProductInput({ ...base, purchaseLimit: purchaseLimit as never }).errors).toContain('LIMIT_INVALID');
    }
  });

  it('whole units need a whole limit, loose units may use a fraction', () => {
    expect(validateProductInput({ ...base, purchaseLimit: { quantity: 2.5, period: 'PER_ORDER' } }).errors).toContain('LIMIT_INVALID');
    expect(validateProductInput({ ...base, unit: 'KG', purchaseLimit: { quantity: 2.5, period: 'PER_ORDER' } }).valid).toBe(true);
  });
});

describe('remainingAllowance', () => {
  it('PER_ORDER ignores what was bought earlier', () => {
    expect(remainingAllowance({ quantity: 5, period: 'PER_ORDER' }, 3)).toBe(5);
  });

  it('PER_DAY subtracts what the customer already bought today', () => {
    expect(remainingAllowance({ quantity: 5, period: 'PER_DAY' }, 3)).toBe(2);
    expect(remainingAllowance({ quantity: 5, period: 'PER_DAY' }, 5)).toBe(0);
    expect(remainingAllowance({ quantity: 5, period: 'PER_DAY' }, 9)).toBe(0);
  });

  it('no limit means unlimited', () => {
    expect(remainingAllowance(undefined, 100)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('dayBounds (shop time, default UTC+5)', () => {
  it('returns the Pakistan calendar day containing the instant', () => {
    const { start, endExclusive } = dayBounds(new Date('2026-10-31T20:00:00Z')); // 01:00 on 1 Nov in Pakistan
    expect(start.toISOString()).toBe('2026-10-31T19:00:00.000Z');
    expect(endExclusive.toISOString()).toBe('2026-11-01T19:00:00.000Z');
  });

  it('just before local midnight is still the same day', () => {
    const { start } = dayBounds(new Date('2026-10-31T18:59:59Z')); // 23:59:59 on 31 Oct
    expect(start.toISOString()).toBe('2026-10-30T19:00:00.000Z');
  });
});
