import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { buildTestApp, failingUow, type TestContext } from './helpers';
import { createTestDatabase, type TestDatabase } from './pg-helper';

/** The whole API running on a real PostgreSQL: login, items, bills, udhaar, loyalty, and bills racing each other. */
let db: TestDatabase;
let ctx: TestContext;
let manager: { authorization: string };
let cashier: { authorization: string };
let owner: { authorization: string };

beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => db.close());

async function boot(wrap?: (uow: TestContext['uow']) => TestContext['uow']) {
  await db.reset();
  const [branch1, branch2] = [randomUUID(), randomUUID()];
  await db.store.pool.query(`INSERT INTO branches (id, name) VALUES ($1, 'Main'), ($2, 'Second')`, [branch1, branch2]);
  const seeded = await buildTestApp({ uow: db.store.uow, branch1, branch2 });
  // Same database, but optionally with one repository method made to fail.
  ctx = wrap ? await rebuild(seeded, wrap) : seeded;
  manager = await ctx.as('manager');
  cashier = await ctx.as('cashier');
  owner = await ctx.as('owner');
}

async function rebuild(seeded: TestContext, wrap: (u: TestContext['uow']) => TestContext['uow']): Promise<TestContext> {
  const { buildApp } = await import('../src/app');
  const app = buildApp({ uow: wrap(db.store.uow), jwtSecret: 'test-secret-test-secret-test-secret' });
  await app.ready();
  return { ...seeded, app };
}

const post = (headers: { authorization: string }, url: string, payload: object) => ctx.app.inject({ method: 'POST', url, headers, payload });
const addProduct = async (payload: object) => (await post(manager, '/products', payload)).json();

describe('failure on PostgreSQL', () => {
  beforeEach(async () => boot((uow) => failingUow(uow, 'customers', 'insertLoyalty')));

  it('a bill that fails half-way leaves nothing behind and does not use up a receipt number', async () => {
    const pump = await addProduct({ name: 'Water Pump 1HP', unit: 'PIECE', costPrice: rs(10_000), salePrice: rs(12_000), openingStock: 5 });
    // the failing wrapper breaks customers.insertLoyalty, so creating a customer is fine but a loyalty bill is not
    const customer = (await post(cashier, '/customers', { name: 'Kamran', phone: '0300-5555555' })).json();
    const res = await post(cashier, '/sales', {
      clientId: 'fail-1', customerId: customer.id, items: [{ productId: pump.id, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(12_000) }],
    });
    expect(res.statusCode).toBe(500);
    expect((await ctx.app.inject({ method: 'GET', url: `/products/${pump.id}`, headers: manager })).json().onHand).toBe(5);
    expect((await ctx.app.inject({ method: 'GET', url: '/sales', headers: cashier })).json()).toHaveLength(0);

    const walkIn = await post(cashier, '/sales', { clientId: 'fail-2', items: [{ productId: pump.id, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(12_000) }] });
    expect(walkIn.statusCode).toBe(201);
    expect(walkIn.json().receiptNo).toBe('000001');
  });
});

describe('returns on PostgreSQL', () => {
  beforeEach(async () => boot());

  const setup = async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
    const customer = (await post(cashier, '/customers', { name: 'Kamran', phone: '0300-5555555' })).json();
    const bill = (await post(cashier, '/sales', {
      clientId: 'b1', customerId: customer.id, items: [{ productId: tapal.id, quantity: 4 }], payments: [{ method: 'CASH', amount: rs(200) }], creditAmount: rs(400),
    })).json();
    return { tapal, customer, bill };
  };
  const onHand = async (id: string) => (await ctx.app.inject({ method: 'GET', url: `/products/${id}`, headers: manager })).json().onHand;

  it('takes goods back: stock, udhaar and the return record all agree', async () => {
    const { tapal, customer, bill } = await setup();
    const res = await post(manager, `/sales/${bill.id}/returns`, { clientId: 'r1', items: [{ lineNo: 1, quantity: 4 }], reason: 'wapsi' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ returnNo: `${bill.receiptNo}-R1`, refundTotal: rs(600), creditReversed: rs(400), cashRefund: rs(200) });
    expect(await onHand(tapal.id)).toBe(48);
    expect((await ctx.app.inject({ method: 'GET', url: `/customers/${customer.id}`, headers: cashier })).json().udhaarBalance).toBe(0);
    const listed = (await ctx.app.inject({ method: 'GET', url: `/sales/${bill.id}/returns`, headers: manager })).json();
    expect(listed).toHaveLength(1);
    expect(listed[0].lines[0]).toMatchObject({ lineNo: 1, quantity: 4, restocked: true });
  });

  it('two devices returning the whole bill at the same moment: only one wins', async () => {
    const { tapal, bill } = await setup();
    const results = await Promise.all(
      ['x1', 'x2', 'x3'].map((clientId) => post(manager, `/sales/${bill.id}/returns`, { clientId, items: [{ lineNo: 1, quantity: 4 }] })),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 422, 422]);
    expect(await onHand(tapal.id)).toBe(48);
  });

  it('the same return sent twice at the same moment is stored once', async () => {
    const { tapal, bill } = await setup();
    const results = await Promise.all([1, 2, 3].map(() => post(manager, `/sales/${bill.id}/returns`, { clientId: 'same', items: [{ lineNo: 1, quantity: 1 }] })));
    expect(results.every((r) => r.statusCode === 201 || r.statusCode === 200)).toBe(true);
    expect(new Set(results.map((r) => r.json().id)).size).toBe(1);
    expect(await onHand(tapal.id)).toBe(45);
  });
});

