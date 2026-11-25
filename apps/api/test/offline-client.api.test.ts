import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { Catalog, HttpTransport, Purchasing, Reports, Returns, LocalCache, LocalShop, MemoryStore, Outbox, SyncClient } from '../../../packages/sync-client/src';
import { buildTestApp, type TestContext } from './helpers';

/**
 * The phone's offline client (packages/sync-client) against the real API: the same test runs on the Node server and,
 * with `npm run test:php`, on the PHP one. Everything the phone does goes through HttpTransport over the real routes.
 */
let ctx: TestContext;
let owner: { authorization: string };
let manager: { authorization: string };
let token: string;
let online = true;
/** A request that reached the server but whose answer was lost on the way back (the worst case for double bills). */
let loseNextAnswer = false;
let tea: string;
let sugar: string;
let customerId: string;

let box: Outbox;
let cache: LocalCache;
let shop: LocalShop;
let client: SyncClient;
let n = 0;

const api = (method: 'GET' | 'POST' | 'PATCH', url: string, headers: { authorization: string }, payload?: object) =>
  ctx.app.inject({ method, url, headers, ...(payload && { payload }) });

const fetchOverApp = async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
  if (!online) throw new TypeError('Network request failed');
  const res = await ctx.app.inject({
    method: init.method,
    url: url.replace('http://shop.test', ''),
    headers: init.headers,
    ...(init.body !== undefined && { payload: JSON.parse(init.body) }),
  });
  if (loseNextAnswer) {
    loseNextAnswer = false;
    throw new TypeError('Network request failed');
  }
  return { status: res.statusCode, ok: res.statusCode < 300, json: async () => res.json() };
};

const onHand = async (id: string) => (await api('GET', `/products/${id}`, owner)).json().onHand as number;
const owed = async () => (await api('GET', `/customers/${customerId}`, owner)).json().udhaarBalance as number;

beforeEach(async () => {
  ctx = await buildTestApp();
  [owner, manager] = await Promise.all([ctx.as('owner'), ctx.as('manager')]);
  token = manager.authorization.replace('Bearer ', '');
  online = true;
  loseNextAnswer = false;
  n = 0;
  tea = (await api('POST', '/products', owner, { name: 'Tapal Danedar 100gm', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48 })).json().id;
  sugar = (await api('POST', '/products', owner, { name: 'Sugar 1kg', unit: 'KG', costPrice: rs(120), salePrice: rs(140), openingStock: 20 })).json().id;
  customerId = (await api('POST', '/customers', manager, { name: 'Kamran Traders', phone: '0300-1111111', creditLimit: rs(5000) })).json().id;

  const store = new MemoryStore();
  box = await Outbox.load(store);
  cache = await LocalCache.load(store);
  const transport = new HttpTransport({ baseUrl: 'http://shop.test', getToken: () => token, fetch: fetchOverApp as never, timeoutMs: 5_000 });
  client = new SyncClient(transport, box, cache);
  shop = new LocalShop(cache, box, { newId: () => `phone-${++n}`, now: () => new Date() });
  expect((await client.sync()).status).toBe('OK');
});

