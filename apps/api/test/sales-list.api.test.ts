import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from './helpers';

type Auth = { authorization: string };
let ctx: TestContext;
let manager: Auth;
let cashier: Auth;
let tapalId: string;
let n = 0;

beforeEach(async () => {
  n = 0;
  ctx = await buildTestApp();
  manager = await ctx.as('manager');
  cashier = await ctx.as('cashier');
  tapalId = (await ctx.app.inject({ method: 'POST', url: '/products', headers: manager, payload: { name: 'Tapal', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 500 } })).json().id;
});

const sell = async () =>
  (await ctx.app.inject({ method: 'POST', url: '/sales', headers: cashier, payload: { clientId: `s${++n}`, items: [{ productId: tapalId, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(150) }] } })).json();
const list = (query = '', headers: Auth = manager) => ctx.app.inject({ method: 'GET', url: `/sales${query}`, headers });

describe('GET /sales (recent bills)', () => {
  it('lists the newest bills first', async () => {
    const a = await sell();
    const b = await sell();
    const c = await sell();
    const res = await list();
    expect(res.statusCode).toBe(200);
    expect(res.json().map((s: { id: string }) => s.id)).toEqual([c.id, b.id, a.id]);
  });

  it('shows at most `limit` bills, 50 when not said', async () => {
    for (let i = 0; i < 3; i += 1) await sell();
    expect((await list('?limit=2')).json()).toHaveLength(2);
    expect((await list('?limit=2')).json()[0].receiptNo).toBe((await list()).json()[0].receiptNo);
    expect((await list()).json()).toHaveLength(3);
  });

  it('refuses a limit that is not a whole number from 1 to 200', async () => {
    for (const bad of ['0', '-1', '201', 'abc', '2.5']) {
      const res = await list(`?limit=${bad}`);
      expect(res.statusCode, bad).toBe(400);
      expect(res.json()).toMatchObject({ error: 'VALIDATION_FAILED' });
    }
  });

  it('finds a bill by part of its receipt number', async () => {
    const bills = [];
    for (let i = 0; i < 3; i += 1) bills.push(await sell());
    const target = bills[1];
    const res = await list(`?search=${encodeURIComponent(target.receiptNo)}`);
    expect(res.json().map((s: { id: string }) => s.id)).toEqual([target.id]);
    const tail = target.receiptNo.slice(-2);
    expect((await list(`?search=${tail}`)).json().some((s: { id: string }) => s.id === target.id)).toBe(true);
    expect((await list('?search=ZZZ-NOPE')).json()).toEqual([]);
  });

  it('treats a search that has % or _ in it as plain text', async () => {
    await sell();
    expect((await list('?search=%25')).json()).toEqual([]);
    expect((await list('?search=_')).json()).toEqual([]);
  });

  it('keeps cost and profit away from the cashier, and only shows this shop\'s bills', async () => {
    await sell();
    const other = await ctx.as('otherBranchOwner');
    expect((await list('', other)).json()).toEqual([]);
    const seen = (await list('', cashier)).json()[0];
    expect(seen.costTotal).toBeUndefined();
    expect((await list()).json()[0].costTotal).toBeDefined();
  });
});

describe('GET /sales — searching by customer name', () => {
  it('finds bills by part of the customer\'s name too, not only the receipt number', async () => {
    const kamranId = (await ctx.app.inject({ method: 'POST', url: '/customers', headers: manager, payload: { name: 'Kamran Traders', phone: '03001112222' } })).json().id;
    const other = await sell();
    const kamranBill = (
      await ctx.app.inject({
        method: 'POST',
        url: '/sales',
        headers: cashier,
        payload: { clientId: `cus-s${++n}`, customerId: kamranId, items: [{ productId: tapalId, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(150) }] },
      })
    ).json();

    const found = await list('?search=Kamran');
    expect(found.json().map((s: { id: string }) => s.id)).toEqual([kamranBill.id]);
    expect(found.json()).not.toContainEqual(expect.objectContaining({ id: other.id }));

    // a lowercase or partial name still matches
    expect((await list('?search=kamran tra')).json().map((s: { id: string }) => s.id)).toEqual([kamranBill.id]);
  });

  it('matches either the receipt number or the customer name, without duplicates', async () => {
    const custId = (await ctx.app.inject({ method: 'POST', url: '/customers', headers: manager, payload: { name: 'Bilal Store', phone: '03219998888' } })).json().id;
    const bill = (
      await ctx.app.inject({
        method: 'POST',
        url: '/sales',
        headers: cashier,
        payload: { clientId: `cus-s${++n}`, customerId: custId, items: [{ productId: tapalId, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(150) }] },
      })
    ).json();

    const byReceipt = await list(`?search=${bill.receiptNo}`);
    expect(byReceipt.json().map((s: { id: string }) => s.id)).toEqual([bill.id]);
    const byName = await list('?search=Bilal');
    expect(byName.json().map((s: { id: string }) => s.id)).toEqual([bill.id]);
  });
});