describe('a return that fails half-way on PostgreSQL', () => {
  beforeEach(async () => boot());

  it('leaves stock, udhaar and returns exactly as before', async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
    const customer = (await post(cashier, '/customers', { name: 'Kamran', phone: '0300-5555555' })).json();
    const bill = (await post(cashier, '/sales', { clientId: 'c1', customerId: customer.id, items: [{ productId: tapal.id, quantity: 2 }], payments: [], creditAmount: rs(300) })).json();

    // Same database, but now writing the udhaar ledger fails: the return must be undone completely.
    const healthy = ctx;
    ctx = await rebuild(healthy, (uow) => failingUow(uow, 'customers', 'insertLedger'));
    const res = await post(manager, `/sales/${bill.id}/returns`, { clientId: 'r1', items: [{ lineNo: 1, quantity: 2 }] });
    expect(res.statusCode).toBe(500);
    ctx = healthy;

    expect((await ctx.app.inject({ method: 'GET', url: `/products/${tapal.id}`, headers: manager })).json().onHand).toBe(46);
    expect((await ctx.app.inject({ method: 'GET', url: `/customers/${customer.id}`, headers: cashier })).json().udhaarBalance).toBe(rs(300));
    expect((await ctx.app.inject({ method: 'GET', url: `/sales/${bill.id}/returns`, headers: manager })).json()).toEqual([]);

    // and the same return works afterwards, with the same device id
    expect((await post(manager, `/sales/${bill.id}/returns`, { clientId: 'r1', items: [{ lineNo: 1, quantity: 2 }] })).statusCode).toBe(201);
  });
});

