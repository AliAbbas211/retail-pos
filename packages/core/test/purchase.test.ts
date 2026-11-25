import { describe, expect, it } from 'vitest';
import { calculatePurchase, can, permissionsFor } from '../src';

describe('calculatePurchase (maal ki kharid)', () => {
  it('prices each line and splits what is paid from what stays owed', () => {
    const r = calculatePurchase(
      [
        { quantity: 10, unitCost: 13800 },
        { quantity: 2.5, unitCost: 29000 },
      ],
      0,
      100000,
    );
    expect(r.lines.map((l) => l.gross)).toEqual([138000, 72500]);
    expect(r.subtotal).toBe(210500);
    expect(r.total).toBe(210500);
    expect(r.paid).toBe(100000);
    expect(r.credit).toBe(110500);
    expect(r.lines.map((l) => l.effectiveUnitCost)).toEqual([13800, 29000]);
  });

  it('spreads a bill discount over the lines so every paisa is accounted for', () => {
    const r = calculatePurchase(
      [
        { quantity: 3, unitCost: 3333 },
        { quantity: 7, unitCost: 1111 },
        { quantity: 1, unitCost: 5000 },
      ],
      1000,
    );
    expect(r.subtotal).toBe(9999 + 7777 + 5000);
    expect(r.lines.reduce((s, l) => s + l.discountShare, 0)).toBe(1000);
    expect(r.lines.reduce((s, l) => s + l.net, 0)).toBe(r.total);
    expect(r.total).toBe(r.subtotal - 1000);
  });

  it('works out the real cost per unit after the discount (what the item really cost)', () => {
    const r = calculatePurchase([{ quantity: 100, unitCost: 1000 }], 5000);
    expect(r.lines[0]!.net).toBe(95000);
    expect(r.lines[0]!.effectiveUnitCost).toBe(950);
  });

  it('rounds the effective unit cost half up', () => {
    const r = calculatePurchase([{ quantity: 3, unitCost: 1000 }], 1);
    expect(r.lines[0]!.net).toBe(2999);
    expect(r.lines[0]!.effectiveUnitCost).toBe(1000); // 999.67
    const r2 = calculatePurchase([{ quantity: 4, unitCost: 1000 }], 2);
    expect(r2.lines[0]!.effectiveUnitCost).toBe(1000); // 999.5 -> 1000
  });

  it('accepts free goods (cost 0) and a fully paid or fully owed bill', () => {
    expect(calculatePurchase([{ quantity: 1, unitCost: 0 }]).total).toBe(0);
    expect(calculatePurchase([{ quantity: 2, unitCost: 500 }], 0, 1000).credit).toBe(0);
    expect(calculatePurchase([{ quantity: 2, unitCost: 500 }]).credit).toBe(1000);
  });

  it('a discount equal to the whole bill is allowed', () => {
    const r = calculatePurchase([{ quantity: 2, unitCost: 500 }], 1000);
    expect(r.total).toBe(0);
    expect(r.lines[0]!.effectiveUnitCost).toBe(0);
  });

  it.each([
    ['no lines', () => calculatePurchase([])],
    ['zero quantity', () => calculatePurchase([{ quantity: 0, unitCost: 100 }])],
    ['negative quantity', () => calculatePurchase([{ quantity: -1, unitCost: 100 }])],
    ['fractional paisa cost', () => calculatePurchase([{ quantity: 1, unitCost: 10.5 }])],
    ['negative cost', () => calculatePurchase([{ quantity: 1, unitCost: -1 }])],
    ['discount above the bill', () => calculatePurchase([{ quantity: 1, unitCost: 100 }], 101)],
    ['negative discount', () => calculatePurchase([{ quantity: 1, unitCost: 100 }], -1)],
    ['paid above the total', () => calculatePurchase([{ quantity: 1, unitCost: 100 }], 10, 91)],
    ['negative paid', () => calculatePurchase([{ quantity: 1, unitCost: 100 }], 0, -5)],
    ['non-integer paid', () => calculatePurchase([{ quantity: 1, unitCost: 100 }], 0, 1.5)],
  ])('refuses %s', (_name, fn) => {
    expect(fn).toThrow(RangeError);
  });
});

describe('purchase permission', () => {
  it('owner and manager may buy stock and pay suppliers; the cashier may not', () => {
    expect(can('OWNER', 'purchases.manage')).toBe(true);
    expect(can('MANAGER', 'purchases.manage')).toBe(true);
    expect(can('CASHIER', 'purchases.manage')).toBe(false);
    expect(permissionsFor('CASHIER')).not.toContain('purchases.manage');
  });
});
