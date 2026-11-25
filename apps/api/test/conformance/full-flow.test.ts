import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';
import { rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from '../helpers';
import { createTestDatabase, type TestDatabase } from '../pg-helper';

/**
 * Whole-system checks that run on a REAL database: against PostgreSQL by default, and against the PHP + MySQL
 * backend with `npm run test:php`. Both must behave exactly the same, including bills racing each other.
 */
const php = inject('phpTarget');
let db: TestDatabase | undefined;
let ctx: TestContext;
let manager: { authorization: string };
let cashier: { authorization: string };
let owner: { authorization: string };

beforeAll(async () => {
  if (!php) db = await createTestDatabase();
});
afterAll(async () => db?.close());

async function boot() {
  if (php) {
    ctx = await buildTestApp();
  } else {
    await db!.reset();
    const [branch1, branch2] = [randomUUID(), randomUUID()];
    await db!.store.pool.query(`INSERT INTO branches (id, name) VALUES ($1, 'Main'), ($2, 'Second')`, [branch1, branch2]);
    ctx = await buildTestApp({ uow: db!.store.uow, branch1, branch2 });
  }
  manager = await ctx.as('manager');
  cashier = await ctx.as('cashier');
  owner = await ctx.as('owner');
}

const post = (headers: { authorization: string }, url: string, payload: object) => ctx.app.inject({ method: 'POST', url, headers, payload });
const addProduct = async (payload: object) => (await post(manager, '/products', payload)).json();

describe('full flow (real database, real HTTP-level rules)', () => {
  beforeEach(async () => boot());

  it('item, customer, udhaar bill with loyalty, Paisay lo, and the cashier never sees profit', async () => {
    const pump = await addProduct({ name: 'Water Pump 1HP', unit: 'PIECE', costPrice: rs(10_000), salePrice: rs(12_000), openingStock: 5, barcode: '8961001111111' });
    expect(pump.onHand).toBe(5);
    const customer = (await post(cashier, '/customers', { name: 'Kamran Traders', phone: '0300-1111111' })).json();

    const res = await post(cashier, '/sales', {
      clientId: 'dev1-1', customerId: customer.id, items: [{ productId: pump.id, quantity: 1 }],
      payments: [{ method: 'CASH', amount: rs(2000) }], creditAmount: rs(10_000),
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ receiptNo: '000001', netTotal: rs(12_000), loyaltyEarned: 120 });
    expect(res.json()).not.toHaveProperty('profit');

    const after = (await ctx.app.inject({ method: 'GET', url: `/customers/${customer.id}`, headers: cashier })).json();
    expect(after).toMatchObject({ udhaarBalance: rs(10_000), points: 120 });
    expect((await ctx.app.inject({ method: 'GET', url: `/products/${pump.id}`, headers: manager })).json().onHand).toBe(4);

    const paid = await post(cashier, `/customers/${customer.id}/payments`, { amount: rs(4000), method: 'EASYPAISA' });
    expect(paid.json().udhaarBalance).toBe(rs(6000));

    const asManager = (await ctx.app.inject({ method: 'GET', url: `/sales/${res.json().id}`, headers: manager })).json();
    expect(asManager).toMatchObject({ profit: rs(2000), costTotal: rs(10_000) });
    expect(asManager.lines[0]).toMatchObject({ name: 'Water Pump 1HP', quantity: 1 });
  });

  it('price change, purchase limit and loyalty settings are saved and used', async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
    await ctx.app.inject({ method: 'PATCH', url: `/products/${tapal.id}/prices`, headers: manager, payload: { salePrice: rs(160) } });
    await ctx.app.inject({ method: 'PUT', url: `/products/${tapal.id}/purchase-limit`, headers: manager, payload: { quantity: 5, period: 'PER_ORDER' } });
    const buy = (q: number, id: string) => post(cashier, '/sales', { clientId: id, items: [{ productId: tapal.id, quantity: q }], payments: [{ method: 'CASH', amount: rs(160) * q }] });
    expect((await buy(6, 'lim-1')).statusCode).toBe(422);
    expect((await buy(5, 'lim-2')).statusCode).toBe(201);

    expect((await ctx.app.inject({ method: 'PUT', url: '/settings/loyalty', headers: owner, payload: { enabled: true, mode: 'MONTHLY', minBillAmount: rs(10_000), unitAmount: rs(100), pointsPerUnit: 1, redeemValuePerPoint: rs(1) } })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: '/settings/loyalty', headers: cashier })).json().mode).toBe('MONTHLY');
    const history = (await ctx.app.inject({ method: 'GET', url: `/products/${tapal.id}/price-history`, headers: manager })).json();
    expect(history).toHaveLength(1);
  });

  it('a bill sent 8 times at once (offline retries) is saved exactly once', async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
    const customer = (await post(cashier, '/customers', { name: 'Kamran', phone: '0300-2222222' })).json();
    const body = { clientId: 'dev1-same', customerId: customer.id, items: [{ productId: tapal.id, quantity: 4 }], payments: [], creditAmount: rs(600) };

    const results = await Promise.all(Array.from({ length: 8 }, () => post(cashier, '/sales', body)));
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(7);
    expect(new Set(results.map((r) => r.json().id)).size).toBe(1);

    expect((await ctx.app.inject({ method: 'GET', url: `/products/${tapal.id}`, headers: manager })).json().onHand).toBe(44);
    expect((await ctx.app.inject({ method: 'GET', url: `/customers/${customer.id}`, headers: cashier })).json().udhaarBalance).toBe(rs(600));
    expect((await ctx.app.inject({ method: 'GET', url: '/sales', headers: cashier })).json()).toHaveLength(1);
    const next = await post(cashier, '/sales', { clientId: 'dev1-next', items: [{ productId: tapal.id, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(150) }] });
    expect(next.json().receiptNo).toBe('000002'); // no number lost to the retries
  });

  it('two credit bills at once cannot together go over the customer’s credit limit', async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
    const customer = (await post(cashier, '/customers', { name: 'Limited', phone: '0300-3333333', creditLimit: rs(500) })).json();
    const credit = (id: string) => post(cashier, '/sales', { clientId: id, customerId: customer.id, items: [{ productId: tapal.id, quantity: 3 }], payments: [], creditAmount: rs(450) });

    const results = await Promise.all([credit('race-a'), credit('race-b'), credit('race-c')]);
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 422)).toHaveLength(2);
    expect((await ctx.app.inject({ method: 'GET', url: `/customers/${customer.id}`, headers: cashier })).json().udhaarBalance).toBe(rs(450));
  });

  it('two bills at once cannot together go over a per-day purchase limit', async () => {
    const ghee = await addProduct({ name: 'Ghee 1kg', unit: 'PACK', costPrice: rs(500), salePrice: rs(560), openingStock: 50, purchaseLimit: { quantity: 5, period: 'PER_DAY' } });
    const customer = (await post(cashier, '/customers', { name: 'Daily', phone: '0300-4444444' })).json();
    const buy = (id: string) => post(cashier, '/sales', { clientId: id, customerId: customer.id, items: [{ productId: ghee.id, quantity: 3 }], payments: [{ method: 'CASH', amount: rs(560) * 3 }] });

    const results = await Promise.all([buy('day-a'), buy('day-b')]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 422]);
    expect((await ctx.app.inject({ method: 'GET', url: `/products/${ghee.id}`, headers: manager })).json().onHand).toBe(47);
  });
});

