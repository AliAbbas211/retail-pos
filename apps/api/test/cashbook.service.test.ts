import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { BRANCH, cash, manager, makeWorld, owner } from './fixtures';

let w: Awaited<ReturnType<typeof makeWorld>>;
let n = 0;
beforeEach(async () => {
  w = await makeWorld(); // 2026-11-01 10:00 UTC = 15:00 in Pakistan
  n = 0;
});

const entry = (input: Partial<Parameters<typeof w.cashbook.addEntry>[1]> & { kind: 'EXPENSE' | 'CASH_IN' | 'CASH_OUT'; amount: number }, staff = manager) =>
  w.cashbook.addEntry(staff, { clientId: `e${++n}`, ...(input.kind === 'EXPENSE' && { category: 'Tea' }), ...input });
const sell = (items: Array<{ productId: string; quantity: number }>, payments: Array<{ method: 'CASH' | 'CARD' | 'EASYPAISA'; amount: number }>, extra: object = {}) =>
  w.sales.createSale(manager, { clientId: `s${++n}`, items, payments, ...extra });
const summary = (date?: string) => w.cashbook.daySummary(BRANCH, date);

describe('the day summary', () => {
  it('an empty day has nothing in it and expects no cash', async () => {
    const s = await summary();
    expect(s).toMatchObject({ date: '2026-11-01', openingCash: 0, expectedCash: 0, cashIn: 0, cashOut: 0 });
    expect(s.closing).toBeUndefined();
  });

  it('defaults to today in shop time and accepts a date', async () => {
    w.clock.now = new Date('2026-11-01T20:30:00Z'); // 01:30 on 2 November in Pakistan
    expect((await summary()).date).toBe('2026-11-02');
    expect((await summary('2026-11-01')).date).toBe('2026-11-01');
  });

  it('counts what customers paid for bills by method; credit is not money', async () => {
    await sell([{ productId: w.tapal.id, quantity: 2 }], cash(rs(300)));
    await sell([{ productId: w.tapal.id, quantity: 1 }], [{ method: 'CARD', amount: rs(150) }]);
    await sell([{ productId: w.tapal.id, quantity: 2 }], cash(rs(100)), { customerId: w.kamran.id, creditAmount: rs(200) });
    const s = await summary();
    expect(s.totals.sales).toBe(rs(550));
    expect(s.byMethod.CASH).toEqual({ in: rs(400), out: 0, net: rs(400) });
    expect(s.byMethod.CARD).toEqual({ in: rs(150), out: 0, net: rs(150) });
    expect(s.expectedCash).toBe(rs(400));
  });

  it('counts udhaar paid back, cash refunds, supplier payments and supplier refunds', async () => {
    const { sale } = await sell([{ productId: w.tapal.id, quantity: 2 }], cash(rs(100)), { customerId: w.kamran.id, creditAmount: rs(200) });
    await w.customers.receivePayment(BRANCH, w.kamran.id, rs(50), 'CASH');
    await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] }); // Rs 150: Rs 150 udhaar cancelled first, no cash
    const supplier = await w.purchasing.createSupplier(BRANCH, { name: 'Lucky Traders' });
    const { purchase } = await w.purchasing.createPurchase(manager, { clientId: 'b1', supplierId: supplier.id, items: [{ productId: w.tapal.id, quantity: 10, unitCost: rs(140) }], paid: rs(600) });
    await w.purchasing.createPurchaseReturn(manager, purchase.id, { clientId: 'pr1', items: [{ lineNo: 1, quantity: 2 }], refundReceived: rs(280) });
    const s = await summary();
    expect(s.totals).toMatchObject({ sales: rs(100), customerPayments: rs(50), saleRefunds: 0, supplierPayments: rs(600), supplierRefunds: rs(280) });
    expect(s.expectedCash).toBe(rs(100 + 50 - 600 + 280));
  });

  it('a cash refund on a return goes out of the drawer in the refund method', async () => {
    const { sale } = await sell([{ productId: w.tapal.id, quantity: 2 }], cash(rs(300)));
    await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }], refundMethod: 'EASYPAISA' });
    await w.returns.createReturn(manager, sale.id, { clientId: 'r2', items: [{ lineNo: 1, quantity: 1 }] });
    const s = await summary();
    expect(s.byMethod.EASYPAISA.out).toBe(rs(150));
    expect(s.byMethod.CASH).toEqual({ in: rs(300), out: rs(150), net: rs(150) });
    expect(s.totals.saleRefunds).toBe(rs(300));
  });

  it('expenses and the owner\'s cash in and out; an expense paid by Easypaisa is not in the drawer', async () => {
    await entry({ kind: 'CASH_IN', amount: rs(5000), note: 'opening float' });
    await entry({ kind: 'EXPENSE', amount: rs(500), category: 'Electricity' });
    await entry({ kind: 'EXPENSE', amount: rs(800), category: 'Salary', method: 'EASYPAISA' });
    await entry({ kind: 'CASH_OUT', amount: rs(1000) });
    const s = await summary();
    expect(s.totals).toMatchObject({ expenses: rs(1300), ownerIn: rs(5000), ownerOut: rs(1000) });
    expect(s.expectedCash).toBe(rs(5000 - 500 - 1000));
    expect(s.byMethod.EASYPAISA.out).toBe(rs(800));
  });

  it('puts every record on the shop day it happened, not the UTC day', async () => {
    w.clock.now = new Date('2026-11-01T20:30:00Z'); // 1:30 am on 2 November in Pakistan
    await sell([{ productId: w.tapal.id, quantity: 1 }], cash(rs(150)));
    await entry({ kind: 'EXPENSE', amount: rs(50) });
    expect((await summary('2026-11-01')).expectedCash).toBe(0);
    expect((await summary('2026-11-02')).expectedCash).toBe(rs(100));
  });

  it('does not mix up branches', async () => {
    await entry({ kind: 'CASH_IN', amount: rs(100) });
    expect((await w.cashbook.daySummary('branch-2')).expectedCash).toBe(0);
  });

  it('refuses a date that is not a real calendar date', async () => {
    for (const bad of ['2026-13-01', '2026-02-30', '01-11-2026', 'today', '2026-11-1', '']) {
      await expect(summary(bad)).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['DATE_INVALID'] });
    }
  });
});

