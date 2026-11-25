import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { SalesService } from '../src/sales/service';
import { SyncError, SyncService, type SyncResult } from '../src/sync/service';
import { failingUow } from './helpers';
import { BRANCH, cash, cashier, makeWorld, manager } from './fixtures';

let w: Awaited<ReturnType<typeof makeWorld>>;
beforeEach(async () => {
  w = await makeWorld(); // 2026-11-01 10:00 UTC
});

const sale = (clientId: string, items: Array<{ productId: string; quantity: number }>, amount: number, extra: object = {}) => ({
  type: 'SALE',
  clientId,
  payload: { items, payments: cash(amount), ...extra },
});
const onHand = async (id: string) => (await w.products.getProduct(BRANCH, id)).onHand;
const statuses = (r: { results: SyncResult[] }) => r.results.map((x) => x.status);
const later = (seconds: number) => {
  w.clock.now = new Date(w.clock.now.getTime() + seconds * 1000);
};
const settle = () => later(11);

describe('push', () => {
  it('saves a bill once, however many times it is sent', async () => {
    const op = sale('b1', [{ productId: w.tapal.id, quantity: 2 }], rs(300));
    const first = await w.sync.push(manager, [op]);
    expect(statuses(first)).toEqual(['CREATED']);
    expect(first.results[0]).toMatchObject({ clientId: 'b1', type: 'SALE', status: 'CREATED' });
    expect(first.results[0]?.id).toBeTruthy();
    expect(first.results[0]?.receiptNo).toBeTruthy();

    const again = await w.sync.push(manager, [op]);
    expect(statuses(again)).toEqual(['DUPLICATE']);
    expect(again.results[0]?.id).toBe(first.results[0]?.id);
    expect(await onHand(w.tapal.id)).toBe(46);
  });

  it('takes a whole offline session in order: bills, a return of one of them, a payment, a kharcha', async () => {
    const credit = sale('b2', [{ productId: w.daal.id, quantity: 1 }], 0, { customerId: w.kamran.id, creditAmount: rs(320) });
    const ops = [
      sale('b1', [{ productId: w.tapal.id, quantity: 2 }], rs(300)),
      credit,
      { type: 'SALE_RETURN', clientId: 'r1', payload: { saleClientId: 'b1', items: [{ lineNo: 1, quantity: 1 }] } },
      { type: 'CUSTOMER_PAYMENT', clientId: 'p1', payload: { customerId: w.kamran.id, amount: rs(100), method: 'CASH' } },
      { type: 'CASH_ENTRY', clientId: 'k1', payload: { kind: 'EXPENSE', amount: rs(50), category: 'Chai' } },
    ];
    const r = await w.sync.push(manager, ops);
    expect(statuses(r)).toEqual(['CREATED', 'CREATED', 'CREATED', 'CREATED', 'CREATED']);
    expect(r.results[2]).toMatchObject({ type: 'SALE_RETURN', saleId: r.results[0]?.id });
    expect(r.results[3]?.udhaarBalance).toBe(rs(220));
    expect(await onHand(w.tapal.id)).toBe(47);
    expect((await w.customers.getCustomer(BRANCH, w.kamran.id)).udhaarBalance).toBe(rs(220));

    // The phone never heard back and sends everything again.
    const again = await w.sync.push(manager, ops);
    expect(statuses(again)).toEqual(['DUPLICATE', 'DUPLICATE', 'DUPLICATE', 'DUPLICATE', 'DUPLICATE']);
    expect(await onHand(w.tapal.id)).toBe(47);
    expect((await w.customers.getCustomer(BRANCH, w.kamran.id)).udhaarBalance).toBe(rs(220));
    expect(await w.cashbook.listEntries(BRANCH)).toHaveLength(1);
  });

  it('a refused bill does not stop the ones after it, and says why', async () => {
    const r = await w.sync.push(cashier(), [
      sale('b1', [{ productId: w.cheeni.id, quantity: 6 }], rs(990)), // a cashier may sell at most 5 per bill
      sale('b2', [{ productId: w.tapal.id, quantity: 1 }], rs(150)),
    ]);
    expect(statuses(r)).toEqual(['REJECTED', 'CREATED']);
    expect(r.results[0]?.error?.code).toBe('PURCHASE_LIMIT_EXCEEDED');
    expect(await onHand(w.cheeni.id)).toBe(50);
  });

  it('a return whose bill never arrived is refused until the bill is sent', async () => {
    const ret = { type: 'SALE_RETURN', clientId: 'r1', payload: { saleClientId: 'b1', items: [{ lineNo: 1, quantity: 1 }] } };
    const r = await w.sync.push(manager, [ret]);
    expect(r.results[0]).toMatchObject({ status: 'REJECTED', error: { code: 'SALE_NOT_SYNCED', details: ['b1'] } });
    await w.sync.push(manager, [sale('b1', [{ productId: w.tapal.id, quantity: 2 }], rs(300))]);
    expect(statuses(await w.sync.push(manager, [ret]))).toEqual(['CREATED']);
  });

  it('checks what the staff member is allowed to do, one operation at a time', async () => {
    const r = await w.sync.push(cashier(), [
      sale('b1', [{ productId: w.tapal.id, quantity: 1 }], rs(150)),
      { type: 'SALE_RETURN', clientId: 'r1', payload: { saleClientId: 'b1', items: [{ lineNo: 1, quantity: 1 }] } },
      { type: 'CASH_ENTRY', clientId: 'k1', payload: { kind: 'EXPENSE', amount: 100, category: 'Chai' } },
    ]);
    expect(statuses(r)).toEqual(['CREATED', 'REJECTED', 'REJECTED']);
    expect(r.results[1]?.error?.code).toBe('FORBIDDEN');
    expect(r.results[2]?.error?.code).toBe('FORBIDDEN');
    expect(await w.cashbook.listEntries(BRANCH)).toHaveLength(0);
  });

  it('refuses a payment above what is owed, and one without a customer', async () => {
    await w.sync.push(manager, [sale('b1', [{ productId: w.daal.id, quantity: 1 }], 0, { customerId: w.kamran.id, creditAmount: rs(320) })]);
    const r = await w.sync.push(manager, [
      { type: 'CUSTOMER_PAYMENT', clientId: 'p1', payload: { customerId: w.kamran.id, amount: rs(500), method: 'CASH' } },
      { type: 'CUSTOMER_PAYMENT', clientId: 'p2', payload: { amount: rs(10), method: 'CASH' } },
      { type: 'CUSTOMER_PAYMENT', clientId: 'p3', payload: { customerId: 'nobody', amount: rs(10), method: 'CASH' } },
    ]);
    expect(r.results.map((x) => x.error?.code)).toEqual(['PAYMENT_EXCEEDS_BALANCE', 'VALIDATION_FAILED', 'NOT_FOUND']);
  });

  it('refuses badly shaped operations one by one, the rest go through', async () => {
    const r = await w.sync.push(manager, [
      null,
      { type: 'PURCHASE', clientId: 'x', payload: {} },
      { type: 'SALE', clientId: '', payload: {} },
      { type: 'SALE', clientId: 'b0', payload: [] },
      { type: 'SALE', clientId: 'b9', payload: { items: 'many', payments: [] } },
      { type: 'CASH_ENTRY', clientId: 'k0', payload: { kind: 'EXPENSE', amount: 'ten' } },
      sale('b1', [{ productId: w.tapal.id, quantity: 1 }], rs(150)),
    ]);
    expect(statuses(r)).toEqual(['REJECTED', 'REJECTED', 'REJECTED', 'REJECTED', 'REJECTED', 'REJECTED', 'CREATED']);
    expect(r.results.slice(0, 6).every((x) => x.error?.code === 'VALIDATION_FAILED')).toBe(true);
    expect(r.results[0]?.error?.details).toEqual(['OP_INVALID']);
    expect(r.results[1]?.error?.details).toEqual(['OP_TYPE_INVALID']);
    expect(r.results[2]?.error?.details).toEqual(['CLIENT_ID_INVALID']);
    expect(r.results[3]?.error?.details).toEqual(['PAYLOAD_INVALID']);
  });

  it('refuses an empty, huge or non-list batch as a whole', async () => {
    for (const [ops, why] of [[[], 'BATCH_EMPTY'], [new Array(101).fill(sale('b', [], 0)), 'BATCH_TOO_LARGE'], ['x', 'BATCH_INVALID']] as const) {
      await expect(w.sync.push(manager, ops)).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: [why] });
    }
    expect(await onHand(w.tapal.id)).toBe(48);
  });

  it('a server problem says RETRY and leaves nothing half saved', async () => {
    const uow = failingUow(w.store.uow, 'customers', 'insertLedger');
    const now = () => w.clock.now;
    const broken = new SyncService({ uow, products: w.products, customers: w.customers, sales: new SalesService(uow, now), returns: w.returns, cashbook: w.cashbook, settings: w.settings, now });
    const op = sale('b1', [{ productId: w.daal.id, quantity: 1 }], 0, { customerId: w.kamran.id, creditAmount: rs(320) });
    const r = await broken.push(manager, [op]);
    expect(r.results[0]).toMatchObject({ status: 'RETRY', error: { code: 'INTERNAL_ERROR' } });
    expect(await onHand(w.daal.id)).toBe(20);
    expect((await w.customers.getCustomer(BRANCH, w.kamran.id)).udhaarBalance).toBe(0);
    // the server is fine again: the same bill goes through
    expect(statuses(await w.sync.push(manager, [op]))).toEqual(['CREATED']);
  });
});