describe('purchasing on PostgreSQL', () => {
  beforeEach(async () => boot());

  const setup = async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
    const supplier = (await post(manager, '/suppliers', { name: 'Lucky Traders' })).json();
    return { tapal, supplier };
  };
  const onHand = async (id: string) => (await ctx.app.inject({ method: 'GET', url: `/products/${id}`, headers: manager })).json().onHand;
  const payable = async (id: string) => (await ctx.app.inject({ method: 'GET', url: `/suppliers/${id}`, headers: manager })).json().payable;

  it('buys stock: stock, cost price, supplier statement and the purchase record all agree', async () => {
    const { tapal, supplier } = await setup();
    const res = await post(manager, '/purchases', { clientId: 'p1', supplierId: supplier.id, items: [{ productId: tapal.id, quantity: 24, unitCost: rs(140) }], paid: rs(1000) });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ purchaseNo: 'PUR-000001', total: rs(3360), credit: rs(2360) });
    expect(await onHand(tapal.id)).toBe(72);
    expect(await payable(supplier.id)).toBe(rs(2360));
    const ledger = (await ctx.app.inject({ method: 'GET', url: `/suppliers/${supplier.id}/ledger`, headers: manager })).json();
    expect(ledger.map((e: { type: string; balance: number }) => [e.type, e.balance])).toEqual([['PURCHASE', rs(3360)], ['PAYMENT', rs(2360)]]);
  });

  it('the same purchase sent three times at the same moment is stored once', async () => {
    const { tapal, supplier } = await setup();
    const results = await Promise.all([1, 2, 3].map(() => post(manager, '/purchases', { clientId: 'same', supplierId: supplier.id, items: [{ productId: tapal.id, quantity: 10, unitCost: rs(140) }] })));
    expect(results.every((r) => r.statusCode === 201 || r.statusCode === 200)).toBe(true);
    expect(new Set(results.map((r) => r.json().id)).size).toBe(1);
    expect(await onHand(tapal.id)).toBe(58);
    expect(await payable(supplier.id)).toBe(rs(1400));
  });

  it('different purchases at the same moment get different numbers and every one is counted', async () => {
    const { tapal, supplier } = await setup();
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => post(manager, '/purchases', { clientId: `c${i}`, supplierId: supplier.id, items: [{ productId: tapal.id, quantity: 1, unitCost: rs(140) }] })));
    expect(results.every((r) => r.statusCode === 201)).toBe(true);
    expect(new Set(results.map((r) => r.json().purchaseNo)).size).toBe(6);
    expect(await onHand(tapal.id)).toBe(54);
    expect(await payable(supplier.id)).toBe(rs(840));
  });

  it('payments at the same moment can never pay out more than is owed', async () => {
    const { tapal, supplier } = await setup();
    await post(manager, '/purchases', { clientId: 'p1', supplierId: supplier.id, items: [{ productId: tapal.id, quantity: 10, unitCost: rs(140) }] });
    const results = await Promise.all(Array.from({ length: 4 }, () => post(manager, `/suppliers/${supplier.id}/payments`, { amount: rs(500), method: 'CASH' })));
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 200, 422, 422]);
    expect(await payable(supplier.id)).toBe(rs(400));
  });
});

describe('sending goods back to the supplier on PostgreSQL', () => {
  beforeEach(async () => boot());

  const setup = async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 0 });
    const supplier = (await post(manager, '/suppliers', { name: 'Lucky Traders' })).json();
    const purchase = (await post(manager, '/purchases', { clientId: 'p1', supplierId: supplier.id, items: [{ productId: tapal.id, quantity: 24, unitCost: rs(140) }] })).json();
    return { tapal, supplier, purchase };
  };
  const onHand = async (id: string) => (await ctx.app.inject({ method: 'GET', url: `/products/${id}`, headers: manager })).json().onHand;
  const payable = async (id: string) => (await ctx.app.inject({ method: 'GET', url: `/suppliers/${id}`, headers: manager })).json().payable;

  it('stock, supplier statement and the return record all agree, and the statement keeps its order', async () => {
    const { tapal, supplier, purchase } = await setup();
    const res = await post(manager, `/purchases/${purchase.id}/returns`, { clientId: 'r1', items: [{ lineNo: 1, quantity: 4 }], refundReceived: rs(100) });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ returnNo: 'PUR-000001-R1', creditTotal: rs(560), refundReceived: rs(100) });
    expect(await onHand(tapal.id)).toBe(20);
    expect(await payable(supplier.id)).toBe(rs(3360 - 560 + 100));
    const ledger = (await ctx.app.inject({ method: 'GET', url: `/suppliers/${supplier.id}/ledger`, headers: manager })).json();
    expect(ledger.map((e: { type: string }) => e.type)).toEqual(['PURCHASE', 'RETURN', 'REFUND']);
  });

  it('the same return sent three times at the same moment is stored once', async () => {
    const { tapal, purchase } = await setup();
    const results = await Promise.all([1, 2, 3].map(() => post(manager, `/purchases/${purchase.id}/returns`, { clientId: 'same', items: [{ lineNo: 1, quantity: 4 }] })));
    expect(results.every((r) => r.statusCode === 201 || r.statusCode === 200)).toBe(true);
    expect(new Set(results.map((r) => r.json().id)).size).toBe(1);
    expect(await onHand(tapal.id)).toBe(20);
  });

  it('returns at the same moment can never send back more than was bought', async () => {
    const { tapal, supplier, purchase } = await setup();
    const results = await Promise.all(Array.from({ length: 4 }, (_, i) => post(manager, `/purchases/${purchase.id}/returns`, { clientId: `c${i}`, items: [{ lineNo: 1, quantity: 10 }] })));
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 201, 422, 422]);
    expect(await onHand(tapal.id)).toBe(4);
    expect(await payable(supplier.id)).toBe(rs(3360 - 2800));
    const numbers = (await ctx.app.inject({ method: 'GET', url: `/purchases/${purchase.id}/returns`, headers: manager })).json().map((r: { returnNo: string }) => r.returnNo);
    expect(numbers).toEqual(['PUR-000001-R1', 'PUR-000001-R2']);
  });

  it('a failure half-way leaves stock and the statement exactly as before', async () => {
    const { tapal, supplier, purchase } = await setup();
    const payload = { clientId: 'atomic', items: [{ lineNo: 1, quantity: 4 }], refundReceived: rs(100) };
    const healthy = ctx;
    ctx = await rebuild(healthy, (uow) => failingUow(uow, 'purchasing', 'insertPurchaseReturn'));
    expect((await post(manager, `/purchases/${purchase.id}/returns`, payload)).statusCode).toBe(500);
    ctx = healthy;
    expect(await onHand(tapal.id)).toBe(24);
    expect(await payable(supplier.id)).toBe(rs(3360));
    const ok = await post(manager, `/purchases/${purchase.id}/returns`, payload);
    expect([ok.statusCode, ok.json().returnNo]).toEqual([201, 'PUR-000001-R1']);
  });
});