describe('a day without internet', () => {
  it('the first sync brings the shelf onto the phone', () => {
    expect(cache.products().map((p) => p.name).sort()).toEqual(['Sugar 1kg', 'Tapal Danedar 100gm']);
    expect(cache.customers().map((c) => c.name)).toEqual(['Kamran Traders']);
    expect(shop.product(tea)?.onHand).toBe(48);
  });

  it('bills, udhaar, a payment, kharcha and a return made offline all arrive, and the numbers on the phone were right all along', async () => {
    online = false;
    const cashBill = await shop.sell({ items: [{ productId: tea, quantity: 2 }, { productId: sugar, quantity: 1.5 }], payments: [{ method: 'CASH', amount: rs(150) * 2 + rs(140) * 1.5 }] });
    const creditBill = await shop.sell({ items: [{ productId: tea, quantity: 4 }], customerId, payments: [{ method: 'CASH', amount: rs(100) }], creditAmount: rs(500) });
    await shop.recordPayment({ customerId, amount: rs(200), method: 'CASH' });
    await shop.recordExpense({ amount: rs(80), category: 'Chai' });
    await shop.recordReturn({ saleClientId: cashBill.clientId, items: [{ lineNo: 2, quantity: 0.5 }], refundMethod: 'CASH' });

    // what the cashier sees, with no internet
    const seen = { tea: shop.product(tea)?.onHand, sugar: shop.product(sugar)?.onHand, owed: shop.customer(customerId)?.udhaarBalance };
    expect(seen).toEqual({ tea: 42, sugar: 19, owed: rs(300) });
    expect((await client.sync()).status).toBe('OFFLINE');
    expect(box.pending()).toHaveLength(5);

    online = true;
    const report = await client.sync();
    expect(report).toMatchObject({ status: 'OK', sent: 5, rejected: [], retry: 0, pulled: true });
    expect(box.pending()).toEqual([]);

    // what the server now says is exactly what the phone showed
    expect([await onHand(tea), await onHand(sugar), await owed()]).toEqual([seen.tea, seen.sugar, seen.owed]);
    expect([shop.product(tea)?.onHand, shop.product(sugar)?.onHand, shop.customer(customerId)?.udhaarBalance]).toEqual([seen.tea, seen.sugar, seen.owed]);
    expect(creditBill.quote.netTotal).toBe(rs(600));
  });

  it('syncing again and again changes nothing', async () => {
    await shop.sell({ items: [{ productId: tea, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(150) }] });
    await client.sync();
    await client.sync();
    await client.sync();
    expect(await onHand(tea)).toBe(47);
  });

  it('the answer is lost on the way back: the bill is sent again and still only counted once', async () => {
    await shop.sell({ items: [{ productId: tea, quantity: 3 }], payments: [{ method: 'CASH', amount: rs(450) }] });
    loseNextAnswer = true;
    expect((await client.sync()).status).toBe('OFFLINE');
    expect(box.pending()).toHaveLength(1);
    expect(await onHand(tea)).toBe(45); // the server did take it
    const again = await client.sync();
    expect(again).toMatchObject({ status: 'OK', sent: 1 });
    expect(await onHand(tea)).toBe(45);
    expect(box.pending()).toEqual([]);
  });

  it('a bill the server refuses (the price was changed meanwhile) waits for the owner; the other bills still go', async () => {
    await shop.sell({ items: [{ productId: tea, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(150) }] });
    await shop.sell({ items: [{ productId: sugar, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(140) }] });
    await api('PATCH', `/products/${tea}/prices`, owner, { salePrice: rs(160) });
    const report = await client.sync();
    expect(report).toMatchObject({ status: 'OK', sent: 1 });
    expect(report.rejected.map((o) => o.error?.code)).toEqual(['PAYMENT_MISMATCH']);
    expect(box.review()).toHaveLength(1);
    expect(box.pending()).toEqual([]);
    expect(await onHand(tea)).toBe(48);
    expect(await onHand(sugar)).toBe(19);
    // the phone now shows the new price, so the same sale can be rung up again
    expect(cache.product(tea)?.salePrice).toBe(rs(160));
    await shop.sell({ items: [{ productId: tea, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(160) }] });
    expect((await client.sync()).sent).toBe(1);
    expect(await onHand(tea)).toBe(47);
  });

  it('stock received on another device shows up on the phone at the next sync', async () => {
    await api('POST', `/products/${sugar}/stock-in`, owner, { quantity: 30 });
    await client.sync();
    expect(shop.product(sugar)?.onHand).toBe(50);
  });

  it('an udhaar payment taken twice because of a lost answer lowers the balance once', async () => {
    await shop.sell({ items: [{ productId: tea, quantity: 2 }], customerId, payments: [], creditAmount: rs(300) });
    await client.sync();
    await shop.recordPayment({ customerId, amount: rs(100), method: 'CASH' });
    loseNextAnswer = true;
    await client.sync();
    await client.sync();
    expect(await owed()).toBe(rs(200));
  });

  it('a login that has run out is reported so the cashier can sign in again, and nothing is lost', async () => {
    await shop.sell({ items: [{ productId: tea, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(150) }] });
    const good = token;
    token = 'not-a-real-token';
    expect((await client.sync()).status).toBe('AUTH_REQUIRED');
    expect(box.pending()).toHaveLength(1);
    token = good;
    expect((await client.sync()).sent).toBe(1);
  });
});

