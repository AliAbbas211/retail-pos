import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { BRANCH, cash, manager, makeWorld } from './fixtures';

let w: Awaited<ReturnType<typeof makeWorld>>;
let n = 0;
beforeEach(async () => {
  w = await makeWorld(); // 2026-11-01 10:00 UTC = 15:00 in Pakistan
  n = 0;
});

const sell = (items: Array<{ productId: string; quantity: number }>, payments: Array<{ method: 'CASH' | 'CARD'; amount: number }>, extra: object = {}) =>
  w.sales.createSale(manager, { clientId: `s${++n}`, items, payments, ...extra });
const day = (date: string) => new Date(`${date}T10:00:00Z`);

describe('sales report', () => {
  it('defaults to the last 7 days ending today, empty days included', async () => {
    const r = await w.reports.salesReport('branch-1', {});
    expect(r.from).toBe('2026-10-26');
    expect(r.to).toBe('2026-11-01');
    expect(r.days).toHaveLength(7);
    expect(r.totals).toMatchObject({ bills: 0, netSales: 0, profit: 0 });
  });

  it('only one end given: from defaults to 6 days before `to`, to defaults to today', async () => {
    expect((await w.reports.salesReport('branch-1', { to: '2026-11-10' })).from).toBe('2026-11-04');
    expect((await w.reports.salesReport('branch-1', { from: '2026-10-30' })).to).toBe('2026-11-01');
  });

  it('adds up bills, discounts, cost and profit', async () => {
    await sell([{ productId: w.tapal.id, quantity: 2 }], cash(rs(300)));
    await sell([{ productId: w.daal.id, quantity: 1 }], cash(rs(300)), { billDiscount: { type: 'fixed', value: rs(20) } });
    const r = await w.reports.salesReport('branch-1', { from: '2026-11-01', to: '2026-11-01' });
    expect(r.days).toHaveLength(1);
    expect(r.days[0]).toMatchObject({ date: '2026-11-01', bills: 2, grossSales: rs(300 + 300), discounts: rs(20), cost: rs(276 + 290), profit: rs(600 - 566), netSales: rs(600), refunds: 0 });
    expect(r.totals.averageBill).toBe(rs(300));
  });

  it('a return lowers net sales on the day it is made and takes the cost back when the goods are restocked', async () => {
    const { sale } = await sell([{ productId: w.tapal.id, quantity: 2 }], cash(rs(300)));
    w.clock.now = day('2026-11-02');
    await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] });
    const r = await w.reports.salesReport('branch-1', { from: '2026-11-01', to: '2026-11-02' });
    expect(r.days[0]).toMatchObject({ netSales: rs(300), cost: rs(276), profit: rs(24) });
    expect(r.days[1]).toMatchObject({ returns: 1, refunds: rs(150), netSales: -rs(150), cost: -rs(138), profit: -rs(12) });
    expect(r.totals).toMatchObject({ netSales: rs(150), cost: rs(138), profit: rs(12) });
  });

  it('damaged goods that come back are a loss: the money goes back, the cost stays', async () => {
    const { sale } = await sell([{ productId: w.tapal.id, quantity: 2 }], cash(rs(300)));
    await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1, restock: false }] });
    const r = await w.reports.salesReport('branch-1', { from: '2026-11-01', to: '2026-11-01' });
    expect(r.totals).toMatchObject({ netSales: rs(150), cost: rs(276), profit: -rs(126) });
  });

  it('a late-synced bill counts on the day it was sold; the branch is respected', async () => {
    await sell([{ productId: w.tapal.id, quantity: 1 }], cash(rs(150)), { soldAt: '2026-10-30T09:00:00Z' });
    const r = await w.reports.salesReport('branch-1', { from: '2026-10-30', to: '2026-11-01' });
    expect(r.days.map((d) => d.bills)).toEqual([1, 0, 0]);
    expect((await w.reports.salesReport('branch-2', { from: '2026-10-30', to: '2026-11-01' })).totals.bills).toBe(0);
  });

  it('refuses bad dates and ranges', async () => {
    const bad = (input: object) => w.reports.salesReport('branch-1', input);
    await expect(bad({ from: '2026-02-30' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['DATE_INVALID'] });
    await expect(bad({ to: 'today' })).rejects.toMatchObject({ details: ['DATE_INVALID'] });
    await expect(bad({ from: '2026-11-02', to: '2026-11-01' })).rejects.toMatchObject({ details: ['RANGE_INVALID'] });
    await expect(bad({ from: '2025-01-01', to: '2026-11-01' })).rejects.toMatchObject({ details: ['RANGE_TOO_LARGE'] });
  });
});

