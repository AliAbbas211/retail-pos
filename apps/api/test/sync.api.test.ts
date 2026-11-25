import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from './helpers';

type Auth = { authorization: string };
let ctx: TestContext;
let owner: Auth;
let manager: Auth;
let cashier: Auth;
let otherBranch: Auth;
let productId: string;
let customerId: string;

const call = (method: 'GET' | 'POST', url: string, headers: Auth | null, payload?: object) =>
  ctx.app.inject({ method, url, ...(headers && { headers }), ...(payload && { payload }) });
const push = (ops: unknown, headers: Auth | null = cashier) => call('POST', '/sync/push', headers, { ops } as object);
const pull = (since?: string, headers: Auth | null = cashier) => call('GET', `/sync/pull${since === undefined ? '' : `?since=${encodeURIComponent(since)}`}`, headers);
const bill = (clientId: string, quantity = 1, extra: object = {}) => ({
  type: 'SALE',
  clientId,
  payload: { items: [{ productId, quantity }], payments: [{ method: 'CASH', amount: rs(150) * quantity }], ...extra },
});

beforeEach(async () => {
  ctx = await buildTestApp();
  [owner, manager, cashier, otherBranch] = await Promise.all([ctx.as('owner'), ctx.as('manager'), ctx.as('cashier'), ctx.as('otherBranchOwner')]);
  productId = (await call('POST', '/products', owner, { name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 })).json().id;
  customerId = (await call('POST', '/customers', manager, { name: 'Kamran Traders', phone: '0300-1111111' })).json().id;
});

describe('POST /sync/push', () => {
  it('401 without a login', async () => {
    expect((await push([bill('b1')], null)).statusCode).toBe(401);
    expect((await pull(undefined, null)).statusCode).toBe(401);
  });

  it('400 when there is no list of operations, or it is empty or too long', async () => {
    expect((await call('POST', '/sync/push', cashier, {})).statusCode).toBe(400);
    const empty = await push([]);
    expect([empty.statusCode, empty.json()]).toEqual([400, { error: 'VALIDATION_FAILED', details: ['BATCH_EMPTY'] }]);
    const big = await push(new Array(101).fill(bill('x')));
    expect([big.statusCode, big.json().details]).toEqual([400, ['BATCH_TOO_LARGE']]);
  });

  it('200 with one result per operation; sending it again changes nothing', async () => {
    const ops = [bill('b1', 2), { type: 'CASH_ENTRY', clientId: 'k1', payload: { kind: 'EXPENSE', amount: rs(50), category: 'Chai' } }];
    const first = await push(ops, manager);
    expect(first.statusCode).toBe(200);
    expect(first.json().results).toMatchObject([
      { clientId: 'b1', type: 'SALE', status: 'CREATED', id: expect.any(String), receiptNo: expect.any(String) },
      { clientId: 'k1', type: 'CASH_ENTRY', status: 'CREATED', id: expect.any(String) },
    ]);
    expect(typeof first.json().serverTime).toBe('string');

    const again = await push(ops, manager);
    expect(again.json().results.map((r: { status: string }) => r.status)).toEqual(['DUPLICATE', 'DUPLICATE']);
    expect(again.json().results[0].id).toBe(first.json().results[0].id);
    expect((await call('GET', `/products/${productId}`, owner)).json().onHand).toBe(46);
  });

  it('a return refers to its bill by the bill\'s clientId', async () => {
    const ret = { type: 'SALE_RETURN', clientId: 'r1', payload: { saleClientId: 'b1', items: [{ lineNo: 1, quantity: 1 }] } };
    expect((await push([ret], manager)).json().results[0]).toMatchObject({ status: 'REJECTED', error: { code: 'SALE_NOT_SYNCED' } });
    await push([bill('b1', 2)], manager);
    const ok = await push([ret], manager);
    expect(ok.json().results[0]).toMatchObject({ status: 'CREATED', saleId: expect.any(String) });
    expect((await call('GET', `/products/${productId}`, owner)).json().onHand).toBe(47);
  });

  it('a cashier is refused the operations a cashier may not do, the rest still goes through', async () => {
    const r = await push([bill('b1'), { type: 'CASH_ENTRY', clientId: 'k1', payload: { kind: 'EXPENSE', amount: 100, category: 'Chai' } }]);
    expect(r.statusCode).toBe(200);
    expect(r.json().results.map((x: { status: string; error?: { code: string } }) => [x.status, x.error?.code])).toEqual([['CREATED', undefined], ['REJECTED', 'FORBIDDEN']]);
  });

  it('takes an udhaar payment once, even when it is sent twice', async () => {
    await push([bill('b1', 1, { customerId, payments: [], creditAmount: rs(150) })], manager);
    const pay = { type: 'CUSTOMER_PAYMENT', clientId: 'p1', payload: { customerId, amount: rs(100), method: 'CASH' } };
    const a = await push([pay]);
    const b = await push([pay]);
    expect([a.json().results[0].status, b.json().results[0].status]).toEqual(['CREATED', 'DUPLICATE']);
    expect(b.json().results[0].udhaarBalance).toBe(rs(50));
    expect((await call('GET', `/customers/${customerId}`, manager)).json().udhaarBalance).toBe(rs(50));
  });

  it('refuses a badly shaped operation by itself, with the reason', async () => {
    const r = await push([{ type: 'NOPE', clientId: 'x', payload: {} }, { type: 'SALE', clientId: 'b9', payload: { items: 'many', payments: [] } }, bill('b1')]);
    expect(r.json().results.map((x: { status: string }) => x.status)).toEqual(['REJECTED', 'REJECTED', 'CREATED']);
    expect(r.json().results[0].error).toEqual({ code: 'VALIDATION_FAILED', details: ['OP_TYPE_INVALID'] });
  });

  it('the bill is saved in the shop of whoever sent it', async () => {
    await push([bill('b1')]);
    const other = await pull(undefined, otherBranch);
    expect(other.json()).toMatchObject({ products: [], customers: [] });
  });
});

