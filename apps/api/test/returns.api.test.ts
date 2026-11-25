import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOYALTY_CONFIG, rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from './helpers';

type Auth = { authorization: string };
let ctx: TestContext;
let manager: Auth;
let cashier: Auth;
let owner: Auth;
let tapalId: string;
let daalId: string;
let customerId: string;
let n = 0;

beforeEach(async () => {
  n = 0;
  ctx = await buildTestApp();
  manager = await ctx.as('manager');
  cashier = await ctx.as('cashier');
  owner = await ctx.as('owner');
  const add = async (payload: object) => (await ctx.app.inject({ method: 'POST', url: '/products', headers: manager, payload })).json().id as string;
  tapalId = await add({ name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 });
  daalId = await add({ name: 'Daal Masoor 1kg', unit: 'KG', costPrice: rs(290), salePrice: rs(320), openingStock: 100 });
  customerId = (await ctx.app.inject({ method: 'POST', url: '/customers', headers: cashier, payload: { name: 'Kamran Traders', phone: '0300-1111111' } })).json().id;
});

const sell = async (payload: object) => (await ctx.app.inject({ method: 'POST', url: '/sales', headers: cashier, payload: { clientId: `s${++n}`, ...payload } })).json();
const giveBack = (saleId: string, payload: object, headers: Auth | null = manager) =>
  ctx.app.inject({ method: 'POST', url: `/sales/${saleId}/returns`, ...(headers && { headers }), payload: { clientId: `r${++n}`, ...payload } });
const onHand = async (id: string) => (await ctx.app.inject({ method: 'GET', url: `/products/${id}`, headers: manager })).json().onHand;
const customer = async () => (await ctx.app.inject({ method: 'GET', url: `/customers/${customerId}`, headers: cashier })).json();
const cashSale = () => sell({ items: [{ productId: tapalId, quantity: 4 }], payments: [{ method: 'CASH', amount: rs(600) }] });

