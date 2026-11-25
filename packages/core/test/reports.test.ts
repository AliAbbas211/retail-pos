import { describe, expect, it } from 'vitest';
import { salesByDay, stockValue, topProducts, type ReportReturn, type ReportSale } from '../src';

const sale = (soldAt: string, netTotal: number, costTotal: number, discounts = 0): ReportSale => ({ soldAt, netTotal, costTotal, discounts });
const back = (createdAt: string, refundTotal: number, restockedCost = 0): ReportReturn => ({ createdAt, refundTotal, restockedCost });

describe('salesByDay', () => {
  it('lists every day of the range, empty days with zeros', () => {
    const r = salesByDay('2026-11-01', '2026-11-03', [], []);
    expect(r.days.map((d) => d.date)).toEqual(['2026-11-01', '2026-11-02', '2026-11-03']);
    expect(r.days.every((d) => d.bills === 0 && d.netSales === 0 && d.profit === 0)).toBe(true);
    expect(r.totals).toMatchObject({ bills: 0, grossSales: 0, netSales: 0, profit: 0, averageBill: 0 });
  });

  it('adds up bills, discounts, cost and profit of a day', () => {
    const r = salesByDay('2026-11-01', '2026-11-01', [sale('2026-11-01T10:00:00.000Z', 30_000, 27_600, 1_000), sale('2026-11-01T11:00:00.000Z', 15_000, 13_800)], []);
    expect(r.days[0]).toEqual({ date: '2026-11-01', bills: 2, returns: 0, grossSales: 45_000, discounts: 1_000, refunds: 0, netSales: 45_000, cost: 41_400, profit: 3_600 });
    expect(r.totals.averageBill).toBe(22_500);
  });

  it('puts a sale on its shop day, not the UTC day (Pakistan is UTC+5)', () => {
    const r = salesByDay('2026-11-01', '2026-11-02', [sale('2026-11-01T19:30:00.000Z', 10_000, 8_000), sale('2026-11-01T18:59:59.999Z', 5_000, 4_000)], []);
    expect(r.days.map((d) => d.bills)).toEqual([1, 1]);
    expect(r.days[1]).toMatchObject({ date: '2026-11-02', grossSales: 10_000 });
  });

  it('a return lowers net sales on the day it is made; goods back on the shelf give their cost back', () => {
    const r = salesByDay('2026-11-01', '2026-11-02', [sale('2026-11-01T10:00:00.000Z', 15_000, 13_800)], [back('2026-11-02T10:00:00.000Z', 15_000, 13_800)]);
    expect(r.days[0]).toMatchObject({ netSales: 15_000, cost: 13_800, profit: 1_200 });
    expect(r.days[1]).toMatchObject({ returns: 1, refunds: 15_000, netSales: -15_000, cost: -13_800, profit: -1_200 });
    expect(r.totals).toMatchObject({ netSales: 0, cost: 0, profit: 0 });
  });

  it('damaged goods that went back are a loss: the money goes back but the cost stays', () => {
    const r = salesByDay('2026-11-01', '2026-11-01', [sale('2026-11-01T10:00:00.000Z', 15_000, 13_800)], [back('2026-11-01T12:00:00.000Z', 15_000, 0)]);
    expect(r.totals).toMatchObject({ netSales: 0, cost: 13_800, profit: -13_800 });
  });

  it('ignores records outside the range', () => {
    const r = salesByDay('2026-11-02', '2026-11-02', [sale('2026-11-01T10:00:00.000Z', 1, 1), sale('2026-11-03T10:00:00.000Z', 1, 1)], [back('2026-11-03T10:00:00.000Z', 1)]);
    expect(r.totals.bills).toBe(0);
  });

  it('rounds the average bill like JavaScript (half up)', () => {
    expect(salesByDay('2026-11-01', '2026-11-01', [sale('2026-11-01T10:00:00.000Z', 1, 0), sale('2026-11-01T10:00:00.000Z', 2, 0)], []).totals.averageBill).toBe(2);
  });

  it('refuses a range that is not real', () => {
    expect(() => salesByDay('2026-02-30', '2026-03-01', [], [])).toThrow(RangeError);
    expect(() => salesByDay('2026-11-02', '2026-11-01', [], [])).toThrow(RangeError);
    expect(() => salesByDay('11-01-2026', '2026-11-01', [], [])).toThrow(RangeError);
    expect(() => salesByDay('2026-01-01', '2027-01-02', [], [])).toThrow(RangeError); // 367 days
    expect(salesByDay('2026-01-01', '2027-01-01', [], []).days).toHaveLength(366);
  });
});