describe('cash book on PostgreSQL', () => {
  beforeEach(async () => boot());

  const today = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
  const entry = (clientId: string, payload: object = {}) => post(manager, '/cashbook/entries', { clientId, kind: 'EXPENSE', amount: rs(100), category: 'Tea', ...payload });

  it('the whole day adds up: bills, udhaar, supplier, kharcha and the owner\'s cash', async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 20 });
    await post(manager, '/sales', { clientId: 's1', items: [{ productId: tapal.id, quantity: 2 }], payments: [{ method: 'CASH', amount: rs(300) }] });
    await post(manager, '/sales', { clientId: 's2', items: [{ productId: tapal.id, quantity: 1 }], payments: [{ method: 'CARD', amount: rs(150) }] });
    const supplier = (await post(manager, '/suppliers', { name: 'Lucky Traders' })).json();
    await post(manager, '/purchases', { clientId: 'p1', supplierId: supplier.id, items: [{ productId: tapal.id, quantity: 10, unitCost: rs(140) }], paid: rs(600) });
    await entry('k1', { amount: rs(50) });
    await post(manager, '/cashbook/entries', { clientId: 'k2', kind: 'CASH_IN', amount: rs(1000) });
    const summary = (await ctx.app.inject({ method: 'GET', url: '/cashbook/summary', headers: manager })).json();
    expect(summary).toMatchObject({ date: today(), totals: { sales: rs(450), supplierPayments: rs(600), expenses: rs(50), ownerIn: rs(1000) }, expectedCash: rs(300 - 600 - 50 + 1000) });
    expect(summary.byMethod.CARD).toMatchObject({ in: rs(150) });
  });

  it('the same kharcha sent three times at the same moment is stored once', async () => {
    const results = await Promise.all([1, 2, 3].map(() => entry('same')));
    expect(results.every((r) => r.statusCode === 201 || r.statusCode === 200)).toBe(true);
    expect(new Set(results.map((r) => r.json().id)).size).toBe(1);
    expect((await ctx.app.inject({ method: 'GET', url: '/cashbook/summary', headers: manager })).json().totals.expenses).toBe(rs(100));
  });

  it('the same closing sent at the same moment is stored once, and a different one for that day loses', async () => {
    const same = await Promise.all([1, 2, 3].map(() => post(manager, '/cashbook/closings', { clientId: 'same', countedCash: 0 })));
    expect(same.every((r) => r.statusCode === 201 || r.statusCode === 200)).toBe(true);
    expect(new Set(same.map((r) => r.json().id)).size).toBe(1);
    const other = await post(manager, '/cashbook/closings', { clientId: 'other', countedCash: 0 });
    expect([other.statusCode, other.json().error]).toEqual([409, 'DAY_ALREADY_CLOSED']);
  });

  it('two different closings for the same day at the same moment: exactly one wins', async () => {
    const results = await Promise.all(['a', 'b', 'c'].map((id) => post(manager, '/cashbook/closings', { clientId: id, countedCash: 0 })));
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409, 409]);
  });

  it('the next day opens with the cash that was counted, read back from the database', async () => {
    const yesterday = new Date(Date.now() + 5 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
    const closed = await post(manager, '/cashbook/closings', { clientId: 'y', date: yesterday, countedCash: rs(1234) });
    expect(closed.statusCode).toBe(201);
    expect(closed.json().businessDate).toBe(yesterday);
    const summary = (await ctx.app.inject({ method: 'GET', url: '/cashbook/summary', headers: manager })).json();
    expect(summary).toMatchObject({ openingCash: rs(1234), expectedCash: rs(1234) });
    expect(summary.closing).toBeUndefined();
    const stored = (await ctx.app.inject({ method: 'GET', url: `/cashbook/summary?date=${yesterday}`, headers: manager })).json();
    expect(stored.closing.summary.totals.sales).toBe(0);
    expect(stored.changedSinceClose).toBe(false);
  });

  it('a failure half-way writes nothing', async () => {
    const healthy = ctx;
    ctx = await rebuild(healthy, (uow) => failingUow(uow, 'cashbook', 'insertClosing'));
    expect((await post(manager, '/cashbook/closings', { clientId: 'atomic', countedCash: 0 })).statusCode).toBe(500);
    ctx = healthy;
    expect((await ctx.app.inject({ method: 'GET', url: '/cashbook/closings', headers: manager })).json()).toEqual([]);
    expect((await post(manager, '/cashbook/closings', { clientId: 'atomic', countedCash: 0 })).statusCode).toBe(201);
  });
});