describe('GET /sync/pull', () => {
  it('first time: everything, with stock, customers and the loyalty rules', async () => {
    const r = await pull();
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.full).toBe(true);
    expect(body.products).toMatchObject([{ id: productId, onHand: 48, salePrice: rs(150) }]);
    expect(body.customers).toMatchObject([{ id: customerId, udhaarBalance: 0 }]);
    expect(body.loyalty).toMatchObject({ enabled: expect.any(Boolean) });
    expect(typeof body.cursor).toBe('string');
  });

  it('with a cursor: what changed since, including a late-synced bill', async () => {
    const first = (await pull()).json();
    await push([bill('old', 3, { soldAt: '2026-10-01T08:00:00Z' })], manager);
    const next = (await pull(first.cursor)).json();
    expect(next.products).toMatchObject([{ id: productId, onHand: 45 }]);
    // pulling again with the new cursor never loses it (it may come once more while fresh, never fewer)
    const again = (await pull(next.cursor)).json();
    expect(again.products.every((p: { id: string; onHand: number }) => p.id === productId && p.onHand === 45)).toBe(true);
  });

  it('400 CURSOR_INVALID for a cursor that is not a number or is ahead of the server', async () => {
    for (const bad of ['abc', '-1', '1.5', '999999999']) {
      const r = await pull(bad);
      expect([r.statusCode, r.json().error], bad).toEqual([400, 'CURSOR_INVALID']);
    }
  });
});

describe('POST /customers/:id/payments with a clientId', () => {
  it('takes the money once when the same clientId comes again', async () => {
    await push([bill('b1', 1, { customerId, payments: [], creditAmount: rs(150) })], manager);
    const pay = { clientId: 'p-http-1', amount: rs(100), method: 'CASH' };
    const a = await call('POST', `/customers/${customerId}/payments`, manager, pay);
    const b = await call('POST', `/customers/${customerId}/payments`, manager, pay);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(b.json().udhaarBalance).toBe(rs(50));
  });
});
