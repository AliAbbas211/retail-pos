import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from './helpers';

let ctx: TestContext;
let manager: { authorization: string };
let cashier: { authorization: string };
let owner: { authorization: string };
let tapalId: string;
let daalId: string;
let customerId: string;

beforeEach(async () => {
  ctx = await buildTestApp();
  manager = await ctx.as('manager');
  cashier = await ctx.as('cashier');
  owner = await ctx.as('owner');
  const add = async (payload: object) => (await ctx.app.inject({ method: 'POST', url: '/products', headers: manager, payload })).json().id as string;
  tapalId = await add({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
  daalId = await add({ name: 'Daal Masoor 1kg', unit: 'KG', costPrice: rs(290), salePrice: rs(320), openingStock: 100 });
  customerId = (await ctx.app.inject({ method: 'POST', url: '/customers', headers: cashier, payload: { name: 'Kamran Traders', phone: '0300-1111111' } })).json().id;
});

const sale = (headers: { authorization: string }, payload: object) => ctx.app.inject({ method: 'POST', url: '/sales', headers, payload });

describe('POST /sales', () => {
  const body = (extra: object = {}) => ({ clientId: 'dev1-0001', items: [{ productId: tapalId, quantity: 4 }], payments: [{ method: 'CASH', amount: rs(600) }], ...extra });

  it('201 on a new bill, 200 with the same bill when the device retries', async () => {
    const first = await sale(cashier, body());
    expect(first.statusCode).toBe(201);
    const again = await sale(cashier, body());
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(first.json().id);
    const product = (await ctx.app.inject({ method: 'GET', url: `/products/${tapalId}`, headers: manager })).json();
    expect(product.onHand).toBe(44);
  });

  it('hides cost and profit from a cashier but shows them to a manager', async () => {
    const asCashier = (await sale(cashier, body())).json();
    expect(asCashier).not.toHaveProperty('profit');
    expect(asCashier).not.toHaveProperty('costTotal');
    expect(asCashier.lines[0]).not.toHaveProperty('cost');

    const fetched = (await ctx.app.inject({ method: 'GET', url: `/sales/${asCashier.id}`, headers: manager })).json();
    expect(fetched.profit).toBe(rs(48));
    expect(fetched.lines[0].cost).toBe(rs(552));
    const fetchedByCashier = (await ctx.app.inject({ method: 'GET', url: `/sales/${asCashier.id}`, headers: cashier })).json();
    expect(fetchedByCashier).not.toHaveProperty('profit');
  });

  it('401 without a token', async () => {
    expect((await ctx.app.inject({ method: 'POST', url: '/sales', payload: body() })).statusCode).toBe(401);
  });

  it('400 for bad input with codes, 404 for an unknown product, 422 when payment does not add up', async () => {
    const empty = await sale(cashier, body({ items: [] }));
    expect(empty.statusCode).toBe(400);
    const missing = await sale(cashier, body({ clientId: 'x2', items: [{ productId: 'ghost', quantity: 1 }] }));
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe('PRODUCT_NOT_FOUND');
    const mismatch = await sale(cashier, body({ clientId: 'x3', payments: [{ method: 'CASH', amount: rs(100) }] }));
    expect(mismatch.statusCode).toBe(422);
    expect(mismatch.json().error).toBe('PAYMENT_MISMATCH');
  });

  it('403 when a cashier gives a discount above their limit; owner can', async () => {
    const discounted = body({ clientId: 'x4', items: [{ productId: tapalId, quantity: 4, discount: { type: 'percent', value: 10 } }], payments: [{ method: 'CASH', amount: rs(540) }] });
    const denied = await sale(cashier, discounted);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error).toBe('DISCOUNT_LIMIT_EXCEEDED');
    expect((await sale(owner, discounted)).statusCode).toBe(201);
  });

  it('a cashier created with a 10% limit can give 10%', async () => {
    await ctx.app.inject({
      method: 'POST', url: '/users', headers: owner,
      payload: { name: 'Bilal', identifier: 'bilal@shop.pk', password: 'Str0ngPass!', role: 'CASHIER', maxDiscountPercent: 10 },
    });
    const login = await ctx.app.inject({ method: 'POST', url: '/auth/login', payload: { identifier: 'bilal@shop.pk', password: 'Str0ngPass!' } });
    const headers = { authorization: `Bearer ${login.json().token}` };
    const res = await sale(headers, body({ clientId: 'x5', items: [{ productId: tapalId, quantity: 4, discount: { type: 'percent', value: 10 } }], payments: [{ method: 'CASH', amount: rs(540) }] }));
    expect(res.statusCode).toBe(201);
  });
});

describe('price change over HTTP', () => {
  it('manager changes the price, the next bill uses it, history is kept; cashier gets 403', async () => {
    const res = await ctx.app.inject({ method: 'PATCH', url: `/products/${tapalId}/prices`, headers: manager, payload: { salePrice: rs(160) } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ salePrice: rs(160), marginPercent: 13.8 });

    const bill = await sale(cashier, { clientId: 'pr1', items: [{ productId: tapalId, quantity: 2 }], payments: [{ method: 'CASH', amount: rs(320) }] });
    expect(bill.statusCode).toBe(201);

    const history = await ctx.app.inject({ method: 'GET', url: `/products/${tapalId}/price-history`, headers: manager });
    expect(history.json()).toHaveLength(1);
    expect(history.json()[0]).toMatchObject({ oldSalePrice: rs(150), newSalePrice: rs(160) });

    expect((await ctx.app.inject({ method: 'PATCH', url: `/products/${tapalId}/prices`, headers: cashier, payload: { salePrice: rs(1) } })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: `/products/${tapalId}/price-history`, headers: cashier })).statusCode).toBe(403);
  });

  it('400 for a bad price or no change, 404 for another branch', async () => {
    expect((await ctx.app.inject({ method: 'PATCH', url: `/products/${tapalId}/prices`, headers: manager, payload: { salePrice: -5 } })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'PATCH', url: `/products/${tapalId}/prices`, headers: manager, payload: {} })).statusCode).toBe(400);
    const other = await ctx.as('otherBranchOwner');
    expect((await ctx.app.inject({ method: 'PATCH', url: `/products/${tapalId}/prices`, headers: other, payload: { salePrice: rs(160) } })).statusCode).toBe(404);
  });
});