describe('topProducts', () => {
  const lines = [
    { productId: 'tapal', name: 'Tapal', quantity: 4, net: 60_000, cost: 55_200 },
    { productId: 'tapal', name: 'Tapal', quantity: 6, net: 90_000, cost: 82_800 },
    { productId: 'daal', name: 'Daal', quantity: 2.5, net: 80_000, cost: 72_500 },
    { productId: 'ghee', name: 'Ghee', quantity: 1, net: 56_000, cost: 50_000 },
  ];

  it('sums lines per product and ranks by revenue by default', () => {
    const r = topProducts(lines, [], 'revenue', 10);
    expect(r.map((p) => p.productId)).toEqual(['tapal', 'daal', 'ghee']);
    expect(r[0]).toEqual({ productId: 'tapal', name: 'Tapal', soldQuantity: 10, returnedQuantity: 0, netQuantity: 10, revenue: 150_000, cost: 138_000, profit: 12_000 });
  });

  it('can rank by quantity or by profit', () => {
    expect(topProducts(lines, [], 'quantity', 10).map((p) => p.productId)).toEqual(['tapal', 'daal', 'ghee']);
    expect(topProducts(lines, [], 'profit', 10).map((p) => p.productId)).toEqual(['tapal', 'daal', 'ghee']);
    const flipped = [{ productId: 'a', name: 'A', quantity: 10, net: 10_000, cost: 9_000 }, { productId: 'b', name: 'B', quantity: 1, net: 20_000, cost: 10_000 }];
    expect(topProducts(flipped, [], 'quantity', 10)[0]!.productId).toBe('a');
    expect(topProducts(flipped, [], 'revenue', 10)[0]!.productId).toBe('b');
    expect(topProducts(flipped, [], 'profit', 10)[0]!.productId).toBe('b');
  });

  it('returned goods lower the quantity and, in proportion, the revenue and cost', () => {
    const r = topProducts(lines, [{ productId: 'tapal', quantity: 5 }], 'revenue', 10).find((p) => p.productId === 'tapal')!;
    expect(r).toMatchObject({ soldQuantity: 10, returnedQuantity: 5, netQuantity: 5, revenue: 75_000, cost: 69_000, profit: 6_000 });
  });

  it('a product that was returned completely drops to zero', () => {
    const r = topProducts([lines[3]!], [{ productId: 'ghee', quantity: 1 }], 'revenue', 10);
    expect(r[0]).toMatchObject({ netQuantity: 0, revenue: 0, cost: 0, profit: 0 });
  });

  it('keeps only the first `limit` products and breaks ties by name', () => {
    const tie = ['b', 'a', 'c'].map((id) => ({ productId: id, name: id.toUpperCase(), quantity: 1, net: 100, cost: 50 }));
    expect(topProducts(tie, [], 'revenue', 2).map((p) => p.productId)).toEqual(['a', 'b']);
  });

  it('ties are ordered by plain character order, capitals first', () => {
    const tie = ['apple', 'Zeera'].map((name) => ({ productId: name, name, quantity: 1, net: 100, cost: 50 }));
    expect(topProducts(tie, [], 'revenue', 5).map((p) => p.name)).toEqual(['Zeera', 'apple']);
  });

  it('adds fractional quantities without floating point drift', () => {
    const small = [0.1, 0.2].map((q) => ({ productId: 'x', name: 'X', quantity: q, net: 10, cost: 5 }));
    expect(topProducts(small, [], 'quantity', 5)[0]!.soldQuantity).toBe(0.3);
  });

  it('refuses a returned quantity larger than what was sold, and a bad limit', () => {
    expect(() => topProducts(lines, [{ productId: 'ghee', quantity: 2 }], 'revenue', 10)).toThrow(RangeError);
    expect(() => topProducts(lines, [], 'revenue', 0)).toThrow(RangeError);
    expect(() => topProducts(lines, [], 'revenue', 1.5)).toThrow(RangeError);
  });
});

describe('stockValue', () => {
  it('values the stock at cost and at the selling price', () => {
    const r = stockValue([
      { onHand: 48, costPrice: 13_800, salePrice: 15_000 },
      { onHand: 2.5, costPrice: 29_000, salePrice: 32_000 },
    ]);
    expect(r).toEqual({ products: 2, inStock: 2, outOfStock: 0, units: 50.5, costValue: 662_400 + 72_500, retailValue: 720_000 + 80_000, potentialProfit: 800_000 - 734_900 });
  });

  it('counts empty and negative stock as out of stock and values them at nothing', () => {
    const r = stockValue([
      { onHand: 0, costPrice: 100, salePrice: 150 },
      { onHand: -3, costPrice: 100, salePrice: 150 },
      { onHand: 1, costPrice: 100, salePrice: 150 },
    ]);
    expect(r).toMatchObject({ products: 3, inStock: 1, outOfStock: 2, units: 1, costValue: 100, retailValue: 150, potentialProfit: 50 });
  });

  it('an empty shop has nothing', () => {
    expect(stockValue([])).toEqual({ products: 0, inStock: 0, outOfStock: 0, units: 0, costValue: 0, retailValue: 0, potentialProfit: 0 });
  });

  it('rounds each product to whole paisa like JavaScript', () => {
    expect(stockValue([{ onHand: 0.5, costPrice: 101, salePrice: 203 }])).toMatchObject({ costValue: 51, retailValue: 102 });
  });
});
