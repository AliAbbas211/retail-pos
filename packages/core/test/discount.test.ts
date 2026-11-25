import { describe, expect, it } from 'vitest';
import {
  applyDiscount,
  discountExceedsCashierLimit,
  isActiveOn,
  type Discount,
} from '../src/discount';

describe('applyDiscount() — percentage', () => {
  it('takes 10% off', () => {
    const r = applyDiscount(50_000, { type: 'percent', value: 10 });
    expect(r).toEqual({ discountAmount: 5_000, net: 45_000 });
  });

  it('allows 100% (free item)', () => {
    const r = applyDiscount(50_000, { type: 'percent', value: 100 });
    expect(r).toEqual({ discountAmount: 50_000, net: 0 });
  });

  it('rejects percentages above 100 or below 0', () => {
    expect(() => applyDiscount(50_000, { type: 'percent', value: 100.01 })).toThrow();
    expect(() => applyDiscount(50_000, { type: 'percent', value: -1 })).toThrow();
  });
});

describe('applyDiscount() — fixed amount', () => {
  it('takes a fixed amount off', () => {
    const r = applyDiscount(100_000, { type: 'fixed', value: 5_000 });
    expect(r).toEqual({ discountAmount: 5_000, net: 95_000 });
  });

  it('caps the discount at the amount so net never goes negative', () => {
    const r = applyDiscount(3_000, { type: 'fixed', value: 5_000 });
    expect(r).toEqual({ discountAmount: 3_000, net: 0 });
  });

  it('rejects negative or fractional fixed values', () => {
    expect(() => applyDiscount(10_000, { type: 'fixed', value: -1 })).toThrow();
    expect(() => applyDiscount(10_000, { type: 'fixed', value: 10.5 })).toThrow();
  });
});

describe('applyDiscount() — no discount', () => {
  it('returns the amount unchanged when discount is undefined', () => {
    expect(applyDiscount(12_345, undefined)).toEqual({ discountAmount: 0, net: 12_345 });
  });

  it('rejects a negative base amount', () => {
    expect(() => applyDiscount(-1, undefined)).toThrow();
  });
});

describe('isActiveOn() — date-bounded offers (e.g. Eid sale)', () => {
  const window = {
    startsAt: new Date('2026-10-01T00:00:00Z'),
    endsAt: new Date('2026-10-10T23:59:59Z'),
  };

  it('is active inside the window (inclusive)', () => {
    expect(isActiveOn(window, new Date('2026-10-05T12:00:00Z'))).toBe(true);
    expect(isActiveOn(window, window.startsAt)).toBe(true);
    expect(isActiveOn(window, window.endsAt)).toBe(true);
  });

  it('is inactive before start and after end', () => {
    expect(isActiveOn(window, new Date('2026-09-30T23:59:59Z'))).toBe(false);
    expect(isActiveOn(window, new Date('2026-10-11T00:00:00Z'))).toBe(false);
  });

  it('treats missing bounds as open-ended', () => {
    expect(isActiveOn({}, new Date())).toBe(true);
    expect(isActiveOn({ startsAt: window.startsAt }, new Date('2030-01-01'))).toBe(true);
    expect(isActiveOn({ endsAt: window.endsAt }, new Date('2020-01-01'))).toBe(true);
  });

  it('is inactive when explicitly switched off', () => {
    expect(isActiveOn({ ...window, isActive: false }, new Date('2026-10-05T12:00:00Z'))).toBe(false);
  });
});

describe('discountExceedsCashierLimit()', () => {
  const limit = 5; // cashier may give at most 5%

  it('allows a percentage within the limit', () => {
    expect(discountExceedsCashierLimit({ type: 'percent', value: 5 }, 100_000, limit)).toBe(false);
  });

  it('blocks a percentage above the limit', () => {
    expect(discountExceedsCashierLimit({ type: 'percent', value: 6 }, 100_000, limit)).toBe(true);
  });

  it('converts a fixed amount to its effective percentage', () => {
    // Rs 50 off Rs 1,000 = 5% -> allowed
    const ok: Discount = { type: 'fixed', value: 5_000 };
    expect(discountExceedsCashierLimit(ok, 100_000, limit)).toBe(false);
    // Rs 60 off Rs 1,000 = 6% -> blocked
    const bad: Discount = { type: 'fixed', value: 6_000 };
    expect(discountExceedsCashierLimit(bad, 100_000, limit)).toBe(true);
  });

  it('never blocks when there is no discount or zero base', () => {
    expect(discountExceedsCashierLimit(undefined, 100_000, limit)).toBe(false);
    expect(discountExceedsCashierLimit({ type: 'fixed', value: 100 }, 0, limit)).toBe(false);
  });
});