describe('adding an item from the phone', () => {
  it('creates the item on the server, and it can be sold on the phone straight away', async () => {
    const catalog = new Catalog(new HttpTransport({ baseUrl: 'http://shop.test', getToken: () => token, fetch: fetchOverApp as never, timeoutMs: 5_000 }), cache);
    const made = await catalog.createProduct({ name: 'Pine Cigarettes', barcode: '88006703', unit: 'PACK', costPrice: rs(280), salePrice: rs(320), openingStock: 20 });

    expect((await api('GET', `/products/${made.id}`, owner)).json()).toMatchObject({ name: 'Pine Cigarettes', barcode: '88006703', onHand: 20 });
    expect(cache.byBarcode('88006703')?.id).toBe(made.id);
    const bill = await shop.sell({ items: [{ productId: made.id, quantity: 2 }], payments: [{ method: 'CASH', amount: rs(640) }] });
    expect(bill.quote.netTotal).toBe(rs(640));
    expect(shop.product(made.id)?.onHand).toBe(18);
    expect((await client.sync()).status).toBe('OK');
    expect(await onHand(made.id)).toBe(18);
  });

  it('says the barcode is taken when another phone added it first', async () => {
    await api('POST', '/products', owner, { name: 'Other', barcode: '88006703', unit: 'PACK', costPrice: rs(1), salePrice: rs(2) });
    const catalog = new Catalog(new HttpTransport({ baseUrl: 'http://shop.test', getToken: () => token, fetch: fetchOverApp as never, timeoutMs: 5_000 }), cache);
    await expect(catalog.createProduct({ name: 'Pine', barcode: '88006703', unit: 'PACK', costPrice: rs(280), salePrice: rs(320) })).rejects.toMatchObject({ code: 'BARCODE_TAKEN' });
  });

  it('is not allowed for a cashier', async () => {
    const cashier = await ctx.as('cashier');
    const catalog = new Catalog(new HttpTransport({ baseUrl: 'http://shop.test', getToken: () => cashier.authorization.replace('Bearer ', ''), fetch: fetchOverApp as never, timeoutMs: 5_000 }), cache);
    await expect(catalog.createProduct({ name: 'Pine', unit: 'PACK', costPrice: rs(280), salePrice: rs(320) })).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });

  it('adds a customer (a cashier may too), who can be used for an udhaar bill straight away', async () => {
    const cashier = await ctx.as('cashier');
    const catalog = new Catalog(new HttpTransport({ baseUrl: 'http://shop.test', getToken: () => cashier.authorization.replace('Bearer ', ''), fetch: fetchOverApp as never, timeoutMs: 5_000 }), cache);
    const made = await catalog.createCustomer({ name: ' Bilal Store ', phone: '+92 321 1234567', creditLimit: rs(2000) });
    expect(made).toMatchObject({ name: 'Bilal Store', phone: '03211234567', creditLimit: rs(2000), udhaarBalance: 0 });
    expect((await api('GET', `/customers/${made.id}`, owner)).json()).toMatchObject({ name: 'Bilal Store', phone: '03211234567' });
    expect(shop.customer(made.id)?.name).toBe('Bilal Store');
    await shop.sell({ items: [{ productId: tea, quantity: 2 }], customerId: made.id, payments: [], creditAmount: rs(300) });
    await client.sync();
    expect((await api('GET', `/customers/${made.id}`, owner)).json().udhaarBalance).toBe(rs(300));
  });

  it('says the number is taken when another phone added it first, and when the phone already has it', async () => {
    const catalog = new Catalog(new HttpTransport({ baseUrl: 'http://shop.test', getToken: () => token, fetch: fetchOverApp as never, timeoutMs: 5_000 }), cache);
    await api('POST', '/customers', owner, { name: 'Added elsewhere', phone: '03451234567' });
    await expect(catalog.createCustomer({ name: 'Me', phone: '03451234567' })).rejects.toMatchObject({ code: 'PHONE_TAKEN' });
    const kamran = await catalog.createCustomer({ name: 'Fresh', phone: '03009998888' });
    await expect(catalog.createCustomer({ name: 'Again', phone: '0300 999 8888' })).rejects.toMatchObject({ code: 'PHONE_TAKEN', existing: { id: kamran.id } });
  });

  it('asks for the internet when offline, and refuses bad details without asking', async () => {
    const catalog = new Catalog(new HttpTransport({ baseUrl: 'http://shop.test', getToken: () => token, fetch: fetchOverApp as never, timeoutMs: 5_000 }), cache);
    online = false;
    await expect(catalog.createCustomer({ name: 'Ali', phone: '03211234567' })).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
    online = true;
    await expect(catalog.createCustomer({ name: '', phone: '03211234567' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await api('GET', '/customers', owner)).json().map((c: { name: string }) => c.name)).toEqual(['Kamran Traders']);
  });

  describe('taking goods back (wapsi) from a bill on the server', () => {
    const transportFor = (auth: { authorization: string }) => new HttpTransport({ baseUrl: 'http://shop.test', getToken: () => auth.authorization.replace('Bearer ', ''), fetch: fetchOverApp as never, timeoutMs: 5_000 });

    it('finds the bill, shows exactly what the server then refunds, and stock and udhaar follow', async () => {
      // 4 tea at Rs 150 and 2 sugar at Rs 140, Rs 100 bill discount, Rs 300 of the rest on udhaar.
      const sold = await api('POST', '/sales', owner, {
        clientId: 'bill-1', customerId, items: [{ productId: tea, quantity: 4 }, { productId: sugar, quantity: 2 }],
        billDiscount: { type: 'fixed', value: rs(100) }, payments: [{ method: 'CASH', amount: rs(480) }], creditAmount: rs(300),
      });
      expect(sold.statusCode).toBe(201);
      const returns = new Returns(transportFor(manager));

      const found = await returns.recentBills({ search: sold.json().receiptNo });
      expect(found.map((b) => b.id)).toEqual([sold.json().id]);

      const bill = await returns.open(sold.json().id);
      expect(bill.remaining).toEqual([4, 2]);
      const first = [{ lineNo: 1, quantity: 1 }];
      const shown = returns.preview(bill, first);
      const made = await returns.submit(bill, { clientId: 'ret-1', items: first, reason: 'phata hua' });
      expect([made.refundTotal, made.creditReversed, made.cashRefund]).toEqual([shown.refundTotal, shown.creditReversed, shown.cashRefund]);
      expect(await onHand(tea)).toBe(48 - 4 + 1);
      expect(await owed()).toBe(rs(300) - made.creditReversed);

      // A second part-return after the first: the preview must already know about the first.
      const again = await returns.open(sold.json().id);
      expect(again.remaining).toEqual([3, 2]);
      const rest = [{ lineNo: 1, quantity: 3 }, { lineNo: 2, quantity: 2, restock: false }];
      const shown2 = returns.preview(again, rest);
      const made2 = await returns.submit(again, { clientId: 'ret-2', items: rest, refundMethod: 'EASYPAISA' });
      expect([made2.refundTotal, made2.creditReversed, made2.cashRefund]).toEqual([shown2.refundTotal, shown2.creditReversed, shown2.cashRefund]);
      expect(made.refundTotal + made2.refundTotal).toBe(rs(780));
      expect(await onHand(tea)).toBe(48);
      expect(await onHand(sugar)).toBe(20 - 2);
      expect(await owed()).toBe(0);
      expect((await returns.open(sold.json().id)).remaining).toEqual([0, 0]);
    });

    it('pressing the button twice with the same id takes the goods back once', async () => {
      const sold = (await api('POST', '/sales', owner, { clientId: 'bill-2', items: [{ productId: tea, quantity: 2 }], payments: [{ method: 'CASH', amount: rs(300) }] })).json();
      const returns = new Returns(transportFor(manager));
      const bill = await returns.open(sold.id);
      const one = await returns.submit(bill, { clientId: 'ret-dup', items: [{ lineNo: 1, quantity: 1 }] });
      const two = await returns.submit(bill, { clientId: 'ret-dup', items: [{ lineNo: 1, quantity: 1 }] });
      expect(two.id).toBe(one.id);
      expect(await onHand(tea)).toBe(48 - 2 + 1);
    });

    it('is not allowed for a cashier, and the server refuses more than was sold', async () => {
      const sold = (await api('POST', '/sales', owner, { clientId: 'bill-3', items: [{ productId: tea, quantity: 1 }], payments: [{ method: 'CASH', amount: rs(150) }] })).json();
      const cashier = new Returns(transportFor(await ctx.as('cashier')));
      await expect(cashier.open(sold.id)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
      const returns = new Returns(transportFor(manager));
      const bill = await returns.open(sold.id);
      await returns.submit(bill, { clientId: 'ret-x', items: [{ lineNo: 1, quantity: 1 }] });
      // The screen still has the old picture of the bill (nothing left to return was not known yet): the server says no.
      await expect(returns.submit(bill, { clientId: 'ret-y', items: [{ lineNo: 1, quantity: 1 }] })).rejects.toMatchObject({ code: 'RETURN_EXCEEDS_SOLD' });
      await expect(returns.open('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('looking at the shop\'s reports from the phone', () => {
    const transportFor = (auth: { authorization: string }) => new HttpTransport({ baseUrl: 'http://shop.test', getToken: () => auth.authorization.replace('Bearer ', ''), fetch: fetchOverApp as never, timeoutMs: 5_000 });

    it('shows today\'s sales, best sellers, stock value and who owes us', async () => {
      const sold1 = await api('POST', '/sales', owner, { clientId: 'rep-1', items: [{ productId: tea, quantity: 3 }], payments: [{ method: 'CASH', amount: rs(450) }] });
      expect(sold1.statusCode).toBe(201);
      const sold2 = await api('POST', '/sales', owner, { clientId: 'rep-2', customerId, items: [{ productId: sugar, quantity: 2 }], payments: [], creditAmount: rs(280) });
      expect(sold2.statusCode).toBe(201);

      const reports = new Reports(transportFor(manager));
      const today = await reports.salesReport({});
      expect(today.totals.bills).toBe(2);
      expect(today.totals.grossSales).toBe(rs(450) + rs(280));
      expect(today.totals.cost).toBe(rs(138 * 3) + rs(120 * 2));

      const top = await reports.topProducts({ by: 'revenue', limit: 5 });
      expect(top.items.map((i) => i.productId).sort()).toEqual([sugar, tea].sort());

      const stock = await reports.stockValue();
      expect(stock.products).toBe(2);
      expect(stock.inStock).toBe(2);

      const owing = await reports.udhaar();
      expect(owing).toMatchObject({ count: 1, total: rs(280), items: [{ customerId, name: 'Kamran Traders', balance: rs(280) }] });

      expect(await reports.payables()).toEqual({ count: 0, total: 0, items: [] });
    });

    it('is not allowed for a cashier', async () => {
      const cashier = new Reports(transportFor(await ctx.as('cashier')));
      await expect(cashier.stockValue()).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    });
  });

  describe('buying stock from a supplier, from the phone', () => {
    const transportFor = (auth: { authorization: string }) => new HttpTransport({ baseUrl: 'http://shop.test', getToken: () => auth.authorization.replace('Bearer ', ''), fetch: fetchOverApp as never, timeoutMs: 5_000 });

    it('creates the supplier, records a purchase that moves stock, the cost price and the payable, then takes a payment', async () => {
      const purchasing = new Purchasing(transportFor(manager));
      const supplier = await purchasing.createSupplier({ name: 'Haji Traders', phone: '0300-7778888' });
      expect(supplier).toMatchObject({ name: 'Haji Traders', phone: '0300-7778888', payable: 0 });

      const made = await purchasing.createPurchase({
        clientId: 'pur-1', supplierId: supplier.id,
        items: [{ productId: tea, quantity: 10, unitCost: rs(120) }],
        paid: rs(1000), paymentMethod: 'CASH',
      });
      expect(made).toMatchObject({ subtotal: rs(1200), discount: 0, total: rs(1200), paid: rs(1000), credit: rs(200) });
      expect(await onHand(tea)).toBe(48 + 10);
      expect((await api('GET', `/products/${tea}`, owner)).json().costPrice).toBe(rs(120));

      const afterPurchase = await purchasing.supplier(supplier.id);
      expect(afterPurchase.payable).toBe(rs(200));

      const paid = await purchasing.pay(supplier.id, { amount: rs(200), method: 'CASH' });
      expect(paid.payable).toBe(0);

      const ledger = await purchasing.ledger(supplier.id);
      expect(ledger.map((e) => [e.type, e.amount, e.balance])).toEqual([
        ['PURCHASE', rs(1200), rs(1200)],
        ['PAYMENT', -rs(1000), rs(200)],
        ['PAYMENT', -rs(200), 0],
      ]);
    });

    it('is not allowed for a cashier', async () => {
      const cashier = new Purchasing(transportFor(await ctx.as('cashier')));
      await expect(cashier.listSuppliers()).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    });

    it('will not take a second supplier with the same name, and refuses a payment bigger than the balance', async () => {
      const purchasing = new Purchasing(transportFor(manager));
      await purchasing.createSupplier({ name: 'Haji Traders' });
      await expect(purchasing.createSupplier({ name: 'Haji Traders' })).rejects.toMatchObject({ code: 'NAME_TAKEN' });
      const supplier = await purchasing.createSupplier({ name: 'Zero Balance Traders' });
      await expect(purchasing.pay(supplier.id, { amount: rs(1), method: 'CASH' })).rejects.toMatchObject({ code: 'PAYMENT_EXCEEDS_BALANCE' });
    });
  });

  it('adds stock that came in, and the phone shows the new number at once', async () => {
    const catalog = new Catalog(new HttpTransport({ baseUrl: 'http://shop.test', getToken: () => token, fetch: fetchOverApp as never, timeoutMs: 5_000 }), cache);
    const p = await catalog.receiveStock(sugar, 10.5);
    expect(p.onHand).toBe(30.5);
    expect(shop.product(sugar)?.onHand).toBe(30.5);
    expect(await onHand(sugar)).toBe(30.5);
  });

  it('changes the name, barcode and prices of an item, and the phone shows them at once', async () => {
    const catalog = new Catalog(new HttpTransport({ baseUrl: 'http://shop.test', getToken: () => token, fetch: fetchOverApp as never, timeoutMs: 5_000 }), cache);
    const made = await catalog.createProduct({ name: 'Pine', barcode: '88006703', unit: 'PACK', costPrice: rs(280), salePrice: rs(320), openingStock: 5 });
    const edited = await catalog.updateProduct(made.id, { name: 'Pine Gold', barcode: '88006704', salePrice: rs(330) });
    expect(edited).toMatchObject({ name: 'Pine Gold', barcode: '88006704', salePrice: rs(330), onHand: 5 });
    expect((await api('GET', `/products/${made.id}`, owner)).json()).toMatchObject({ name: 'Pine Gold', barcode: '88006704', salePrice: rs(330) });
    expect(cache.byBarcode('88006704')?.id).toBe(made.id);
    expect(cache.byBarcode('88006703')).toBeUndefined();
    const cleared = await catalog.updateProduct(made.id, { barcode: '' });
    expect(cleared.barcode).toBeUndefined();
    expect((await api('GET', `/products/${made.id}`, owner)).json().barcode).toBeUndefined();
  });

  it('will not give an item a barcode that another item has, but keeps its own', async () => {
    await api('POST', '/products', owner, { name: 'Other', barcode: '88006703', unit: 'PACK', costPrice: rs(1), salePrice: rs(2) });
    const mine = (await api('POST', '/products', owner, { name: 'Mine', barcode: '88006705', unit: 'PACK', costPrice: rs(1), salePrice: rs(2) })).json();
    const clash = await api('PATCH', `/products/${mine.id}`, owner, { barcode: '88006703' });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error).toBe('BARCODE_TAKEN');
    expect((await api('PATCH', `/products/${mine.id}`, owner, { barcode: '88006705', name: 'Mine 2' })).statusCode).toBe(200);
  });

  it('refuses a bad name or barcode, an empty change, a cashier and an unknown item', async () => {
    const mine = (await api('POST', '/products', owner, { name: 'Mine', unit: 'PACK', costPrice: rs(1), salePrice: rs(2) })).json();
    for (const bad of [{ name: '  ' }, { barcode: '12ab' }, {}]) {
      expect((await api('PATCH', `/products/${mine.id}`, owner, bad)).statusCode).toBe(400);
    }
    expect((await api('PATCH', `/products/${mine.id}`, await ctx.as('cashier'), { name: 'Hacked' })).statusCode).toBe(403);
    expect((await api('PATCH', '/products/00000000-0000-4000-8000-000000000000', owner, { name: 'X' })).statusCode).toBe(404);
  });

  it('a price typed in at the counter reaches the server as a discount, and both sides add up to the same bill', async () => {
    await shop.sell({ items: [{ productId: tea, quantity: 3, unitPrice: rs(140) }], payments: [{ method: 'CASH', amount: rs(420) }] });
    expect((await client.sync()).status).toBe('OK');
    expect(box.review()).toEqual([]);
    expect(await onHand(tea)).toBe(45);
    const sales = (await api('GET', '/sales', owner)).json();
    expect(JSON.stringify(sales)).toContain('42000');
  });
});
