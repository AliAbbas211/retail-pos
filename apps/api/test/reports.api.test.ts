import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from './helpers';

type Auth = { authorization: string };
let ctx: TestContext;
let manager: Auth;
let owner: Auth;
let cashier: Auth;
let otherBranch: Auth;
let tapalId: string;
let n = 0;

const get = (url: string, headers: Auth | null) => ctx.app.inject({ method: 'GET', url, ...(headers && { headers }) });
const post = (url: string, headers: Auth, payload: object) => ctx.app.inject({ method: 'POST', url, headers, payload });
const today = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);

beforeEach(async () => {
  n = 0;
  ctx = await buildTestApp();
  manager = await ctx.as('manager');
  owner = await ctx.as('owner');
  cashier = await ctx.as('cashier');
  otherBranch = await ctx.as('otherBranchOwner');
  tapalId = (await post('/products', manager, { name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 })).json().id;
});

const sell = (quantity: number, extra: object = {}) =>
  post('/sales', manager, { clientId: `s${++n}-${Math.random()}`, items: [{ productId: tapalId, quantity }], payments: [{ method: 'CASH', amount: rs(150) * quantity }], ...extra });

describe('GET /reports/sales', () => {
  it('shows today\'s sales, cost and profit; the last 7 days are listed by default', async () => {
    await sell(2);
    const res = await get('/reports/sales', manager);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.to).toBe(today());
    expect(body.days).toHaveLength(7);
    expect(body.days[6]).toMatchObject({ date: today(), bills: 1, grossSales: rs(300), cost: rs(276), profit: rs(24), netSales: rs(300) });
    expect(body.totals).toMatchObject({ bills: 1, averageBill: rs(300), profit: rs(24) });
  });

  it('takes a range, and a return shows up as refunds', async () => {
    const bill = (await sell(2)).json();
    await post(`/sales/${bill.id}/returns`, manager, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] });
    const res = await get(`/reports/sales?from=${today()}&to=${today()}`, owner);
    expect(res.json().days).toHaveLength(1);
    expect(res.json().totals).toMatchObject({ grossSales: rs(300), refunds: rs(150), netSales: rs(150), profit: rs(12) });
  });

  it('400 for a bad date or range', async () => {
    expect((await get('/reports/sales?from=2026-02-30', manager)).json()).toMatchObject({ error: 'VALIDATION_FAILED', details: ['DATE_INVALID'] });
    expect((await get('/reports/sales?from=2026-11-02&to=2026-11-01', manager)).json().details).toEqual(['RANGE_INVALID']);
    expect((await get('/reports/sales?from=2020-01-01&to=2026-11-01', manager)).json().details).toEqual(['RANGE_TOO_LARGE']);
  });

  it('401 without a token; a cashier may not see reports (403); another branch sees nothing', async () => {
    expect((await get('/reports/sales', null)).statusCode).toBe(401);
    expect((await get('/reports/sales', cashier)).statusCode).toBe(403);
    await sell(1);
    expect((await get('/reports/sales', otherBranch)).json().totals.bills).toBe(0);
  });
});

describe('GET /reports/top-products', () => {
  it('ranks the best sellers', async () => {
    await sell(3);
    const res = await get(`/reports/top-products?from=${today()}&to=${today()}&by=quantity&limit=5`, manager);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ by: 'quantity', limit: 5 });
    expect(res.json().items[0]).toMatchObject({ productId: tapalId, soldQuantity: 3, netQuantity: 3, revenue: rs(450), profit: rs(36) });
  });

  it('defaults to revenue and 10 items; 400 for a bad ranking or limit; 403 for a cashier', async () => {
    expect((await get('/reports/top-products', manager)).json()).toMatchObject({ by: 'revenue', limit: 10, items: [] });
    expect((await get('/reports/top-products?by=luck', manager)).json().details).toEqual(['BY_INVALID']);
    for (const limit of ['0', '101', '2.5', 'abc']) expect((await get(`/reports/top-products?limit=${limit}`, manager)).json().details).toEqual(['LIMIT_INVALID']);
    expect((await get('/reports/top-products', cashier)).statusCode).toBe(403);
  });
});

describe('GET /reports/stock-value, /reports/udhaar and /reports/payables', () => {
  it('values the stock', async () => {
    const res = await get('/reports/stock-value', manager);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ products: 1, inStock: 1, outOfStock: 0, units: 48, costValue: rs(48 * 138), retailValue: rs(48 * 150), potentialProfit: rs(48 * 12) });
    expect((await get('/reports/stock-value', cashier)).statusCode).toBe(403);
  });

  it('lists who owes us', async () => {
    const kamran = (await post('/customers', manager, { name: 'Kamran Traders', phone: '0300-1111111' })).json();
    await sell(2, { customerId: kamran.id, payments: [], creditAmount: rs(300) });
    const res = await get('/reports/udhaar', manager);
    expect(res.json()).toMatchObject({ count: 1, total: rs(300), items: [{ customerId: kamran.id, name: 'Kamran Traders', balance: rs(300) }] });
    expect((await get('/reports/udhaar', otherBranch)).json().items).toEqual([]);
    expect((await get('/reports/udhaar', cashier)).statusCode).toBe(403);
  });

  it('lists whom we owe', async () => {
    const supplier = (await post('/suppliers', manager, { name: 'Lucky Traders' })).json();
    await post('/purchases', manager, { clientId: 'p1', supplierId: supplier.id, items: [{ productId: tapalId, quantity: 10, unitCost: rs(140) }], paid: rs(400) });
    const res = await get('/reports/payables', manager);
    expect(res.json()).toMatchObject({ count: 1, total: rs(1000), items: [{ supplierId: supplier.id, name: 'Lucky Traders', balance: rs(1000) }] });
    expect((await get('/reports/payables', cashier)).statusCode).toBe(403);
  });
});

describe('GET /reports/activity-log', () => {
  it('shows who billed, the discount given, and is off-limits to a cashier', async () => {
    await sell(2);
    const res = await get('/reports/activity-log', manager);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ type: 'SALE', staffName: 'Manager', refNo: '000001', amount: rs(300), discount: 0 });
    expect((await get('/reports/activity-log', otherBranch)).json().items).toEqual([]);
    expect((await get('/reports/activity-log', cashier)).statusCode).toBe(403);
  });
});
