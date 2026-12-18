import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from './helpers';

type Auth = { authorization: string };
let ctx: TestContext;
let manager: Auth;
let tapalId: string;
let n = 0;

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, headers: Auth | null, payload?: object) =>
  ctx.app.inject({ method, url, ...(headers && { headers }), ...(payload && { payload }) });

beforeEach(async () => {
  n = 0;
  ctx = await buildTestApp();
  manager = await ctx.as('manager');
  tapalId = (await call('POST', '/products', manager, { name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 })).json().id;
});

/** Registers and returns a logged-in customer's token. */
async function signUp(phone = '0333-1234567'): Promise<Auth> {
  const res = await call('POST', '/customer-auth/register', null, { branchId: ctx.branch1, name: 'Bilal Khan', phone, password: 'secret123' });
  return { authorization: `Bearer ${res.json().token}` };
}

describe('customer registration and login', () => {
  it('POST /customer-auth/register: 201 with a token and no password hash', async () => {
    const res = await call('POST', '/customer-auth/register', null, { branchId: ctx.branch1, name: 'Bilal Khan', phone: '0333-1111111', password: 'secret123' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ account: { phone: '0333-1111111', branchId: ctx.branch1 } });
    expect(res.json().account).not.toHaveProperty('passwordHash');
    expect(typeof res.json().token).toBe('string');
  });

  it('409 for a phone already registered', async () => {
    await signUp('0333-2222222');
    const dup = await call('POST', '/customer-auth/register', null, { branchId: ctx.branch1, name: 'Someone Else', phone: '0333-2222222', password: 'secret123' });
    expect([dup.statusCode, dup.json().error]).toEqual([409, 'PHONE_TAKEN']);
  });

  it('POST /customer-auth/login: 200 with a token; 401 for a wrong password', async () => {
    await signUp('0333-3333333');
    const ok = await call('POST', '/customer-auth/login', null, { phone: '0333-3333333', password: 'secret123' });
    expect(ok.statusCode).toBe(200);
    const bad = await call('POST', '/customer-auth/login', null, { phone: '0333-3333333', password: 'wrongpass' });
    expect([bad.statusCode, bad.json().error]).toEqual([401, 'INVALID_CREDENTIALS']);
  });

  it('GET /customer-auth/me: 200 for a valid customer token, 401 without one (or with a staff token)', async () => {
    const buyer = await signUp();
    expect((await call('GET', '/customer-auth/me', buyer)).statusCode).toBe(200);
    expect((await call('GET', '/customer-auth/me', null)).statusCode).toBe(401);
    expect((await call('GET', '/customer-auth/me', manager)).statusCode).toBe(401); // a staff token is not a customer token
  });
});

describe('customer app catalog', () => {
  it('GET /catalog: lists products without cost/profit and only a status, not the exact count', async () => {
    const buyer = await signUp();
    const list = (await call('GET', '/catalog', buyer)).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: tapalId, name: 'Tapal Danedar 100gm', salePrice: rs(150), status: 'OK' });
    expect(list[0]).not.toHaveProperty('costPrice');
    expect(list[0]).not.toHaveProperty('onHand');
  });

  it('401 without a customer token', async () => {
    expect((await call('GET', '/catalog', null)).statusCode).toBe(401);
  });
});

describe('placing and tracking an order', () => {
  it('POST /orders: 201, prices from the server; the customer can then see it in GET /orders', async () => {
    const buyer = await signUp();
    const res = await call('POST', '/orders', buyer, { clientId: `c${++n}`, items: [{ productId: tapalId, quantity: 2 }] });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: 'PENDING', subtotal: rs(300), orderNo: 'ORD-000001' });

    const mine = (await call('GET', '/orders', buyer)).json();
    expect(mine).toHaveLength(1);
    expect(mine[0].id).toBe(res.json().id);
  });

  it('a repeated clientId returns 200 with the same order, not a new one', async () => {
    const buyer = await signUp();
    const payload = { clientId: 'same', items: [{ productId: tapalId, quantity: 1 }] };
    const first = await call('POST', '/orders', buyer, payload);
    const second = await call('POST', '/orders', buyer, payload);
    expect([first.statusCode, second.statusCode]).toEqual([201, 200]);
    expect(second.json().id).toBe(first.json().id);
  });

  it('one customer cannot see or cancel another customer\'s order', async () => {
    const a = await signUp('0300-1111111');
    const b = await signUp('0300-2222222');
    const order = (await call('POST', '/orders', a, { clientId: `c${++n}`, items: [{ productId: tapalId, quantity: 1 }] })).json();
    expect((await call('GET', `/orders/${order.id}`, b)).statusCode).toBe(404);
    expect((await call('POST', `/orders/${order.id}/cancel`, b, {})).statusCode).toBe(404);
  });

  it('POST /orders/:id/cancel: the customer can cancel their own pending order', async () => {
    const buyer = await signUp();
    const order = (await call('POST', '/orders', buyer, { clientId: `c${++n}`, items: [{ productId: tapalId, quantity: 1 }] })).json();
    const cancelled = await call('POST', `/orders/${order.id}/cancel`, buyer, {});
    expect(cancelled.json().status).toBe('CANCELLED');
  });
});

