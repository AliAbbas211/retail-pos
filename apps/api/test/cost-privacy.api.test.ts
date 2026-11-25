import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from './helpers';

type Auth = { authorization: string };
let ctx: TestContext;
let owner: Auth;
let manager: Auth;
let cashier: Auth;
let productId: string;

const get = (url: string, headers: Auth) => ctx.app.inject({ method: 'GET', url, headers });
const SECRET = ['costPrice', 'profitPerUnit', 'marginPercent'];

beforeEach(async () => {
  ctx = await buildTestApp();
  [owner, manager, cashier] = await Promise.all([ctx.as('owner'), ctx.as('manager'), ctx.as('cashier')]);
  productId = (await ctx.app.inject({ method: 'POST', url: '/products', headers: owner, payload: { name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(100), salePrice: rs(90), openingStock: 10 } })).json().id;
});

describe('what the shop pays is not for cashiers', () => {
  it('the product list hides cost, profit and margin (and the below-cost warning) from a cashier but not from a manager', async () => {
    const forCashier = (await get('/products', cashier)).json()[0];
    for (const k of SECRET) expect(forCashier).not.toHaveProperty(k);
    expect(forCashier).toMatchObject({ name: 'Tapal Danedar 100gm', salePrice: rs(90), onHand: 10, warnings: [] });
    const forManager = (await get('/products', manager)).json()[0];
    expect(forManager).toMatchObject({ costPrice: rs(100), profitPerUnit: rs(-10) });
  });

  it('one product too', async () => {
    const forCashier = (await get(`/products/${productId}`, cashier)).json();
    for (const k of SECRET) expect(forCashier).not.toHaveProperty(k);
    expect((await get(`/products/${productId}`, owner)).json().costPrice).toBe(rs(100));
  });

  it('the sync pull hides it too: a lost phone must not tell what the shop pays', async () => {
    const forCashier = (await get('/sync/pull', cashier)).json().products[0];
    for (const k of SECRET) expect(forCashier).not.toHaveProperty(k);
    expect(forCashier).toMatchObject({ id: productId, salePrice: rs(90), onHand: 10 });
    expect((await get('/sync/pull', manager)).json().products[0].costPrice).toBe(rs(100));
  });

  it('selling still works for a cashier (the server uses its own cost)', async () => {
    const r = await ctx.app.inject({ method: 'POST', url: '/sync/push', headers: cashier, payload: { ops: [{ type: 'SALE', clientId: 'b1', payload: { items: [{ productId, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(90) }] } }] } });
    expect(r.json().results[0].status).toBe('CREATED');
  });
});