describe('customer payments are safe to repeat', () => {
  it('the same clientId takes the money once', async () => {
    await w.sales.createSale(manager, { clientId: 's1', customerId: w.kamran.id, items: [{ productId: w.daal.id, quantity: 1 }], payments: [], creditAmount: rs(320) });
    const a = await w.customers.takePayment(BRANCH, w.kamran.id, rs(100), 'CASH', 'p1');
    const b = await w.customers.takePayment(BRANCH, w.kamran.id, rs(100), 'CASH', 'p1');
    expect([a.created, b.created]).toEqual([true, false]);
    expect(b.customer.udhaarBalance).toBe(rs(220));
  });
  it('without a clientId nothing changes: every call is a new payment', async () => {
    await w.sales.createSale(manager, { clientId: 's1', customerId: w.kamran.id, items: [{ productId: w.daal.id, quantity: 1 }], payments: [], creditAmount: rs(320) });
    await w.customers.receivePayment(BRANCH, w.kamran.id, rs(100), 'CASH');
    expect((await w.customers.receivePayment(BRANCH, w.kamran.id, rs(100), 'CASH')).udhaarBalance).toBe(rs(120));
  });
  it('refuses a clientId that is empty or too long', async () => {
    await expect(w.customers.takePayment(BRANCH, w.kamran.id, 100, 'CASH', '')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(w.customers.takePayment(BRANCH, w.kamran.id, 100, 'CASH', 'x'.repeat(101))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('pull', () => {
  // The shop was set up a while ago: its first changes have settled.
  beforeEach(() => settle());

  it('the first pull is everything', async () => {
    const r = await w.sync.pull(BRANCH, undefined);
    expect(r.full).toBe(true);
    expect(r.products.map((p) => p.name).sort()).toEqual(['Cheeni 1kg', 'Daal Masoor 1kg', 'Ghee 1kg', 'Tapal Danedar 100gm', 'Water Pump 1HP']);
    expect(r.products.find((p) => p.id === w.tapal.id)).toMatchObject({ onHand: 48, salePrice: rs(150), barcode: '8961001234567' });
    expect(r.customers).toHaveLength(1);
    expect(r.customers[0]).toMatchObject({ id: w.kamran.id, udhaarBalance: 0, points: 0 });
    expect(r.loyalty).toMatchObject({ enabled: expect.any(Boolean) });
    expect(typeof r.cursor).toBe('string');
    expect(r.serverTime).toBe('2026-11-01T10:00:11.000Z');
  });

  it('after that only what changed, and nothing when nothing did', async () => {
    const first = await w.sync.pull(BRANCH, undefined);
    settle();
    const quiet = await w.sync.pull(BRANCH, first.cursor);
    expect(quiet).toMatchObject({ full: false, products: [], customers: [] });
    expect(quiet.cursor).toBe(first.cursor);
  });

  it('a sale shows its products with the new stock and the customer with the new udhaar', async () => {
    const first = await w.sync.pull(BRANCH, undefined);
    settle();
    await w.sync.push(manager, [sale('b1', [{ productId: w.daal.id, quantity: 2 }], 0, { customerId: w.kamran.id, creditAmount: rs(640) })]);
    const r = await w.sync.pull(BRANCH, first.cursor);
    expect(r.full).toBe(false);
    expect(r.products.map((p) => [p.id, p.onHand])).toEqual([[w.daal.id, 18]]);
    expect(r.customers.map((c) => [c.id, c.udhaarBalance])).toEqual([[w.kamran.id, rs(640)]]);
  });

  it('a bill that syncs LATE is still seen: it is the arrival that counts, not the time on the bill', async () => {
    const first = await w.sync.pull(BRANCH, undefined);
    settle();
    await w.sync.push(manager, [sale('old', [{ productId: w.pump.id, quantity: 1 }], rs(12_000), { soldAt: '2026-10-30T08:00:00Z' })]);
    const r = await w.sync.pull(BRANCH, first.cursor);
    expect(r.products.map((p) => [p.id, p.onHand])).toEqual([[w.pump.id, 4]]);
  });

  it('price, limit and new item changes show up', async () => {
    const first = await w.sync.pull(BRANCH, undefined);
    settle();
    await w.products.updatePrices(BRANCH, w.tapal.id, { salePrice: rs(155) }, manager.id);
    const created = await w.products.createProduct(BRANCH, { name: 'Namak 1kg', unit: 'PACK', costPrice: rs(40), salePrice: rs(50), openingStock: 10 });
    const r = await w.sync.pull(BRANCH, first.cursor);
    expect(r.products.map((p) => p.id).sort()).toEqual([w.tapal.id, created.id].sort());
    expect(r.products.find((p) => p.id === w.tapal.id)?.salePrice).toBe(rs(155));
  });

  it('a new customer shows up', async () => {
    const first = await w.sync.pull(BRANCH, undefined);
    settle();
    const asif = await w.customers.createCustomer(BRANCH, { name: 'Asif Store', phone: '0300-2222222' });
    expect((await w.sync.pull(BRANCH, first.cursor)).customers.map((c) => c.id)).toEqual([asif.id]);
  });

  it('fresh changes are sent again until they have settled, so a slow transaction cannot be missed', async () => {
    const first = await w.sync.pull(BRANCH, undefined);
    settle();
    await w.sync.push(manager, [sale('b1', [{ productId: w.tapal.id, quantity: 1 }], rs(150))]);
    const a = await w.sync.pull(BRANCH, first.cursor);
    expect(a.products).toHaveLength(1);
    expect(Number(a.cursor)).toBeLessThan(Number((await w.sync.pull(BRANCH, undefined)).cursor) + 1);
    const b = await w.sync.pull(BRANCH, a.cursor); // still fresh: same change comes again, harmless
    expect(b.products.map((p) => p.id)).toEqual([w.tapal.id]);
    settle();
    const c = await w.sync.pull(BRANCH, b.cursor);
    expect(c.products.map((p) => p.id)).toEqual([w.tapal.id]); // last time, now the cursor moves past it
    const d = await w.sync.pull(BRANCH, c.cursor);
    expect(d.products).toEqual([]);
  });

  it('refused or undone work leaves no trace in the journal', async () => {
    const first = await w.sync.pull(BRANCH, undefined);
    settle();
    await w.sync.push(cashier(), [sale('b1', [{ productId: w.cheeni.id, quantity: 6 }], rs(990))]); // refused
    const r = await w.sync.pull(BRANCH, first.cursor);
    expect(r.products).toEqual([]);
  });

  it('only this shop sees its own changes', async () => {
    await w.sync.push(manager, [sale('b1', [{ productId: w.tapal.id, quantity: 1 }], rs(150))]);
    const other = await w.sync.pull('branch-2', undefined);
    expect([other.products, other.customers]).toEqual([[], []]);
    expect(other.cursor).toBe('0');
  });

  it('refuses a cursor that is not a number, or is ahead of the server', async () => {
    for (const bad of ['abc', '-1', '1.5']) {
      await expect(w.sync.pull(BRANCH, bad)).rejects.toMatchObject({ code: 'CURSOR_INVALID', details: ['CURSOR_MALFORMED'] });
    }
    await expect(w.sync.pull(BRANCH, '999999')).rejects.toMatchObject({ code: 'CURSOR_INVALID', details: ['CURSOR_AHEAD_OF_SERVER'] });
    await expect(w.sync.pull(BRANCH, '999999')).rejects.toBeInstanceOf(SyncError);
  });
});
