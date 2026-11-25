import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from './helpers';

type Auth = { authorization: string };
let ctx: TestContext;
let manager: Auth;
let cashier: Auth;
let owner: Auth;
let tapalId: string;
let daalId: string;
let supplierId: string;
let n = 0;

const call = (method: 'GET' | 'POST', url: string, headers: Auth | null, payload?: object) =>
  ctx.app.inject({ method, url, ...(headers && { headers }), ...(payload && { payload }) });

beforeEach(async () => {
  n = 0;
  ctx = await buildTestApp();
  manager = await ctx.as('manager');
  cashier = await ctx.as('cashier');
  owner = await ctx.as('owner');
  const add = async (payload: object) => (await call('POST', '/products', manager, payload)).json().id as string;
  tapalId = await add({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
  daalId = await add({ name: 'Daal Masoor 1kg', unit: 'KG', costPrice: rs(290), salePrice: rs(320), openingStock: 100 });
  supplierId = (await call('POST', '/suppliers', manager, { name: 'Lucky Traders', phone: '0321-1234567' })).json().id;
});

const buy = (payload: object, headers: Auth | null = manager) => call('POST', '/purchases', headers, { clientId: `p${++n}`, supplierId, ...payload });
const product = async (id: string) => (await call('GET', `/products/${id}`, manager)).json();
const supplier = async () => (await call('GET', `/suppliers/${supplierId}`, manager)).json();

describe('suppliers', () => {
  it('POST /suppliers: 201 with nothing owed yet, 409 for the same name (any capitals)', async () => {
    const res = await call('POST', '/suppliers', owner, { name: '  Al-Madina Mills ', address: 'Karachi' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: 'Al-Madina Mills', address: 'Karachi', payable: 0 });
    const dup = await call('POST', '/suppliers', owner, { name: 'AL-MADINA mills' });
    expect([dup.statusCode, dup.json().error]).toEqual([409, 'NAME_TAKEN']);
  });

  it('400 for an empty name or a missing name', async () => {
    const blank = await call('POST', '/suppliers', manager, { name: '   ' });
    expect([blank.statusCode, blank.json().error, blank.json().details]).toEqual([400, 'VALIDATION_FAILED', ['NAME_REQUIRED']]);
    expect((await call('POST', '/suppliers', manager, {})).statusCode).toBe(400);
  });

  it('GET /suppliers lists by name and searches; GET /suppliers/:id shows one; 404 for unknown or another branch', async () => {
    await call('POST', '/suppliers', manager, { name: 'Ali Brothers', phone: '0300-5550000' });
    const all = (await call('GET', '/suppliers', manager)).json();
    expect(all.map((s: { name: string }) => s.name)).toEqual(['Ali Brothers', 'Lucky Traders']);
    expect((await call('GET', '/suppliers?search=5550', manager)).json().map((s: { name: string }) => s.name)).toEqual(['Ali Brothers']);
    expect((await call('GET', `/suppliers/${supplierId}`, manager)).json().name).toBe('Lucky Traders');
    expect((await call('GET', '/suppliers/nope', manager)).statusCode).toBe(404);
    expect((await call('GET', `/suppliers/${supplierId}`, await ctx.as('otherBranchOwner'))).statusCode).toBe(404);
  });

  it('only people who may manage purchases get in: 403 for a cashier, 401 without a token', async () => {
    for (const [method, url] of [['GET', '/suppliers'], ['GET', `/suppliers/${supplierId}`], ['GET', `/suppliers/${supplierId}/ledger`], ['GET', '/purchases']] as const) {
      expect((await call(method, url, cashier)).statusCode).toBe(403);
      expect((await call(method, url, null)).statusCode).toBe(401);
    }
    expect((await call('POST', '/suppliers', cashier, { name: 'X' })).statusCode).toBe(403);
    expect((await call('POST', `/suppliers/${supplierId}/payments`, cashier, { amount: 100, method: 'CASH' })).statusCode).toBe(403);
    expect((await buy({ items: [{ productId: tapalId, quantity: 1, unitCost: rs(140) }] }, cashier)).statusCode).toBe(403);
    expect((await buy({ items: [{ productId: tapalId, quantity: 1, unitCost: rs(140) }] }, null)).statusCode).toBe(401);
  });
});

describe('POST /purchases', () => {
  it('201: stock goes up, the cost price follows, and what is still owed is remembered', async () => {
    const res = await buy({ items: [{ productId: tapalId, quantity: 24, unitCost: rs(140) }], paid: rs(1000), supplierInvoiceNo: 'LT-4471', note: 'gaari subah aayi' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ purchaseNo: 'PUR-000001', supplierId, supplierInvoiceNo: 'LT-4471', note: 'gaari subah aayi', subtotal: rs(3360), discount: 0, total: rs(3360), paid: rs(1000), credit: rs(2360), paymentMethod: 'CASH' });
    expect(res.json().lines[0]).toMatchObject({ productId: tapalId, name: 'Tapal Danedar 100gm', quantity: 24, unitCost: rs(140), gross: rs(3360), net: rs(3360) });
    const p = await product(tapalId);
    expect([p.onHand, p.costPrice, p.salePrice]).toEqual([72, rs(140), rs(150)]);
    expect((await supplier()).payable).toBe(rs(2360));
  });

  it('a bill discount lowers the cost per unit, and a new selling price can be set in the same step', async () => {
    const res = await buy({ items: [{ productId: tapalId, quantity: 100, unitCost: rs(140), newSalePrice: rs(155) }, { productId: daalId, quantity: 10.5, unitCost: rs(300) }], discount: rs(1000) });
    expect(res.statusCode).toBe(201);
    const lines = res.json().lines;
    expect(lines.reduce((s: number, l: { discountShare: number }) => s + l.discountShare, 0)).toBe(rs(1000));
    const tapal = await product(tapalId);
    expect(tapal.salePrice).toBe(rs(155));
    expect(tapal.costPrice).toBe(Math.round(lines[0].net / 100));
    const history = (await call('GET', `/products/${tapalId}/price-history`, manager)).json();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ oldCostPrice: rs(138), newSalePrice: rs(155) });
    expect((await product(daalId)).onHand).toBe(110.5);
  });

  it('200 with the same record when the device retries, and stock is not added twice', async () => {
    const payload = { clientId: 'retry-1', supplierId, items: [{ productId: tapalId, quantity: 10, unitCost: rs(140) }], paid: rs(100) };
    const a = await call('POST', '/purchases', manager, payload);
    const b = await call('POST', '/purchases', manager, payload);
    expect([a.statusCode, b.statusCode]).toEqual([201, 200]);
    expect(b.json().id).toBe(a.json().id);
    expect((await product(tapalId)).onHand).toBe(58);
    expect((await supplier()).payable).toBe(rs(1300));
  });

  it('400 for a bad request and nothing changes', async () => {
    const bad: Array<[object, string[]]> = [
      [{ items: [] }, ['EMPTY_PURCHASE']],
      [{ items: [{ productId: tapalId, quantity: 2.5, unitCost: rs(140) }] }, ['QUANTITY_INVALID']],
      [{ items: [{ productId: tapalId, quantity: 1, unitCost: 10.5 }] }, ['COST_INVALID']],
      [{ items: [{ productId: tapalId, quantity: 1, unitCost: 100 }, { productId: tapalId, quantity: 1, unitCost: 100 }] }, ['PRODUCT_REPEATED']],
      [{ items: [{ productId: tapalId, quantity: 1, unitCost: 100 }], discount: 101 }, ['DISCOUNT_TOO_BIG']],
      [{ items: [{ productId: tapalId, quantity: 1, unitCost: 100 }], paid: 101 }, ['PAID_TOO_BIG']],
      [{ items: [{ productId: tapalId, quantity: 1, unitCost: 100 }], paid: 50, paymentMethod: 'GOLD' }, ['PAYMENT_METHOD_INVALID']],
    ];
    for (const [payload, details] of bad) {
      const res = await buy(payload);
      expect([res.statusCode, res.json().error, res.json().details]).toEqual([400, 'VALIDATION_FAILED', details]);
    }
    expect((await call('POST', '/purchases', manager, { supplierId })).statusCode).toBe(400);
    expect((await product(tapalId)).onHand).toBe(48);
    expect((await call('GET', '/purchases', manager)).json()).toEqual([]);
  });

  it('404 for an unknown supplier, an unknown item and a supplier of another branch', async () => {
    const item = { productId: tapalId, quantity: 1, unitCost: rs(140) };
    expect((await buy({ supplierId: 'nope', items: [item] })).json().error).toBe('SUPPLIER_NOT_FOUND');
    expect((await buy({ items: [{ ...item, productId: 'nope' }] })).json().error).toBe('PRODUCT_NOT_FOUND');
    const res = await buy({ items: [item] }, await ctx.as('otherBranchOwner'));
    expect([res.statusCode, res.json().error]).toEqual([404, 'SUPPLIER_NOT_FOUND']);
  });

  it('GET /purchases lists newest first (all or per supplier); GET /purchases/:id shows one', async () => {
    const other = (await call('POST', '/suppliers', manager, { name: 'Ali Brothers' })).json().id;
    const a = (await buy({ items: [{ productId: tapalId, quantity: 1, unitCost: rs(140) }] })).json();
    const b = (await buy({ supplierId: other, items: [{ productId: tapalId, quantity: 1, unitCost: rs(140) }] })).json();
    expect((await call('GET', '/purchases', manager)).json().map((p: { id: string }) => p.id)).toEqual([b.id, a.id]);
    expect((await call('GET', `/purchases?supplierId=${supplierId}`, manager)).json().map((p: { id: string }) => p.id)).toEqual([a.id]);
    expect((await call('GET', `/purchases/${a.id}`, manager)).json()).toMatchObject({ id: a.id, purchaseNo: 'PUR-000001' });
    expect((await call('GET', '/purchases/nope', manager)).statusCode).toBe(404);
    expect((await call('GET', `/purchases/${a.id}`, await ctx.as('otherBranchOwner'))).statusCode).toBe(404);
  });
});

