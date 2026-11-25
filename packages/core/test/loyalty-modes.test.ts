import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOYALTY_CONFIG,
  calculateEarnedPoints,
  periodBounds,
  periodEntitlement,
  reconcilePeriodPoints,
  type LoyaltyConfig,
} from '../src/loyalty';
import { rs } from '../src/money';

const monthly: LoyaltyConfig = { ...DEFAULT_LOYALTY_CONFIG, mode: 'MONTHLY' };
const none = { spendBefore: 0, pointsEarnedInPeriod: 0 };

describe('default mode', () => {
  it('is PER_BILL (owner can switch to MONTHLY in settings)', () => {
    expect(DEFAULT_LOYALTY_CONFIG.mode).toBe('PER_BILL');
  });

  it('PER_BILL ignores the period context entirely', () => {
    const ctx = { spendBefore: rs(50_000), pointsEarnedInPeriod: 0 };
    expect(calculateEarnedPoints(rs(2_000), DEFAULT_LOYALTY_CONFIG, ctx)).toBe(0);
  });
});

describe('MONTHLY mode — calculateEarnedPoints()', () => {
  it('earns nothing while the month total is still under Rs 10,000', () => {
    expect(calculateEarnedPoints(rs(3_000), monthly, none)).toBe(0);
    expect(calculateEarnedPoints(rs(3_000), monthly, { spendBefore: rs(6_000), pointsEarnedInPeriod: 0 })).toBe(0); // 9,000
  });

  it('the bill that crosses Rs 10,000 earns on the whole month spend so far', () => {
    // 9,000 before + 2,000 = 11,000 -> 110 points
    expect(calculateEarnedPoints(rs(2_000), monthly, { spendBefore: rs(9_000), pointsEarnedInPeriod: 0 })).toBe(110);
  });

  it('later bills in the same month earn only their own share', () => {
    // 11,000 (110 earned) + 1,500 = 12,500 -> 125 total -> 15 new
    expect(calculateEarnedPoints(rs(1_500), monthly, { spendBefore: rs(11_000), pointsEarnedInPeriod: 110 })).toBe(15);
  });

  it('does not lose fractions between bills (floors on the running total, not per bill)', () => {
    // 10,050 earned 100; +60 -> 10,110 -> 101 total -> 1 new, although 60 alone is < Rs 100
    expect(calculateEarnedPoints(rs(60), monthly, { spendBefore: rs(10_050), pointsEarnedInPeriod: 100 })).toBe(1);
  });

  it('behaves like the first bill of the month when no context is given', () => {
    expect(calculateEarnedPoints(rs(12_000), monthly)).toBe(120);
    expect(calculateEarnedPoints(rs(9_000), monthly)).toBe(0);
  });

  it('earns nothing when the programme is disabled', () => {
    expect(calculateEarnedPoints(rs(50_000), { ...monthly, enabled: false }, none)).toBe(0);
  });
});

describe('periodEntitlement()', () => {
  it('is 0 below the threshold and floor(total/unit)*rate at or above it', () => {
    expect(periodEntitlement(rs(9_999), monthly)).toBe(0);
    expect(periodEntitlement(rs(10_000), monthly)).toBe(100);
    expect(periodEntitlement(rs(12_350), monthly)).toBe(123);
  });
});

describe('reconcilePeriodPoints() — signed correction after returns / late bills', () => {
  it('grants points that are owed', () => {
    expect(reconcilePeriodPoints(rs(12_000), 0, monthly)).toBe(120);
  });

  it('is zero when already in sync', () => {
    expect(reconcilePeriodPoints(rs(12_000), 120, monthly)).toBe(0);
  });

  it('reverses everything if a return drops the month under the threshold', () => {
    expect(reconcilePeriodPoints(rs(8_000), 110, monthly)).toBe(-110);
  });

  it('reverses only the surplus if the month is still above the threshold', () => {
    expect(reconcilePeriodPoints(rs(11_000), 125, monthly)).toBe(-15);
  });
});

describe('periodBounds() — calendar month in shop time (default Pakistan, UTC+5)', () => {
  it('returns the month containing the date', () => {
    const { start, endExclusive } = periodBounds(new Date('2026-10-15T12:00:00Z'));
    expect(start.toISOString()).toBe('2026-09-30T19:00:00.000Z'); // 1 Oct 00:00 PKT
    expect(endExclusive.toISOString()).toBe('2026-10-31T19:00:00.000Z'); // 1 Nov 00:00 PKT
  });

  it('treats late 31 Oct UTC as already November in Pakistan', () => {
    const { start, endExclusive } = periodBounds(new Date('2026-10-31T20:00:00Z'));
    expect(start.toISOString()).toBe('2026-10-31T19:00:00.000Z');
    expect(endExclusive.toISOString()).toBe('2026-11-30T19:00:00.000Z');
  });

  it('rolls over the year in December', () => {
    const { start, endExclusive } = periodBounds(new Date('2026-12-15T12:00:00Z'));
    expect(start.toISOString()).toBe('2026-11-30T19:00:00.000Z');
    expect(endExclusive.toISOString()).toBe('2026-12-31T19:00:00.000Z');
  });

  it('supports another UTC offset', () => {
    const { start } = periodBounds(new Date('2026-10-15T12:00:00Z'), 0);
    expect(start.toISOString()).toBe('2026-10-01T00:00:00.000Z');
  });
});