describe('reports on PostgreSQL', () => {
  beforeEach(async () => boot());
  const get = (url: string) => ctx.app.inject({ method: 'GET', url, headers: manager });

  it('puts bills on the right shop day around midnight (UTC+5) and adds up money exactly', async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 50 });
    const bill = (clientId: string, soldAt: string) => post(manager, '/sales', { clientId, soldAt, items: [{ productId: tapal.id, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(150) }] });
    await bill('a', '2026-01-10T18:59:59.999Z'); // 23:59:59 on 10 January in Pakistan
    await bill('b', '2026-01-10T19:00:00.000Z'); // 00:00:00 on 11 January
    await bill('c', '2026-01-11T10:00:00.000Z');
    const r = (await get('/reports/sales?from=2026-01-10&to=2026-01-11')).json();
    expect(r.days.map((d: { bills: number }) => d.bills)).toEqual([1, 2]);
    expect(r.totals).toMatchObject({ bills: 3, grossSales: rs(450), cost: rs(414), profit: rs(36), averageBill: rs(150) });
  });

  it('stock value, best sellers, udhaar and payables agree with the database', async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
    const kamran = (await post(manager, '/customers', { name: 'Kamran Traders', phone: '0300-1111111' })).json();
    await post(manager, '/sales', { clientId: 's1', items: [{ productId: tapal.id, quantity: 2 }], payments: [], customerId: kamran.id, creditAmount: rs(300) });
    const supplier = (await post(manager, '/suppliers', { name: 'Lucky Traders' })).json();
    await post(manager, '/purchases', { clientId: 'p1', supplierId: supplier.id, items: [{ productId: tapal.id, quantity: 10, unitCost: rs(140) }], paid: rs(400) });
    expect((await get('/reports/stock-value')).json()).toMatchObject({ inStock: 1, units: 56, costValue: rs(56 * 140), retailValue: rs(56 * 150) });
    const today = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
    expect((await get(`/reports/top-products?from=${today}&to=${today}`)).json().items[0]).toMatchObject({ soldQuantity: 2, revenue: rs(300) });
    expect((await get('/reports/udhaar')).json()).toMatchObject({ count: 1, total: rs(300) });
    expect((await get('/reports/payables')).json()).toMatchObject({ count: 1, total: rs(1000) });
  });
});