describe('POST /sales/:id/returns', () => {
  it('201: goods go back on the shelf and the manager gets the refund details', async () => {
    const bill = await cashSale();
    const res = await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 1 }], reason: 'phata hua' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ saleId: bill.id, returnNo: `${bill.receiptNo}-R1`, refundTotal: rs(150), cashRefund: rs(150), creditReversed: 0, refundMethod: 'CASH', reason: 'phata hua' });
    expect(res.json().lines[0]).toMatchObject({ lineNo: 1, productId: tapalId, quantity: 1, restocked: true });
    expect(await onHand(tapalId)).toBe(45);
  });

  it('200 with the same record when the device retries, and stock is not added twice', async () => {
    const bill = await cashSale();
    const payload = { clientId: 'retry-1', items: [{ lineNo: 1, quantity: 1 }] };
    const a = await giveBack(bill.id, payload);
    const b = await giveBack(bill.id, payload);
    expect([a.statusCode, b.statusCode]).toEqual([201, 200]);
    expect(b.json().id).toBe(a.json().id);
    expect(await onHand(tapalId)).toBe(45);
  });

  it('only people who may refund can do it: 403 for a cashier, 401 without a token, 404 for another branch', async () => {
    const bill = await cashSale();
    expect((await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 1 }] }, cashier)).statusCode).toBe(403);
    expect((await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 1 }] }, null)).statusCode).toBe(401);
    expect((await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 1 }] }, await ctx.as('otherBranchOwner'))).statusCode).toBe(404);
    expect((await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 1 }] }, owner)).statusCode).toBe(201);
    expect(await onHand(tapalId)).toBe(45);
  });

  it('422 when more than what is left is returned; nothing changes', async () => {
    const bill = await cashSale();
    await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 3 }] });
    const res = await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 2 }] });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ error: 'RETURN_EXCEEDS_SOLD', details: ['1'] });
    expect(await onHand(tapalId)).toBe(47);
  });

  it('404 for an unknown bill, 400 for bad input with reasons', async () => {
    const bill = await cashSale();
    expect((await giveBack('00000000-0000-4000-8000-000000000000', { items: [{ lineNo: 1, quantity: 1 }] })).statusCode).toBe(404);
    const empty = await giveBack(bill.id, { items: [] });
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toMatchObject({ error: 'VALIDATION_FAILED', details: ['EMPTY_RETURN'] });
    expect((await giveBack(bill.id, { items: [{ lineNo: 5, quantity: 1 }] })).json().details).toEqual(['LINE_INVALID']);
    expect((await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 0 }] })).json().details).toEqual(['QUANTITY_INVALID']);
    expect((await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 1 }], refundMethod: 'GOLD' })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'POST', url: `/sales/${bill.id}/returns`, headers: manager, payload: { items: [] } })).statusCode).toBe(400);
  });

  it('damaged goods: stock does not go up', async () => {
    const bill = await cashSale();
    const res = await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 2, restock: false }] });
    expect(res.json().lines[0].restocked).toBe(false);
    expect(await onHand(tapalId)).toBe(44);
  });

  it('udhaar bill: the customer owes less, the rest is paid back', async () => {
    const bill = await sell({ customerId, items: [{ productId: tapalId, quantity: 4 }], payments: [{ method: 'CASH', amount: rs(200) }], creditAmount: rs(400) });
    expect((await customer()).udhaarBalance).toBe(rs(400));
    const res = await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 4 }], refundMethod: 'EASYPAISA' });
    expect(res.json()).toMatchObject({ refundTotal: rs(600), creditReversed: rs(400), cashRefund: rs(200), refundMethod: 'EASYPAISA' });
    expect((await customer()).udhaarBalance).toBe(0);
    const ledger = (await ctx.app.inject({ method: 'GET', url: `/customers/${customerId}/ledger`, headers: cashier })).json();
    expect(ledger.map((e: { type: string; amount: number }) => [e.type, e.amount])).toEqual([['SALE', rs(400)], ['RETURN', -rs(400)]]);
  });

  it('loyalty: earned points are taken back and spent points come back', async () => {
    const big = () => ({ customerId, items: [{ productId: daalId, quantity: 31.25 }] });
    const first = await sell({ ...big(), payments: [{ method: 'CASH', amount: rs(10_000) }] });
    expect((await customer()).points).toBe(100);
    const res = await giveBack(first.id, { items: [{ lineNo: 1, quantity: 6.25 }] });
    expect(res.json()).toMatchObject({ refundTotal: rs(2_000), loyaltyAdjustment: -20, pointsRestored: 0 });
    expect((await customer()).points).toBe(80);

    const second = await sell({ ...big(), redeemPoints: 80, payments: [{ method: 'CASH', amount: rs(9_920) }] });
    expect((await customer()).points).toBe(0);
    const back = await giveBack(second.id, { items: [{ lineNo: 1, quantity: 31.25 }] });
    expect(back.json()).toMatchObject({ refundTotal: rs(9_920), pointsRestored: 80 });
    expect((await customer()).points).toBe(80);
  });

  it('MONTHLY loyalty: a return that drops the month under the limit takes the month’s points back', async () => {
    const put = await ctx.app.inject({ method: 'PUT', url: '/settings/loyalty', headers: owner, payload: { ...DEFAULT_LOYALTY_CONFIG, mode: 'MONTHLY' } });
    expect(put.statusCode).toBe(200);
    const six = { customerId, items: [{ productId: daalId, quantity: 18.75 }], payments: [{ method: 'CASH', amount: rs(6_000) }] };
    await sell(six);
    const second = await sell(six);
    expect((await customer()).points).toBe(120);
    const res = await giveBack(second.id, { items: [{ lineNo: 1, quantity: 18.75 }] });
    expect(res.json().loyaltyAdjustment).toBe(-120);
    expect((await customer()).points).toBe(0);
  });
});

describe('GET /sales/:id/returns', () => {
  it('lists the returns of a bill in order; cashiers get 403', async () => {
    const bill = await cashSale();
    await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 1 }] });
    await giveBack(bill.id, { items: [{ lineNo: 1, quantity: 1 }] });
    const res = await ctx.app.inject({ method: 'GET', url: `/sales/${bill.id}/returns`, headers: manager });
    expect(res.statusCode).toBe(200);
    expect(res.json().map((r: { returnNo: string }) => r.returnNo)).toEqual([`${bill.receiptNo}-R1`, `${bill.receiptNo}-R2`]);
    expect((await ctx.app.inject({ method: 'GET', url: `/sales/${bill.id}/returns`, headers: cashier })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: '/sales/00000000-0000-4000-8000-000000000000/returns', headers: manager })).statusCode).toBe(404);
  });
});
