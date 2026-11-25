import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from './helpers';

type Auth = { authorization: string };
let ctx: TestContext;
let manager: Auth;
let cashier: Auth;
let otherBranch: Auth;
let tapalId: string;
let supplierId: string;
let purchaseId: string;
let n = 0;

const call = (method: 'GET' | 'POST', url: string, headers: Auth | null, payload?: object) =>
  ctx.app.inject({ method, url, ...(headers && { headers }), ...(payload && { payload }) });

beforeEach(async () => {
  n = 0;
  ctx = await buildTestApp();
  manager = await ctx.as('manager');
  cashier = await ctx.as('cashier');
  otherBranch = await ctx.as('otherBranchOwner');
  tapalId = (await call('POST', '/products', manager, { name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 10 })).json().id;
  supplierId = (await call('POST', '/suppliers', manager, { name: 'Lucky Traders' })).json().id;
  const bought = await call('POST', '/purchases', manager, { clientId: 'buy-1', supplierId, items: [{ productId: tapalId, quantity: 24, unitCost: rs(140) }], paid: rs(1000) });
  purchaseId = bought.json().id;
});

const sendBack = (payload: object, headers: Auth | null = manager, id = purchaseId) =>
  call('POST', `/purchases/${id}/returns`, headers, { clientId: `r${++n}`, ...payload });
const stock = async () => (await call('GET', `/products/${tapalId}`, manager)).json().onHand as number;
const payable = async () => (await call('GET', `/suppliers/${supplierId}`, manager)).json().payable as number;

describe('POST /purchases/:id/returns', () => {
  it('201: takes the stock back, credits the supplier and numbers the return', async () => {
    const res = await sendBack({ items: [{ lineNo: 1, quantity: 4 }], reason: 'Expired' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ returnNo: 'PUR-000001-R1', purchaseId, creditTotal: rs(560), refundReceived: 0, reason: 'Expired' });
    expect(res.json().lines).toEqual([expect.objectContaining({ lineNo: 1, productId: tapalId, quantity: 4, credit: rs(560) })]);
    expect(await stock()).toBe(10 + 24 - 4);
    expect(await payable()).toBe(rs(3360 - 1000 - 560));
  });

  it('200 with the same return when a device sends it again, nothing taken twice', async () => {
    const body = { clientId: 'dup', items: [{ lineNo: 1, quantity: 4 }] };
    const first = await call('POST', `/purchases/${purchaseId}/returns`, manager, body);
    const again = await call('POST', `/purchases/${purchaseId}/returns`, manager, body);
    expect([first.statusCode, again.statusCode]).toEqual([201, 200]);
    expect(again.json().id).toBe(first.json().id);
    expect(await stock()).toBe(30);
  });

  it('cash received back lowers the credit that stays with the supplier', async () => {
    const res = await sendBack({ items: [{ lineNo: 1, quantity: 4 }], refundReceived: rs(200), refundMethod: 'BANK_TRANSFER' });
    expect(res.json()).toMatchObject({ creditTotal: rs(560), refundReceived: rs(200), refundMethod: 'BANK_TRANSFER' });
    expect(await payable()).toBe(rs(3360 - 1000 - 560 + 200));
    const ledger = (await call('GET', `/suppliers/${supplierId}/ledger`, manager)).json();
    expect(ledger.slice(-2).map((e: { type: string; amount: number }) => [e.type, e.amount])).toEqual([['RETURN', -rs(560)], ['REFUND', rs(200)]]);
  });

  it('400 for a bad request: nothing to return, bad quantity, repeated line, cash back above the credit', async () => {
    const empty = await sendBack({ items: [] });
    expect([empty.statusCode, empty.json().error, empty.json().details]).toEqual([400, 'VALIDATION_FAILED', ['EMPTY_RETURN']]);
    expect((await sendBack({ items: [{ lineNo: 1, quantity: 0 }] })).json().details).toEqual(['QUANTITY_INVALID']);
    expect((await sendBack({ items: [{ lineNo: 1, quantity: 1 }, { lineNo: 1, quantity: 1 }] })).json().details).toEqual(['LINE_REPEATED']);
    expect((await sendBack({ items: [{ lineNo: 2, quantity: 1 }] })).json().details).toEqual(['LINE_INVALID']);
    expect((await sendBack({ items: [{ lineNo: 1, quantity: 1.5 }] })).json().details).toEqual(['QUANTITY_INVALID']);
    expect((await sendBack({ items: [{ lineNo: 1, quantity: 1 }], refundReceived: rs(141) })).json().details).toEqual(['REFUND_TOO_BIG']);
    expect((await sendBack({ items: [{ lineNo: 1, quantity: 1 }], refundMethod: 'GOLD' })).statusCode).toBe(400);
    expect((await call('POST', `/purchases/${purchaseId}/returns`, manager, { items: [{ lineNo: 1, quantity: 1 }] })).statusCode).toBe(400);
    expect(await stock()).toBe(34);
  });

  it('422 for more than was bought and for goods that are no longer on the shelf', async () => {
    const tooMany = await sendBack({ items: [{ lineNo: 1, quantity: 25 }] });
    expect([tooMany.statusCode, tooMany.json().error, tooMany.json().details]).toEqual([422, 'RETURN_EXCEEDS_BOUGHT', ['1']]);
    // Take almost everything off the shelf with a wastage entry, so the goods cannot go back.
    await call('POST', `/products/${tapalId}/stock-out`, manager, { quantity: 33, reason: 'DAMAGE' });
    const gone = await sendBack({ items: [{ lineNo: 1, quantity: 4 }] });
    expect([gone.statusCode, gone.json().error, gone.json().details]).toEqual([422, 'INSUFFICIENT_STOCK', ['Tapal Danedar 100gm']]);
    expect(await stock()).toBe(1);
  });

  it('404 for an unknown purchase or one from another branch', async () => {
    expect((await sendBack({ items: [{ lineNo: 1, quantity: 1 }] }, manager, 'nope')).statusCode).toBe(404);
    expect((await sendBack({ items: [{ lineNo: 1, quantity: 1 }] }, otherBranch)).statusCode).toBe(404);
  });

  it('401 without a login and 403 for a cashier (cost is not for cashiers)', async () => {
    expect((await sendBack({ items: [{ lineNo: 1, quantity: 1 }] }, null)).statusCode).toBe(401);
    expect((await sendBack({ items: [{ lineNo: 1, quantity: 1 }] }, cashier)).statusCode).toBe(403);
    expect((await call('GET', `/purchases/${purchaseId}/returns`, cashier)).statusCode).toBe(403);
  });
});

describe('GET /purchases/:id/returns', () => {
  it('lists the returns oldest first and is empty before any', async () => {
    expect((await call('GET', `/purchases/${purchaseId}/returns`, manager)).json()).toEqual([]);
    await sendBack({ items: [{ lineNo: 1, quantity: 1 }] });
    await sendBack({ items: [{ lineNo: 1, quantity: 2 }] });
    const list = (await call('GET', `/purchases/${purchaseId}/returns`, manager)).json();
    expect(list.map((r: { returnNo: string; creditTotal: number }) => [r.returnNo, r.creditTotal])).toEqual([['PUR-000001-R1', rs(140)], ['PUR-000001-R2', rs(280)]]);
  });

  it('404 for an unknown purchase', async () => {
    expect((await call('GET', '/purchases/nope/returns', manager)).statusCode).toBe(404);
  });
});