describe('a purchase that fails half-way on PostgreSQL', () => {
  beforeEach(async () => boot());

  it('leaves stock, price, udhaar and the purchase number exactly as before', async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
    const supplier = (await post(manager, '/suppliers', { name: 'Lucky Traders' })).json();
    const payload = { clientId: 'p1', supplierId: supplier.id, items: [{ productId: tapal.id, quantity: 10, unitCost: rs(130) }], paid: rs(500) };

    // Same database, but now saving the purchase record fails after stock, price and number were written.
    const healthy = ctx;
    ctx = await rebuild(healthy, (uow) => failingUow(uow, 'purchasing', 'insertPurchase'));
    expect((await post(manager, '/purchases', payload)).statusCode).toBe(500);
    ctx = healthy;

    const product = (await ctx.app.inject({ method: 'GET', url: `/products/${tapal.id}`, headers: manager })).json();
    expect([product.onHand, product.costPrice]).toEqual([48, rs(138)]);
    expect((await ctx.app.inject({ method: 'GET', url: `/suppliers/${supplier.id}`, headers: manager })).json().payable).toBe(0);
    expect((await ctx.app.inject({ method: 'GET', url: '/purchases', headers: manager })).json()).toEqual([]);

    const ok = await post(manager, '/purchases', payload);
    expect(ok.statusCode).toBe(201);
    expect(ok.json().purchaseNo).toBe('PUR-000001');
  });
});

describe('offline sync on PostgreSQL', () => {
  beforeEach(async () => boot());

  const push = (headers: { authorization: string }, ops: unknown[]) => post(headers, '/sync/push', { ops });
  const pull = (headers: { authorization: string }, since?: string) =>
    ctx.app.inject({ method: 'GET', url: `/sync/pull${since === undefined ? '' : `?since=${since}`}`, headers });

  it('the same bill and the same udhaar payment sent four times at the same moment are saved once', async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
    const kamran = (await post(manager, '/customers', { name: 'Kamran', phone: '0300-5555555' })).json();
    const bill = { type: 'SALE', clientId: 'b1', payload: { customerId: kamran.id, items: [{ productId: tapal.id, quantity: 2 }], payments: [], creditAmount: rs(300) } };
    const sent = await Promise.all([1, 2, 3, 4].map(() => push(cashier, [bill])));
    const statuses = sent.map((r) => r.json().results[0].status).sort();
    expect(statuses).toEqual(['CREATED', 'DUPLICATE', 'DUPLICATE', 'DUPLICATE']);

    const pay = { type: 'CUSTOMER_PAYMENT', clientId: 'p1', payload: { customerId: kamran.id, amount: rs(100), method: 'CASH' } };
    const paid = await Promise.all([1, 2, 3, 4].map(() => push(cashier, [pay])));
    expect(paid.map((r) => r.json().results[0].status).sort()).toEqual(['CREATED', 'DUPLICATE', 'DUPLICATE', 'DUPLICATE']);

    const customer = (await ctx.app.inject({ method: 'GET', url: `/customers/${kamran.id}`, headers: manager })).json();
    const product = (await ctx.app.inject({ method: 'GET', url: `/products/${tapal.id}`, headers: manager })).json();
    expect([customer.udhaarBalance, product.onHand]).toEqual([rs(200), 46]);
  });

  it('pull gives what changed, read back from the journal in the database', async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
    const first = (await pull(cashier)).json();
    expect(first).toMatchObject({ full: true, products: [{ id: tapal.id, onHand: 48 }] });
    await push(cashier, [{ type: 'SALE', clientId: 'old', payload: { items: [{ productId: tapal.id, quantity: 3 }], payments: [{ method: 'CASH', amount: rs(450) }], soldAt: '2026-10-01T08:00:00Z' } }]);
    const next = (await pull(cashier, first.cursor)).json();
    expect(next.products).toMatchObject([{ id: tapal.id, onHand: 45 }]);
    // another shop's cursor means nothing here
    expect((await pull(owner, '999999')).statusCode).toBe(400);
  });

  it('a bill that fails half-way leaves no change in the journal', async () => {
    const tapal = await addProduct({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
    const kamran = (await post(manager, '/customers', { name: 'Kamran', phone: '0300-5555555' })).json();
    const before = Number((await db.store.pool.query('SELECT COALESCE(MAX(seq),0) AS m FROM change_journal')).rows[0].m);
    const healthy = ctx;
    ctx = await rebuild(healthy, (uow) => failingUow(uow, 'customers', 'insertLedger'));
    const r = await push(cashier, [{ type: 'SALE', clientId: 'b1', payload: { customerId: kamran.id, items: [{ productId: tapal.id, quantity: 1 }], payments: [], creditAmount: rs(150) } }]);
    ctx = healthy;
    expect(r.json().results[0]).toMatchObject({ status: 'RETRY' });
    const rows = (await db.store.pool.query('SELECT COUNT(*)::int AS n FROM change_journal WHERE seq > $1', [before])).rows[0].n;
    expect(rows).toBe(0);
  });
});