describe('adding an entry (kharcha, cash in, cash out)', () => {
  it('records it with who and when, and lists the entries of a day', async () => {
    const { entry: e, created } = await entry({ kind: 'EXPENSE', amount: rs(250), category: 'Tea', note: 'mehmaan', method: 'CASH' });
    expect(created).toBe(true);
    expect(e).toMatchObject({ kind: 'EXPENSE', amount: rs(250), category: 'Tea', note: 'mehmaan', method: 'CASH', userId: manager.id, createdAt: '2026-11-01T10:00:00.000Z' });
    await entry({ kind: 'CASH_IN', amount: rs(1000) });
    expect((await w.cashbook.listEntries(BRANCH, '2026-11-01')).map((x) => x.kind)).toEqual(['EXPENSE', 'CASH_IN']);
    expect(await w.cashbook.listEntries(BRANCH, '2026-11-02')).toEqual([]);
  });

  it('the same entry sent again (a retry) is stored once', async () => {
    const first = await w.cashbook.addEntry(manager, { clientId: 'same', kind: 'EXPENSE', amount: rs(100), category: 'Tea' });
    const again = await w.cashbook.addEntry(manager, { clientId: 'same', kind: 'EXPENSE', amount: rs(100), category: 'Tea' });
    expect([first.created, again.created, again.entry.id]).toEqual([true, false, first.entry.id]);
    expect((await summary()).totals.expenses).toBe(rs(100));
  });

  it('method defaults to CASH; the owner\'s cash in and out are always cash; an expense needs a category', async () => {
    expect((await entry({ kind: 'EXPENSE', amount: 100 })).entry.method).toBe('CASH');
    await expect(entry({ kind: 'CASH_IN', amount: 100, method: 'CARD' })).rejects.toMatchObject({ details: ['METHOD_INVALID'] });
    await expect(w.cashbook.addEntry(manager, { clientId: 'x', kind: 'EXPENSE', amount: 100 })).rejects.toMatchObject({ details: ['CATEGORY_REQUIRED'] });
    expect((await entry({ kind: 'CASH_IN', amount: 100 })).entry.category).toBeUndefined();
  });

  it('refuses bad input', async () => {
    const bad = (over: object) => w.cashbook.addEntry(manager, { clientId: 'b', kind: 'EXPENSE', amount: 100, category: 'Tea', ...over } as never);
    await expect(bad({ clientId: '' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['CLIENT_ID_REQUIRED'] });
    await expect(bad({ kind: 'GIFT' })).rejects.toMatchObject({ details: ['KIND_INVALID'] });
    for (const amount of [0, -5, 10.5, Number.NaN, '100']) await expect(bad({ amount })).rejects.toMatchObject({ details: ['AMOUNT_INVALID'] });
    await expect(bad({ method: 'GOLD' })).rejects.toMatchObject({ details: ['METHOD_INVALID'] });
    await expect(bad({ category: 'x'.repeat(61) })).rejects.toMatchObject({ details: ['CATEGORY_INVALID'] });
    await expect(bad({ note: 'x'.repeat(501) })).rejects.toMatchObject({ details: ['NOTE_INVALID'] });
  });
});

describe('closing the day', () => {
  const close = (over: object = {}, staff = manager) => w.cashbook.closeDay(staff, { clientId: `c${++n}`, countedCash: 0, ...over });

  beforeEach(async () => {
    await sell([{ productId: w.tapal.id, quantity: 2 }], cash(rs(300)));
    await entry({ kind: 'EXPENSE', amount: rs(50) });
  }); // expected cash today: Rs 250

  it('balanced: counted cash equals what was expected', async () => {
    const { closing, created } = await close({ countedCash: rs(250), note: 'sab theek' });
    expect(created).toBe(true);
    expect(closing).toMatchObject({ businessDate: '2026-11-01', openingCash: 0, expectedCash: rs(250), countedCash: rs(250), variance: 0, status: 'BALANCED', note: 'sab theek', userId: manager.id, closedAt: '2026-11-01T10:00:00.000Z' });
    expect(closing.summary.totals.sales).toBe(rs(300));
  });

  it('short and over show the difference', async () => {
    expect((await close({ countedCash: rs(240) })).closing).toMatchObject({ variance: -rs(10), status: 'SHORT' });
    w.clock.now = new Date('2026-11-02T10:00:00Z');
    expect((await close({ countedCash: rs(250) })).closing).toMatchObject({ openingCash: rs(240), variance: rs(10), status: 'OVER' });
  });

  it('the day summary then shows the closing, and no change since', async () => {
    await close({ countedCash: rs(250) });
    const s = await summary('2026-11-01');
    expect(s.closing).toMatchObject({ status: 'BALANCED' });
    expect(s.changedSinceClose).toBe(false);
  });

  it('a bill that reaches the server late for a closed day is flagged, not silently lost', async () => {
    await close({ countedCash: rs(250) });
    await sell([{ productId: w.tapal.id, quantity: 1 }], cash(rs(150)), { soldAt: '2026-11-01T09:00:00Z' });
    const s = await summary('2026-11-01');
    expect(s.expectedCash).toBe(rs(400));
    expect(s.changedSinceClose).toBe(true);
    expect(s.closing?.expectedCash).toBe(rs(250));
  });

  it('the next day starts from the cash that was counted', async () => {
    await close({ countedCash: rs(240) });
    w.clock.now = new Date('2026-11-02T10:00:00Z');
    await sell([{ productId: w.tapal.id, quantity: 1 }], cash(rs(150)));
    const s = await summary();
    expect(s).toMatchObject({ date: '2026-11-02', openingCash: rs(240), expectedCash: rs(390) });
    expect((await close({ countedCash: rs(390) })).closing.openingCash).toBe(rs(240));
  });

  it('a day left unclosed is carried into the next closing, nothing falls between days', async () => {
    await close({ countedCash: rs(250) });
    w.clock.now = new Date('2026-11-02T10:00:00Z');
    await sell([{ productId: w.tapal.id, quantity: 1 }], cash(rs(150))); // 2 Nov, never closed
    w.clock.now = new Date('2026-11-03T10:00:00Z');
    await entry({ kind: 'EXPENSE', amount: rs(20) });
    const s = await summary();
    expect(s).toMatchObject({ openingCash: rs(250), expectedCash: rs(250 + 150 - 20) });
    expect(s.totals).toMatchObject({ sales: rs(150), expenses: rs(20) });
  });

  it('the same closing sent again is stored once; another closing for the same day is refused', async () => {
    const first = await w.cashbook.closeDay(manager, { clientId: 'cl', countedCash: rs(250) });
    const again = await w.cashbook.closeDay(manager, { clientId: 'cl', countedCash: rs(250) });
    expect([first.created, again.created, again.closing.id]).toEqual([true, false, first.closing.id]);
    await expect(close({ countedCash: rs(250) })).rejects.toMatchObject({ code: 'DAY_ALREADY_CLOSED' });
  });

  it('a day before the last closed day cannot be closed any more', async () => {
    w.clock.now = new Date('2026-11-03T10:00:00Z');
    await close({ countedCash: 0 });
    await expect(close({ date: '2026-11-02' })).rejects.toMatchObject({ code: 'DAY_ALREADY_CLOSED' });
  });

  it('refuses a future date, an invalid date and bad counted cash', async () => {
    await expect(close({ date: '2026-11-02' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['DATE_IN_FUTURE'] });
    await expect(close({ date: 'soon' })).rejects.toMatchObject({ details: ['DATE_INVALID'] });
    for (const countedCash of [-1, 10.5, '100', undefined]) await expect(close({ countedCash })).rejects.toMatchObject({ details: ['COUNTED_CASH_INVALID'] });
    await expect(w.cashbook.closeDay(manager, { clientId: '', countedCash: 0 })).rejects.toMatchObject({ details: ['CLIENT_ID_REQUIRED'] });
    await expect(close({ note: 'x'.repeat(501) })).rejects.toMatchObject({ details: ['NOTE_INVALID'] });
  });

  it('lists the closings newest first', async () => {
    await close({ countedCash: rs(250) });
    w.clock.now = new Date('2026-11-02T10:00:00Z');
    await close({ countedCash: rs(250) });
    expect((await w.cashbook.listClosings(BRANCH)).map((c) => c.businessDate)).toEqual(['2026-11-02', '2026-11-01']);
    expect(await w.cashbook.listClosings('branch-2')).toEqual([]);
    expect(owner.role).toBe('OWNER');
  });
});
