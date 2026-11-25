import { describe, expect, it } from 'vitest';
import {
  stockOnHand,
  stockStatus,
  unitProfit,
  validateProductInput,
  type ProductInput,
} from '../src/inventory';
import { rs } from '../src/money';

const valid: ProductInput = {
  name: 'Tapal Danedar 100gm',
  barcode: '8961001234567',
  unit: 'PACK',
  costPrice: rs(138),
  salePrice: rs(150),
  openingStock: 48,
  reorderLevel: 10,
};

describe('stockOnHand', () => {
  it('is 0 with no movements', () => {
    expect(stockOnHand([])).toBe(0);
  });

  it('adds stock in and subtracts stock out', () => {
    expect(stockOnHand([{ quantity: 48 }, { quantity: -3 }, { quantity: 20 }, { quantity: -5 }])).toBe(60);
  });

  it('does not drift on fractional quantities (kg)', () => {
    expect(stockOnHand([{ quantity: 0.1 }, { quantity: 0.2 }])).toBe(0.3);
    expect(stockOnHand([{ quantity: 2.5 }, { quantity: -0.75 }])).toBe(1.75);
  });

  it('can go negative when more was sold than recorded', () => {
    expect(stockOnHand([{ quantity: 2 }, { quantity: -5 }])).toBe(-3);
  });
});

describe('stockStatus', () => {
  it('is OUT at zero or below', () => {
    expect(stockStatus(0, 10)).toBe('OUT');
    expect(stockStatus(-2, 10)).toBe('OUT');
  });

  it('is LOW when at or under the reorder level', () => {
    expect(stockStatus(6, 10)).toBe('LOW');
    expect(stockStatus(10, 10)).toBe('LOW');
  });

  it('is OK above the reorder level', () => {
    expect(stockStatus(11, 10)).toBe('OK');
    expect(stockStatus(48, 10)).toBe('OK');
  });

  it('without a reorder level only OUT is flagged', () => {
    expect(stockStatus(1)).toBe('OK');
    expect(stockStatus(0)).toBe('OUT');
  });
});

describe('unitProfit', () => {
  it('gives profit and margin on the selling price', () => {
    expect(unitProfit(rs(138), rs(150))).toEqual({ profit: rs(12), marginPercent: 8 });
  });

  it('rounds the margin to one decimal', () => {
    // 10 / 30 = 33.333...%
    expect(unitProfit(rs(20), rs(30)).marginPercent).toBe(33.3);
  });

  it('is negative when sold below cost', () => {
    expect(unitProfit(rs(150), rs(140))).toEqual({ profit: rs(-10), marginPercent: -7.1 });
  });

  it('is 0% margin when the selling price is 0 (no division by zero)', () => {
    expect(unitProfit(rs(10), 0)).toEqual({ profit: rs(-10), marginPercent: 0 });
  });
});

describe('validateProductInput', () => {
  it('accepts a normal product', () => {
    expect(validateProductInput(valid)).toEqual({ valid: true, errors: [], warnings: [] });
  });

  it('needs a name', () => {
    const r = validateProductInput({ ...valid, name: '   ' });
    expect(r.valid).toBe(false);
    expect(r.errors).toContain('NAME_REQUIRED');
  });

  it('barcode is optional but must be 6 to 14 digits when given', () => {
    const { barcode: _omit, ...withoutBarcode } = valid;
    expect(validateProductInput(withoutBarcode).valid).toBe(true);
    expect(validateProductInput({ ...valid, barcode: '12ab' }).errors).toContain('BARCODE_INVALID');
    expect(validateProductInput({ ...valid, barcode: '12345' }).errors).toContain('BARCODE_INVALID');
    expect(validateProductInput({ ...valid, barcode: '123456789012345' }).errors).toContain('BARCODE_INVALID');
    expect(validateProductInput({ ...valid, barcode: '123456' }).valid).toBe(true);
  });

  it('prices must be whole paisa and not negative', () => {
    expect(validateProductInput({ ...valid, costPrice: -1 }).errors).toContain('COST_INVALID');
    expect(validateProductInput({ ...valid, costPrice: 10.5 }).errors).toContain('COST_INVALID');
    expect(validateProductInput({ ...valid, salePrice: -1 }).errors).toContain('PRICE_INVALID');
    expect(validateProductInput({ ...valid, salePrice: Number.NaN }).errors).toContain('PRICE_INVALID');
  });

  it('selling below cost is allowed but warned', () => {
    const r = validateProductInput({ ...valid, costPrice: rs(150), salePrice: rs(140) });
    expect(r.valid).toBe(true);
    expect(r.warnings).toContain('SALE_BELOW_COST');
  });

  it('stock and reorder level cannot be negative', () => {
    expect(validateProductInput({ ...valid, openingStock: -1 }).errors).toContain('STOCK_INVALID');
    expect(validateProductInput({ ...valid, reorderLevel: -1 }).errors).toContain('REORDER_INVALID');
  });

  it('whole units (piece, pack, dozen, carton) reject fractional stock', () => {
    expect(validateProductInput({ ...valid, unit: 'PIECE', openingStock: 2.5 }).errors).toContain('STOCK_INVALID');
    expect(validateProductInput({ ...valid, unit: 'DOZEN', openingStock: 1.5 }).errors).toContain('STOCK_INVALID');
  });

  it('loose units (kg, gram, litre, metre) allow fractional stock', () => {
    expect(validateProductInput({ ...valid, unit: 'KG', openingStock: 2.5 }).valid).toBe(true);
    expect(validateProductInput({ ...valid, unit: 'LITRE', openingStock: 0.75 }).valid).toBe(true);
  });

  it('reports every problem at once', () => {
    const r = validateProductInput({ ...valid, name: '', costPrice: -5, openingStock: -1 });
    expect(r.errors).toEqual(expect.arrayContaining(['NAME_REQUIRED', 'COST_INVALID', 'STOCK_INVALID']));
  });
});