describe('purchase limit over HTTP', () => {
  it('product saved with a limit; cashier gets 422 above it, manager may exceed', async () => {
    const limited = await ctx.app.inject({
      method: 'POST', url: '/products', headers: manager,
      payload: { name: 'Cheeni 1kg', unit: 'PACK', costPrice: rs(150), salePrice: rs(165), openingStock: 50, purchaseLimit: { quantity: 5, period: 'PER_ORDER' } },
    });
    expect(limited.statusCode).toBe(201);
    expect(limited.json().purchaseLimit).toEqual({ quantity: 5, period: 'PER_ORDER' });
    const id = limited.json().id;
    const buy = (headers: { authorization: string }, quantity: number, clientId: string) =>
      sale(headers, { clientId, items: [{ productId: id, quantity }], payments: [{ method: 'CASH', amount: rs(165) * quantity }] });

    const denied = await buy(cashier, 6, 'lim-a');
    expect(denied.statusCode).toBe(422);
    expect(denied.json()).toMatchObject({ error: 'PURCHASE_LIMIT_EXCEEDED', details: [id] });
    expect((await buy(cashier, 5, 'lim-b')).statusCode).toBe(201);
    expect((await buy(manager, 8, 'lim-c')).statusCode).toBe(201);
  });
});

describe('admin sets the limit per item over HTTP', () => {
  it('manager sets, changes and removes the limit; cashier cannot; sales follow', async () => {
    const buy = (quantity: number, clientId: string) =>
      sale(cashier, { clientId, items: [{ productId: tapalId, quantity }], payments: [{ method: 'CASH', amount: rs(150) * quantity }] });

    expect((await buy(8, 'al-1')).statusCode).toBe(201); // no limit yet

    const set = await ctx.app.inject({ method: 'PUT', url: `/products/${tapalId}/purchase-limit`, headers: manager, payload: { quantity: 5, period: 'PER_ORDER' } });
    expect(set.statusCode).toBe(200);
    expect(set.json().purchaseLimit).toEqual({ quantity: 5, period: 'PER_ORDER' });
    expect((await buy(6, 'al-2')).statusCode).toBe(422);

    await ctx.app.inject({ method: 'PUT', url: `/products/${tapalId}/purchase-limit`, headers: manager, payload: { quantity: 10, period: 'PER_DAY' } });
    expect((await buy(6, 'al-3')).statusCode).toBe(201);

    const removed = await ctx.app.inject({ method: 'DELETE', url: `/products/${tapalId}/purchase-limit`, headers: manager });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().purchaseLimit).toBeUndefined();
    expect((await buy(20, 'al-4')).statusCode).toBe(201);

    expect((await ctx.app.inject({ method: 'PUT', url: `/products/${tapalId}/purchase-limit`, headers: cashier, payload: { quantity: 1, period: 'PER_ORDER' } })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'DELETE', url: `/products/${tapalId}/purchase-limit`, headers: cashier })).statusCode).toBe(403);
  });

  it('400 for an invalid limit, 404 for another branch', async () => {
    expect((await ctx.app.inject({ method: 'PUT', url: `/products/${tapalId}/purchase-limit`, headers: manager, payload: { quantity: 0, period: 'PER_ORDER' } })).statusCode).toBe(400);
    const other = await ctx.as('otherBranchOwner');
    expect((await ctx.app.inject({ method: 'PUT', url: `/products/${tapalId}/purchase-limit`, headers: other, payload: { quantity: 5, period: 'PER_ORDER' } })).statusCode).toBe(404);
  });
});

