import { beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from './helpers';

let ctx: TestContext;
let headers: { authorization: string };

const tapal = {
  name: 'Tapal Danedar 100gm',
  barcode: '8961001234567',
  unit: 'PACK',
  costPrice: rs(138),
  salePrice: rs(150),
  openingStock: 48,
  reorderLevel: 10,
};

let app: FastifyInstance;

beforeEach(async () => {
  ctx = await buildTestApp();
  app = ctx.app;
  headers = await ctx.as('manager');
});

describe('POST /products', () => {
  it('creates a product and returns 201 with stock info', async () => {
    const res = await app.inject({ method: 'POST', url: '/products', headers, payload: tapal });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: 'Tapal Danedar 100gm', onHand: 48, status: 'OK', marginPercent: 8 });
  });

  it('returns 400 with error codes for bad input', async () => {
    const res = await app.inject({ method: 'POST', url: '/products', headers, payload: { ...tapal, name: '', costPrice: -1 } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('VALIDATION_FAILED');
    expect(res.json().details).toEqual(expect.arrayContaining(['NAME_REQUIRED', 'COST_INVALID']));
  });

  it('returns 400 when the body is missing required fields', async () => {
    const res = await app.inject({ method: 'POST', url: '/products', headers, payload: { name: 'Only a name' } });
    expect(res.statusCode).toBe(400);
  });

  it('returns 409 for a duplicate barcode', async () => {
    await app.inject({ method: 'POST', url: '/products', headers, payload: tapal });
    const res = await app.inject({ method: 'POST', url: '/products', headers, payload: tapal });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('BARCODE_TAKEN');
  });

  it('returns 401 without a token', async () => {
    const res = await app.inject({ method: 'POST', url: '/products', payload: tapal });
    expect(res.statusCode).toBe(401);
  });

  it('cashier cannot add items (403) but owner can', async () => {
    const cashier = await app.inject({ method: 'POST', url: '/products', headers: await ctx.as('cashier'), payload: tapal });
    expect(cashier.statusCode).toBe(403);
    const owner = await app.inject({ method: 'POST', url: '/products', headers: await ctx.as('owner'), payload: tapal });
    expect(owner.statusCode).toBe(201);
  });
});

describe('GET /products', () => {
  beforeEach(async () => {
    await app.inject({ method: 'POST', url: '/products', headers, payload: tapal });
    await app.inject({ method: 'POST', url: '/products', headers, payload: { ...tapal, name: 'Daal Masoor 1kg', barcode: '8961009999991', unit: 'KG', openingStock: 6 } });
  });

  it('lists products sorted by name', async () => {
    const res = await app.inject({ method: 'GET', url: '/products', headers });
    expect(res.statusCode).toBe(200);
    expect(res.json().map((p: { name: string }) => p.name)).toEqual(['Daal Masoor 1kg', 'Tapal Danedar 100gm']);
  });

  it('supports search and status filters', async () => {
    const search = await app.inject({ method: 'GET', url: '/products?search=tapal', headers });
    expect(search.json()).toHaveLength(1);
    const low = await app.inject({ method: 'GET', url: '/products?status=LOW', headers });
    expect(low.json().map((p: { name: string }) => p.name)).toEqual(['Daal Masoor 1kg']);
  });

  it('rejects an unknown status filter', async () => {
    const res = await app.inject({ method: 'GET', url: '/products?status=BROKEN', headers });
    expect(res.statusCode).toBe(400);
  });
});

describe('stock endpoints', () => {
  it('stock-in then stock-out updates on-hand and history', async () => {
    const created = (await app.inject({ method: 'POST', url: '/products', headers, payload: tapal })).json();

    const inRes = await app.inject({ method: 'POST', url: `/products/${created.id}/stock-in`, headers, payload: { quantity: 20 } });
    expect(inRes.statusCode).toBe(200);
    expect(inRes.json().onHand).toBe(68);

    const outRes = await app.inject({ method: 'POST', url: `/products/${created.id}/stock-out`, headers, payload: { quantity: 8, reason: 'DAMAGE' } });
    expect(outRes.json().onHand).toBe(60);

    const history = await app.inject({ method: 'GET', url: `/products/${created.id}/stock-history`, headers });
    expect(history.json().map((m: { quantity: number }) => m.quantity)).toEqual([48, 20, -8]);
  });

  it('cashier can view items but cannot change stock', async () => {
    const created = (await app.inject({ method: 'POST', url: '/products', headers, payload: tapal })).json();
    const cashier = await ctx.as('cashier');
    expect((await app.inject({ method: 'GET', url: '/products', headers: cashier })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/products/${created.id}/stock-in`, headers: cashier, payload: { quantity: 1 } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/products/${created.id}/stock-out`, headers: cashier, payload: { quantity: 1, reason: 'DAMAGE' } })).statusCode).toBe(403);
  });

  it('returns 400 for a bad quantity and 404 for an unknown product', async () => {
    const created = (await app.inject({ method: 'POST', url: '/products', headers, payload: tapal })).json();
    const bad = await app.inject({ method: 'POST', url: `/products/${created.id}/stock-in`, headers, payload: { quantity: 0 } });
    expect(bad.statusCode).toBe(400);
    const missing = await app.inject({ method: 'POST', url: '/products/nope/stock-in', headers, payload: { quantity: 1 } });
    expect(missing.statusCode).toBe(404);
  });

  it('a different branch gets 404 for this product', async () => {
    const created = (await app.inject({ method: 'POST', url: '/products', headers, payload: tapal })).json();
    const res = await app.inject({ method: 'GET', url: `/products/${created.id}`, headers: await ctx.as('otherBranchOwner') });
    expect(res.statusCode).toBe(404);
  });
});