describe('paying a supplier', () => {
  beforeEach(async () => {
    await buy({ items: [{ productId: tapalId, quantity: 10, unitCost: rs(140) }] });
  });
  const pay = (payload: object, headers: Auth | null = manager) => call('POST', `/suppliers/${supplierId}/payments`, headers, payload);

  it('reduces what we owe and shows in the statement with a running balance', async () => {
    const res = await pay({ amount: rs(500), method: 'EASYPAISA', note: 'pehli qist' });
    expect(res.statusCode).toBe(200);
    expect(res.json().payable).toBe(rs(900));
    const ledger = (await call('GET', `/suppliers/${supplierId}/ledger`, manager)).json();
    expect(ledger.map((e: { type: string; amount: number; balance: number }) => [e.type, e.amount, e.balance])).toEqual([['PURCHASE', rs(1400), rs(1400)], ['PAYMENT', -rs(500), rs(900)]]);
    expect(ledger[1]).toMatchObject({ method: 'EASYPAISA', note: 'pehli qist' });
  });

  it('422 when paying more than we owe, 400 for a bad amount or method, 404 for an unknown supplier', async () => {
    const over = await pay({ amount: rs(1401), method: 'CASH' });
    expect([over.statusCode, over.json().error]).toEqual([422, 'PAYMENT_EXCEEDS_BALANCE']);
    expect((await pay({ amount: 0, method: 'CASH' })).statusCode).toBe(400);
    expect((await pay({ amount: 10.5, method: 'CASH' })).statusCode).toBe(400);
    expect((await pay({ amount: 100, method: 'GOLD' })).statusCode).toBe(400);
    expect((await call('POST', '/suppliers/nope/payments', manager, { amount: 100, method: 'CASH' })).statusCode).toBe(404);
    expect((await supplier()).payable).toBe(rs(1400));
  });
});
