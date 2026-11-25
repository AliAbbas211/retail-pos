import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from './helpers';

type Auth = { authorization: string };
let ctx: TestContext;
let manager: Auth;
let owner: Auth;
let cashier: Auth;
let otherBranch: Auth;
let n = 0;

const call = (method: 'GET' | 'POST', url: string, headers: Auth | null, payload?: object) =>
  ctx.app.inject({ method, url, ...(headers && { headers }), ...(payload && { payload }) });
const today = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);

beforeEach(async () => {
  n = 0;
  ctx = await buildTestApp();
  manager = await ctx.as('manager');
  owner = await ctx.as('owner');
  cashier = await ctx.as('cashier');
  otherBranch = await ctx.as('otherBranchOwner');
});

const addEntry = (payload: object, headers: Auth | null = manager) => call('POST', '/cashbook/entries', headers, { clientId: `e${++n}-${Math.random()}`, ...payload });

describe('POST /cashbook/entries', () => {
  it('201: records an expense', async () => {
    const res = await addEntry({ kind: 'EXPENSE', amount: rs(250), category: 'Tea', note: 'mehmaan' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ kind: 'EXPENSE', amount: rs(250), category: 'Tea', note: 'mehmaan', method: 'CASH' });
  });

  it('200 with the same entry when the request is repeated', async () => {
    const payload = { clientId: 'same', kind: 'CASH_IN', amount: rs(1000) };
    const first = await call('POST', '/cashbook/entries', manager, payload);
    const again = await call('POST', '/cashbook/entries', manager, payload);
    expect([first.statusCode, again.statusCode]).toEqual([201, 200]);
    expect(again.json().id).toBe(first.json().id);
  });

  it('400 with the reasons for bad input', async () => {
    const res = await addEntry({ kind: 'EXPENSE', amount: 0 });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'VALIDATION_FAILED' });
    expect(res.json().details).toEqual(expect.arrayContaining(['AMOUNT_INVALID', 'CATEGORY_REQUIRED']));
    expect((await addEntry({ kind: 'GIFT', amount: 5 })).statusCode).toBe(400);
  });

  it('401 without a token, 403 for a cashier, owner is allowed', async () => {
    expect((await addEntry({ kind: 'CASH_IN', amount: 100 }, null)).statusCode).toBe(401);
    expect((await addEntry({ kind: 'CASH_IN', amount: 100 }, cashier)).statusCode).toBe(403);
    expect((await addEntry({ kind: 'CASH_IN', amount: 100 }, owner)).statusCode).toBe(201);
  });
});

describe('GET /cashbook/summary and /cashbook/entries', () => {
  it('shows today\'s money: expected cash after an expense and the owner\'s cash in', async () => {
    await addEntry({ kind: 'CASH_IN', amount: rs(5000) });
    await addEntry({ kind: 'EXPENSE', amount: rs(500), category: 'Electricity' });
    const res = await call('GET', '/cashbook/summary', manager);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ date: today(), openingCash: 0, expectedCash: rs(4500), totals: { expenses: rs(500), ownerIn: rs(5000) } });
    const list = await call('GET', `/cashbook/entries?date=${today()}`, manager);
    expect(list.json().map((e: { kind: string }) => e.kind)).toEqual(['CASH_IN', 'EXPENSE']);
  });

  it('400 for a date that is not a date', async () => {
    const res = await call('GET', '/cashbook/summary?date=2026-02-30', manager);
    expect(res.statusCode).toBe(400);
    expect(res.json().details).toEqual(['DATE_INVALID']);
  });

  it('does not show another branch\'s money; cashier is refused', async () => {
    await addEntry({ kind: 'CASH_IN', amount: rs(100) });
    expect((await call('GET', '/cashbook/summary', otherBranch)).json().expectedCash).toBe(0);
    expect((await call('GET', '/cashbook/summary', cashier)).statusCode).toBe(403);
    expect((await call('GET', '/cashbook/entries', cashier)).statusCode).toBe(403);
  });
});

describe('POST /cashbook/closings', () => {
  const close = (payload: object, headers: Auth | null = manager) => call('POST', '/cashbook/closings', headers, { clientId: `c${++n}-${Math.random()}`, ...payload });

  it('201: closes the day and shows short / over', async () => {
    await addEntry({ kind: 'CASH_IN', amount: rs(1000) });
    const res = await close({ countedCash: rs(990), note: 'das rupay kam' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ businessDate: today(), openingCash: 0, expectedCash: rs(1000), countedCash: rs(990), variance: -rs(10), status: 'SHORT', note: 'das rupay kam' });
    expect((await call('GET', '/cashbook/summary', manager)).json().closing).toMatchObject({ status: 'SHORT' });
  });

  it('200 when the same closing is sent again; 409 DAY_ALREADY_CLOSED for another one', async () => {
    const payload = { clientId: 'cl-1', countedCash: 0 };
    const first = await call('POST', '/cashbook/closings', manager, payload);
    const again = await call('POST', '/cashbook/closings', manager, payload);
    expect([first.statusCode, again.statusCode]).toEqual([201, 200]);
    expect(again.json().id).toBe(first.json().id);
    const second = await close({ countedCash: 0 });
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ error: 'DAY_ALREADY_CLOSED' });
  });

  it('400 for a future date, bad counted cash; 403 for a cashier', async () => {
    const tomorrow = new Date(Date.now() + 5 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);
    expect((await close({ countedCash: 0, date: tomorrow })).json().details).toEqual(['DATE_IN_FUTURE']);
    expect((await close({ countedCash: -5 })).json().details).toEqual(['COUNTED_CASH_INVALID']);
    expect((await close({ countedCash: 0 }, cashier)).statusCode).toBe(403);
  });

  it('lists closings, newest first, only for this branch', async () => {
    await close({ countedCash: 0 });
    const list = await call('GET', '/cashbook/closings', manager);
    expect(list.statusCode).toBe(200);
    expect(list.json()).toHaveLength(1);
    expect((await call('GET', '/cashbook/closings', otherBranch)).json()).toEqual([]);
  });
});
