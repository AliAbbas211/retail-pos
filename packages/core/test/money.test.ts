import { describe, expect, it } from 'vitest';
import { assertPaisa, formatRs, percentOf, rs } from '../src/money';

describe('rs() — rupees to paisa', () => {
  it('converts whole rupees', () => {
    expect(rs(1516)).toBe(151_600);
  });

  it('converts fractional rupees without float drift', () => {
    expect(rs(10.05)).toBe(1_005);
    expect(rs(0.1 + 0.2)).toBe(30);
  });

  it('handles zero', () => {
    expect(rs(0)).toBe(0);
  });
});

describe('assertPaisa()', () => {
  it('accepts integers', () => {
    expect(() => assertPaisa(100)).not.toThrow();
    expect(() => assertPaisa(0)).not.toThrow();
  });

  it('rejects fractions, NaN and Infinity', () => {
    expect(() => assertPaisa(1.5)).toThrow();
    expect(() => assertPaisa(Number.NaN)).toThrow();
    expect(() => assertPaisa(Number.POSITIVE_INFINITY)).toThrow();
  });
});

describe('percentOf() — rounds half up to whole paisa', () => {
  it('computes a plain percentage', () => {
    expect(percentOf(50_000, 10)).toBe(5_000);
  });

  it('rounds half up', () => {
    // 1005 * 10% = 100.5 -> 101
    expect(percentOf(1_005, 10)).toBe(101);
    // 999 * 10% = 99.9 -> 100
    expect(percentOf(999, 10)).toBe(100);
  });

  it('supports fractional percentages', () => {
    expect(percentOf(100_000, 2.5)).toBe(2_500);
  });

  it('returns 0 for 0% and 0 amount', () => {
    expect(percentOf(100_000, 0)).toBe(0);
    expect(percentOf(0, 15)).toBe(0);
  });
});

describe('formatRs()', () => {
  it('drops decimals when there are no paisa', () => {
    expect(formatRs(151_600)).toBe('Rs. 1,516');
  });

  it('shows two decimals when there are paisa', () => {
    expect(formatRs(151_650)).toBe('Rs. 1,516.50');
  });

  it('groups thousands', () => {
    expect(formatRs(1_000_000)).toBe('Rs. 10,000');
  });

  it('formats zero and negatives', () => {
    expect(formatRs(0)).toBe('Rs. 0');
    expect(formatRs(-5_000)).toBe('-Rs. 50');
  });
});
