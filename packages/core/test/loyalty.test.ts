import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOYALTY_CONFIG,
  calculateEarnedPoints,
  maxRedeemablePoints,
  pointsToValue,
  pointsToReverseOnReturn,
  type LoyaltyConfig,
} from '../src/loyalty';
import { rs } from '../src/money';

describe('DEFAULT_LOYALTY_CONFIG', () => {
  it('qualifies bills of Rs 10,000 and above', () => {
    expect(DEFAULT_LOYALTY_CONFIG.minBillAmount).toBe(rs(10_000));
  });
});

describe('calculateEarnedPoints()', () => {
  it('earns nothing below Rs 10,000', () => {
    expect(calculateEarnedPoints(rs(9_999.99))).toBe(0);
    expect(calculateEarnedPoints(rs(500))).toBe(0);
  });

  it('earns points at exactly Rs 10,000 (boundary is inclusive)', () => {
    // default: 1 point per Rs 100 -> 100 points
    expect(calculateEarnedPoints(rs(10_000))).toBe(100);
  });

  it('earns proportionally above the threshold and floors partial units', () => {
    expect(calculateEarnedPoints(rs(25_000))).toBe(250);
    // Rs 12,350 -> 123 full hundreds -> 123 points
    expect(calculateEarnedPoints(rs(12_350))).toBe(123);
  });

  it('respects a custom config', () => {
    const cfg: LoyaltyConfig = {
      mode: 'PER_BILL',
      minBillAmount: rs(5_000),
      unitAmount: rs(50),
      pointsPerUnit: 2,
      redeemValuePerPoint: rs(1),
      enabled: true,
    };
    expect(calculateEarnedPoints(rs(4_999), cfg)).toBe(0);
    expect(calculateEarnedPoints(rs(5_000), cfg)).toBe(200);
  });

  it('earns nothing when the programme is disabled', () => {
    const cfg: LoyaltyConfig = { ...DEFAULT_LOYALTY_CONFIG, enabled: false };
    expect(calculateEarnedPoints(rs(50_000), cfg)).toBe(0);
  });

  it('rejects a negative bill total', () => {
    expect(() => calculateEarnedPoints(-1)).toThrow();
  });
});

describe('pointsToValue()', () => {
  it('converts points to paisa using redeemValuePerPoint (default Rs 1)', () => {
    expect(pointsToValue(250)).toBe(rs(250));
  });

  it('returns 0 for 0 points', () => {
    expect(pointsToValue(0)).toBe(0);
  });

  it('rejects negative or fractional points', () => {
    expect(() => pointsToValue(-1)).toThrow();
    expect(() => pointsToValue(1.5)).toThrow();
  });
});

describe('maxRedeemablePoints()', () => {
  it('is limited by the customer balance', () => {
    expect(maxRedeemablePoints(50, rs(10_000))).toBe(50);
  });

  it('is limited by the bill total', () => {
    // Rs 300 bill, 1 point = Rs 1 -> at most 300 points
    expect(maxRedeemablePoints(1_000, rs(300))).toBe(300);
  });

  it('is zero when disabled or nothing to pay', () => {
    expect(maxRedeemablePoints(1_000, 0)).toBe(0);
    expect(maxRedeemablePoints(1_000, rs(300), { ...DEFAULT_LOYALTY_CONFIG, enabled: false })).toBe(0);
  });
});

describe('pointsToReverseOnReturn()', () => {
  it('reverses all points on a full return', () => {
    expect(pointsToReverseOnReturn({ earnedPoints: 250, billNet: rs(25_000), refundedAmount: rs(25_000) })).toBe(250);
  });

  it('reverses proportionally on a partial return (rounded up in favour of the shop)', () => {
    // refund 10% of the bill -> 25 points
    expect(pointsToReverseOnReturn({ earnedPoints: 250, billNet: rs(25_000), refundedAmount: rs(2_500) })).toBe(25);
    // 1/3 of 100 points = 33.33 -> 34
    expect(pointsToReverseOnReturn({ earnedPoints: 100, billNet: rs(30_000), refundedAmount: rs(10_000) })).toBe(34);
  });

  it('never reverses more than was earned', () => {
    expect(pointsToReverseOnReturn({ earnedPoints: 100, billNet: rs(10_000), refundedAmount: rs(99_999) })).toBe(100);
  });

  it('reverses nothing when the bill earned nothing', () => {
    expect(pointsToReverseOnReturn({ earnedPoints: 0, billNet: rs(500), refundedAmount: rs(500) })).toBe(0);
  });
});