describe('udhaar flow over HTTP', () => {
  it('credit sale, then Paisay lo, balance goes down', async () => {
    const res = await sale(cashier, {
      clientId: 'u1', customerId, items: [{ productId: tapalId, quantity: 4 }], payments: [{ method: 'CASH', amount: rs(200) }], creditAmount: rs(400),
    });
    expect(res.statusCode).toBe(201);

    expect((await ctx.app.inject({ method: 'GET', url: `/customers/${customerId}`, headers: cashier })).json().udhaarBalance).toBe(rs(400));

    const paid = await ctx.app.inject({ method: 'POST', url: `/customers/${customerId}/payments`, headers: cashier, payload: { amount: rs(150), method: 'CASH' } });
    expect(paid.statusCode).toBe(200);
    expect(paid.json().udhaarBalance).toBe(rs(250));

    const ledger = (await ctx.app.inject({ method: 'GET', url: `/customers/${customerId}/ledger`, headers: cashier })).json();
    expect(ledger.map((e: { amount: number }) => e.amount)).toEqual([rs(400), -rs(150)]);

    const tooMuch = await ctx.app.inject({ method: 'POST', url: `/customers/${customerId}/payments`, headers: cashier, payload: { amount: rs(999), method: 'CASH' } });
    expect(tooMuch.statusCode).toBe(422);
  });

  it('409 for a duplicate customer phone, and a credit sale needs a customer (400)', async () => {
    const dup = await ctx.app.inject({ method: 'POST', url: '/customers', headers: cashier, payload: { name: 'Dup', phone: '0300-1111111' } });
    expect(dup.statusCode).toBe(409);
    const noCustomer = await sale(cashier, { clientId: 'u2', items: [{ productId: tapalId, quantity: 4 }], payments: [], creditAmount: rs(600) });
    expect(noCustomer.statusCode).toBe(400);
    expect(noCustomer.json().error).toBe('CUSTOMER_REQUIRED');
  });

  it('customers of another branch are invisible', async () => {
    const other = await ctx.as('otherBranchOwner');
    expect((await ctx.app.inject({ method: 'GET', url: `/customers/${customerId}`, headers: other })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: 'GET', url: '/customers', headers: other })).json()).toEqual([]);
  });
});

describe('loyalty settings over HTTP', () => {
  it('anyone signed in can read; only the owner can change; the change affects the next bill', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/settings/loyalty', headers: cashier })).json()).toMatchObject({ mode: 'PER_BILL', enabled: true });

    const config = { enabled: true, mode: 'MONTHLY', minBillAmount: rs(10_000), unitAmount: rs(100), pointsPerUnit: 1, redeemValuePerPoint: rs(1) };
    expect((await ctx.app.inject({ method: 'PUT', url: '/settings/loyalty', headers: manager, payload: config })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'PUT', url: '/settings/loyalty', headers: owner, payload: config })).statusCode).toBe(200);

    // Two Rs 6,000 bills: only a MONTHLY shop gives points on the second.
    const sixThousand = { customerId, items: [{ productId: daalId, quantity: 18.75 }], payments: [{ method: 'CASH', amount: rs(6000) }] };
    const a = (await sale(cashier, { ...sixThousand, clientId: 'l1' })).json();
    const b = (await sale(cashier, { ...sixThousand, clientId: 'l2' })).json();
    expect(a.loyaltyEarned).toBe(0);
    expect(b.loyaltyEarned).toBe(120);
  });

  it('400 for an invalid configuration', async () => {
    const res = await ctx.app.inject({ method: 'PUT', url: '/settings/loyalty', headers: owner, payload: { enabled: true, mode: 'WEEKLY', minBillAmount: 1, unitAmount: 1, pointsPerUnit: 1, redeemValuePerPoint: 1 } });
    expect(res.statusCode).toBe(400);
  });
});