describe('top products', () => {
  beforeEach(async () => {
    await sell([{ productId: w.tapal.id, quantity: 4 }], cash(rs(600)));
    await sell([{ productId: w.daal.id, quantity: 2.5 }], cash(rs(800)));
    await sell([{ productId: w.tapal.id, quantity: 1 }, { productId: w.pump.id, quantity: 1 }], cash(rs(12150)));
  });
  const top = (input: object = {}) => w.reports.topProducts('branch-1', { from: '2026-11-01', to: '2026-11-01', ...input });

  it('ranks by revenue by default and shows quantity, revenue, cost and profit', async () => {
    const r = await top();
    expect(r.items.map((p) => p.name)).toEqual(['Water Pump 1HP', 'Daal Masoor 1kg', 'Tapal Danedar 100gm']);
    expect(r.items[2]).toEqual({ productId: w.tapal.id, name: 'Tapal Danedar 100gm', soldQuantity: 5, returnedQuantity: 0, netQuantity: 5, revenue: rs(750), cost: rs(690), profit: rs(60) });
    expect(r).toMatchObject({ from: '2026-11-01', to: '2026-11-01', by: 'revenue', limit: 10 });
  });

  it('can rank by quantity or profit and cut the list', async () => {
    expect((await top({ by: 'quantity' })).items.map((p) => p.name)[0]).toBe('Tapal Danedar 100gm');
    expect((await top({ by: 'profit', limit: 1 })).items.map((p) => p.name)).toEqual(['Water Pump 1HP']);
  });

  it('returns made in the same period reduce the quantity and, in proportion, revenue and cost', async () => {
    const { sale } = await sell([{ productId: w.tapal.id, quantity: 5 }], cash(rs(750)));
    await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 5 }] });
    const tapal = (await top()).items.find((p) => p.productId === w.tapal.id)!;
    expect(tapal).toMatchObject({ soldQuantity: 10, returnedQuantity: 5, netQuantity: 5, revenue: rs(750), cost: rs(690) });
  });

  it('a return of a bill sold in an earlier period is not counted against this period', async () => {
    const { sale } = await sell([{ productId: w.cheeni.id, quantity: 1 }], cash(rs(165)), { soldAt: '2026-10-30T09:00:00Z' });
    w.clock.now = day('2026-11-02');
    await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] });
    const r = await w.reports.topProducts('branch-1', { from: '2026-11-02', to: '2026-11-02' });
    expect(r.items).toEqual([]);
  });

  it('refuses a bad ranking or limit', async () => {
    await expect(top({ by: 'luck' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['BY_INVALID'] });
    for (const limit of [0, 101, 2.5, '5']) await expect(top({ limit })).rejects.toMatchObject({ details: ['LIMIT_INVALID'] });
  });
});

describe('stock value', () => {
  it('values the shelf at cost and at the selling price', async () => {
    const r = await w.reports.stockValue('branch-1');
    expect(r).toEqual({ products: 5, inStock: 5, outOfStock: 0, units: 173, costValue: rs(9_492_400 / 100), retailValue: rs(10_985_000 / 100), potentialProfit: rs((10_985_000 - 9_492_400) / 100) });
  });

  it('sold stock leaves the value; empty items are counted as out of stock', async () => {
    await sell([{ productId: w.pump.id, quantity: 5 }], cash(rs(60_000)));
    const r = await w.reports.stockValue('branch-1');
    expect(r).toMatchObject({ inStock: 4, outOfStock: 1, units: 168, costValue: rs(9_492_400 / 100 - 50_000) });
  });

  it('a shop without items has nothing', async () => {
    expect(await w.reports.stockValue('branch-2')).toMatchObject({ products: 0, costValue: 0, units: 0 });
  });
});