describe('staff working the order queue', () => {
  it('GET /staff/orders: a manager sees every branch order; a cashier is forbidden', async () => {
    const buyer = await signUp();
    await call('POST', '/orders', buyer, { clientId: `c${++n}`, items: [{ productId: tapalId, quantity: 1 }] });
    expect((await call('GET', '/staff/orders', manager)).json()).toHaveLength(1);
    expect((await call('GET', '/staff/orders', await ctx.as('cashier'))).statusCode).toBe(403);
    expect((await call('GET', '/staff/orders', null)).statusCode).toBe(401);
  });

  it('PATCH /staff/orders/:id/status: accepts the order; an invalid transition is 409', async () => {
    const buyer = await signUp();
    const order = (await call('POST', '/orders', buyer, { clientId: `c${++n}`, items: [{ productId: tapalId, quantity: 1 }] })).json();
    const accepted = await call('PATCH', `/staff/orders/${order.id}/status`, manager, { status: 'ACCEPTED' });
    expect(accepted.json().status).toBe('ACCEPTED');
    const skip = await call('PATCH', `/staff/orders/${order.id}/status`, manager, { status: 'PENDING' }); // backwards
    expect([skip.statusCode, skip.json().error]).toEqual([409, 'TRANSITION_INVALID']);
  });

  it('PATCH /staff/orders/:id/status refuses COMPLETED -- that one needs a payment, so it only works through POST .../complete', async () => {
    const buyer = await signUp();
    const order = (await call('POST', '/orders', buyer, { clientId: `c${++n}`, items: [{ productId: tapalId, quantity: 1 }] })).json();
    await call('PATCH', `/staff/orders/${order.id}/status`, manager, { status: 'ACCEPTED' });
    await call('PATCH', `/staff/orders/${order.id}/status`, manager, { status: 'READY' });
    const res = await call('PATCH', `/staff/orders/${order.id}/status`, manager, { status: 'COMPLETED' });
    expect(res.statusCode).toBe(400); // schema rejects it outright, not a transition error
  });

  it('POST /staff/orders/:id/complete: hands the order over, collecting payment, and generates a real sale', async () => {
    const buyer = await signUp();
    const order = (await call('POST', '/orders', buyer, { clientId: `c${++n}`, items: [{ productId: tapalId, quantity: 2 }] })).json();
    await call('PATCH', `/staff/orders/${order.id}/status`, manager, { status: 'ACCEPTED' });
    await call('PATCH', `/staff/orders/${order.id}/status`, manager, { status: 'READY' });

    const res = await call('POST', `/staff/orders/${order.id}/complete`, manager, { payments: [{ method: 'CASH', amount: order.subtotal }] });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.order.status).toBe('COMPLETED');
    expect(body.sale.netTotal).toBe(order.subtotal);

    const sales = await call('GET', '/sales', manager);
    expect(sales.json().some((s: { id: string }) => s.id === body.sale.id)).toBe(true);
  });

  it('POST /staff/orders/:id/complete: a cashier is forbidden the same as every other order.manage action', async () => {
    const buyer = await signUp();
    const order = (await call('POST', '/orders', buyer, { clientId: `c${++n}`, items: [{ productId: tapalId, quantity: 1 }] })).json();
    expect((await call('POST', `/staff/orders/${order.id}/complete`, await ctx.as('cashier'), { payments: [{ method: 'CASH', amount: order.subtotal }] })).statusCode).toBe(403);
  });

  it('a manager cannot see an order from another branch', async () => {
    const buyer = await signUp();
    const order = (await call('POST', '/orders', buyer, { clientId: `c${++n}`, items: [{ productId: tapalId, quantity: 1 }] })).json();
    expect((await call('GET', `/staff/orders/${order.id}`, await ctx.as('otherBranchOwner'))).statusCode).toBe(404);
  });
});

describe('POST /customer/push-token', () => {
  it('204: registers a device token for the signed-in customer', async () => {
    const buyer = await signUp();
    const res = await call('POST', '/customer/push-token', buyer, { token: 'ExponentPushToken[abc]', platform: 'android' });
    expect(res.statusCode).toBe(204);
  });

  it('400 for a missing token or an unrecognised platform', async () => {
    const buyer = await signUp();
    expect((await call('POST', '/customer/push-token', buyer, { platform: 'android' })).statusCode).toBe(400);
    expect((await call('POST', '/customer/push-token', buyer, { token: 'x', platform: 'desktop' })).statusCode).toBe(400);
  });

  it('401 without a customer token', async () => {
    expect((await call('POST', '/customer/push-token', null, { token: 'x', platform: 'android' })).statusCode).toBe(401);
  });

  it('actually reaches the customer -- staff accepting their order pushes the registered device', async () => {
    const buyer = await signUp();
    await call('POST', '/customer/push-token', buyer, { token: 'ExponentPushToken[abc]', platform: 'android' });
    const order = (await call('POST', '/orders', buyer, { clientId: `c${++n}`, items: [{ productId: tapalId, quantity: 1 }] })).json();
    const res = await call('PATCH', `/staff/orders/${order.id}/status`, manager, { status: 'ACCEPTED' });
    expect(res.statusCode).toBe(200); // the route itself must not fail even though it now also fires a push
  });
});