describe('udhaar and payables', () => {
  it('lists customers who owe money, biggest first, with the total', async () => {
    const asif = await w.customers.createCustomer('branch-1', { name: 'Asif Store', phone: '0300-2222222' });
    await w.customers.createCustomer('branch-1', { name: 'Clean Account', phone: '0300-3333333' });
    await sell([{ productId: w.tapal.id, quantity: 2 }], [], { customerId: w.kamran.id, creditAmount: rs(300) });
    await sell([{ productId: w.daal.id, quantity: 1 }], [], { customerId: asif.id, creditAmount: rs(320) });
    await w.customers.receivePayment('branch-1', w.kamran.id, rs(100), 'CASH');
    const r = await w.reports.udhaar('branch-1');
    expect(r.items.map((c) => [c.name, c.balance])).toEqual([['Asif Store', rs(320)], ['Kamran Traders', rs(200)]]);
    expect(r).toMatchObject({ count: 2, total: rs(520) });
    expect(r.items[0]).toMatchObject({ customerId: asif.id, phone: '0300-2222222' });
  });

  it('a customer who paid everything drops off the list', async () => {
    await sell([{ productId: w.tapal.id, quantity: 2 }], [], { customerId: w.kamran.id, creditAmount: rs(300) });
    await w.customers.receivePayment('branch-1', w.kamran.id, rs(300), 'CASH');
    expect(await w.reports.udhaar('branch-1')).toMatchObject({ items: [], count: 0, total: 0 });
  });

  it('lists suppliers we owe money, biggest first, with the total', async () => {
    const lucky = await w.purchasing.createSupplier('branch-1', { name: 'Lucky Traders' });
    const kisan = await w.purchasing.createSupplier('branch-1', { name: 'Kisan Mills' });
    await w.purchasing.createSupplier('branch-1', { name: 'Settled Co' });
    await w.purchasing.createPurchase(manager, { clientId: 'b1', supplierId: lucky.id, items: [{ productId: w.tapal.id, quantity: 10, unitCost: rs(140) }], paid: rs(400) });
    await w.purchasing.createPurchase(manager, { clientId: 'b2', supplierId: kisan.id, items: [{ productId: w.daal.id, quantity: 10, unitCost: rs(300) }] });
    const r = await w.reports.payables('branch-1');
    expect(r.items.map((s) => [s.name, s.balance])).toEqual([['Kisan Mills', rs(3000)], ['Lucky Traders', rs(1000)]]);
    expect(r).toMatchObject({ count: 2, total: rs(4000) });
    expect(r.items[0]).toMatchObject({ supplierId: kisan.id });
  });

  it('does not show another branch', async () => {
    await sell([{ productId: w.tapal.id, quantity: 2 }], [], { customerId: w.kamran.id, creditAmount: rs(300) });
    expect((await w.reports.udhaar('branch-2')).items).toEqual([]);
    expect((await w.reports.payables('branch-2')).items).toEqual([]);
  });
});

describe('activity log', () => {
  it('lists bills with who sold them and how much discount was given', async () => {
    await w.store.repos.users.insert({
      id: manager.id, branchId: BRANCH, name: 'Kamran Manager', identifier: '03001234567', passwordHash: 'x',
      role: 'MANAGER', isActive: true, failedAttempts: 0, createdAt: '2026-01-01T00:00:00.000Z',
    });
    await sell([{ productId: w.tapal.id, quantity: 2 }], cash(rs(280)), { billDiscount: { type: 'fixed', value: rs(20) } });
    const r = await w.reports.activityLog('branch-1', { from: '2026-11-01', to: '2026-11-01' });
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ type: 'SALE', staffId: manager.id, staffName: 'Kamran Manager', refNo: '000001', amount: rs(280), discount: rs(20) });
  });

  it('lists a return under who processed it, newest first alongside sales', async () => {
    const { sale } = await sell([{ productId: w.tapal.id, quantity: 2 }], cash(rs(300)));
    w.clock.now = new Date('2026-11-01T18:00:00Z');
    await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] });
    const r = await w.reports.activityLog('branch-1', { from: '2026-11-01', to: '2026-11-01' });
    expect(r.items.map((i) => i.type)).toEqual(['RETURN', 'SALE']);
    expect(r.items[0]).toMatchObject({ type: 'RETURN', staffId: manager.id, refNo: '000001-R1' });
  });

  it('falls back to the raw staff id when the account could not be resolved to a name', async () => {
    await sell([{ productId: w.tapal.id, quantity: 1 }], cash(rs(150)));
    const r = await w.reports.activityLog('branch-1', { from: '2026-11-01', to: '2026-11-01' });
    expect(r.items[0]!.staffName).toBe(manager.id);
  });

  it('does not show another branch', async () => {
    await sell([{ productId: w.tapal.id, quantity: 1 }], cash(rs(150)));
    expect((await w.reports.activityLog('branch-2', { from: '2026-11-01', to: '2026-11-01' })).items).toEqual([]);
  });
});
