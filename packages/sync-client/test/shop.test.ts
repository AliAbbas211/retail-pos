import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOYALTY_CONFIG } from '@retail-pos/core';
import { LocalCache, LocalShop, MemoryStore, Outbox, ShopError } from '../src';

let box: Outbox;
let cache: LocalCache;
let shop: LocalShop;
let n = 0;
const clock = { now: new Date('2026-11-11T10:00:00Z') };

async function code(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return e instanceof ShopError ? [e.code, ...e.details].join(':') : String(e);
  }
  return undefined;
}

beforeEach(async () => {
  n = 0;
  const store = new MemoryStore();
  box = await Outbox.load(store, () => clock.now);
  cache = await LocalCache.load(store);
  await cache.applyPull({
    cursor: '1',
    full: true,
    serverTime: '',
    loyalty: DEFAULT_LOYALTY_CONFIG,
    products: [
      { id: 'a', name: 'Atta 10kg', unit: 'bag', costPrice: 1800, salePrice: 2000, onHand: 10 },
      { id: 'b', name: 'Oil 1L', unit: 'pcs', costPrice: 500, salePrice: 600, onHand: 1 },
    ],
    customers: [{ id: 'c1', name: 'Ali', phone: '0300', udhaarBalance: 1000, points: 0, creditLimit: 3000 }],
  });
  shop = new LocalShop(cache, box, { newId: () => `id-${++n}`, now: () => clock.now });
});

describe('quote', () => {
  it('works out the bill from the prices on the phone', () => {
    const q = shop.quote({ items: [{ productId: 'a', quantity: 2 }, { productId: 'b', quantity: 1 }] });
    expect(q.netTotal).toBe(4600);
    expect(q.lines).toHaveLength(2);
  });

  it('applies discounts the way the server does', () => {
    const q = shop.quote({ items: [{ productId: 'a', quantity: 1, discount: { type: 'percent', value: 10 } }], billDiscount: { type: 'fixed', value: 100 } });
    expect(q.netTotal).toBe(1700);
  });

  it('sells at a lower price typed in at the counter: the cut shows as a discount on the line, and follows the quantity', () => {
    expect(shop.quote({ items: [{ productId: 'a', quantity: 1, unitPrice: 1900 }] }).netTotal).toBe(1900);
    const q = shop.quote({ items: [{ productId: 'a', quantity: 3, unitPrice: 1900 }] });
    expect(q.netTotal).toBe(5700);
    expect(q.lines[0]).toMatchObject({ unitPrice: 2000, discountAmount: 300, net: 5700 });
  });

  it('works out the cut for a loose quantity (1.5 kg) to the nearest paisa', () => {
    const q = shop.quote({ items: [{ productId: 'a', quantity: 1.5, unitPrice: 1999 }] });
    expect(q.netTotal).toBe(2998); // the cut 1.5 paisa rounds to 2
  });

  it('refuses a price above the shelf price, or zero, or not a whole number of paisa', () => {
    expect(() => shop.quote({ items: [{ productId: 'a', quantity: 1, unitPrice: 2001 }] })).toThrow('PRICE_ABOVE_LIST');
    expect(() => shop.quote({ items: [{ productId: 'a', quantity: 1, unitPrice: 0 }] })).toThrow('PRICE_INVALID');
    expect(() => shop.quote({ items: [{ productId: 'a', quantity: 1, unitPrice: 19.5 }] })).toThrow('PRICE_INVALID');
  });

  it('a price equal to the shelf price changes nothing', () => {
    expect(shop.quote({ items: [{ productId: 'a', quantity: 2, unitPrice: 2000 }] }).netTotal).toBe(4000);
  });

  it('refuses an empty cart and a product it does not know', () => {
    expect(() => shop.quote({ items: [] })).toThrow('EMPTY_CART');
    expect(() => shop.quote({ items: [{ productId: 'zzz', quantity: 1 }] })).toThrow('PRODUCT_NOT_FOUND');
  });

  it('refuses a quantity that is not above zero', () => {
    expect(() => shop.quote({ items: [{ productId: 'a', quantity: 0 }] })).toThrow('QUANTITY_INVALID');
    expect(() => shop.quote({ items: [{ productId: 'a', quantity: NaN }] })).toThrow('QUANTITY_INVALID');
  });

  it('warns (does not block) when the phone thinks there is not enough stock', async () => {
    const q = shop.quote({ items: [{ productId: 'b', quantity: 3 }] });
    expect(q.stockWarnings).toEqual([{ productId: 'b', onHand: 1, wanted: 3 }]);
    await shop.sell({ items: [{ productId: 'b', quantity: 3 }], payments: [{ method: 'CASH', amount: 1800 }] });
    expect(box.pending()).toHaveLength(1);
  });

  it('counts bills already waiting when warning about stock', async () => {
    await shop.sell({ items: [{ productId: 'a', quantity: 8 }], payments: [{ method: 'CASH', amount: 16000 }] });
    expect(shop.quote({ items: [{ productId: 'a', quantity: 3 }] }).stockWarnings).toEqual([{ productId: 'a', onHand: 2, wanted: 3 }]);
  });
});

describe('a cashier phone has no cost prices', () => {
  it('still works out and queues the bill', async () => {
    await cache.applyPull({
      cursor: '2',
      full: false,
      serverTime: '',
      loyalty: DEFAULT_LOYALTY_CONFIG,
      products: [{ id: 'nc', name: 'No cost', unit: 'pcs', salePrice: 700, onHand: 5 }],
      customers: [],
    });
    const q = shop.quote({ items: [{ productId: 'nc', quantity: 2 }] });
    expect(q.netTotal).toBe(1400);
    expect(q.warnings).toEqual([]);
    await shop.sell({ items: [{ productId: 'nc', quantity: 2 }], payments: [{ method: 'CASH', amount: 1400 }] });
    expect(box.pending()).toHaveLength(1);
  });
});

describe('sell', () => {
  it('puts the bill in the queue exactly as the server expects it', async () => {
    const r = await shop.sell({
      items: [{ productId: 'a', quantity: 2, discount: { type: 'percent', value: 10 } }],
      billDiscount: { type: 'fixed', value: 100 },
      payments: [{ method: 'CASH', amount: 3500 }],
    });
    expect(r.clientId).toBe('id-1');
    expect(r.quote.netTotal).toBe(3500);
    expect(box.pending()).toHaveLength(1);
    expect(box.pending()[0]).toMatchObject({
      type: 'SALE',
      clientId: 'id-1',
      payload: {
        items: [{ productId: 'a', quantity: 2, discount: { type: 'percent', value: 10 } }],
        billDiscount: { type: 'fixed', value: 100 },
        payments: [{ method: 'CASH', amount: 3500 }],
        creditAmount: 0,
        soldAt: '2026-11-11T10:00:00.000Z',
      },
    });
    expect(box.pending()[0]?.payload).not.toHaveProperty('customerId');
  });

  it('payments plus credit must equal the bill', async () => {
    expect(await code(shop.sell({ items: [{ productId: 'a', quantity: 1 }], payments: [{ method: 'CASH', amount: 1999 }] }))).toBe('PAYMENT_MISMATCH');
    expect(await code(shop.sell({ items: [{ productId: 'a', quantity: 1 }], payments: [{ method: 'CASH', amount: 2001 }] }))).toBe('PAYMENT_MISMATCH');
    expect(box.pending()).toEqual([]);
  });

  it('refuses payments that are not whole paisa or not above zero', async () => {
    expect(await code(shop.sell({ items: [{ productId: 'a', quantity: 1 }], payments: [{ method: 'CASH', amount: 2000.5 }] }))).toBe('PAYMENT_INVALID');
    expect(await code(shop.sell({ items: [{ productId: 'a', quantity: 1 }], payments: [{ method: 'CASH', amount: 0 }, { method: 'CARD', amount: 2000 }] }))).toBe('PAYMENT_INVALID');
  });

  it('udhaar needs a customer', async () => {
    expect(await code(shop.sell({ items: [{ productId: 'a', quantity: 1 }], payments: [], creditAmount: 2000 }))).toBe('CUSTOMER_REQUIRED');
  });

  it('udhaar sale: customer and credit go in the bill', async () => {
    await shop.sell({ items: [{ productId: 'a', quantity: 1 }], customerId: 'c1', payments: [{ method: 'CASH', amount: 500 }], creditAmount: 1500 });
    expect(box.pending()[0]?.payload).toMatchObject({ customerId: 'c1', creditAmount: 1500 });
    expect(shop.customer('c1')?.udhaarBalance).toBe(2500);
  });

  it('stops credit that would go over the customer limit, as far as the phone can tell', async () => {
    expect(await code(shop.sell({ items: [{ productId: 'a', quantity: 2 }], customerId: 'c1', payments: [], creditAmount: 4000 }))).toBe('CREDIT_LIMIT_EXCEEDED');
    expect(box.pending()).toEqual([]);
  });

  it('counts udhaar already given offline when checking the limit', async () => {
    await shop.sell({ items: [{ productId: 'a', quantity: 1 }], customerId: 'c1', payments: [], creditAmount: 2000 });
    expect(await code(shop.sell({ items: [{ productId: 'a', quantity: 1 }], customerId: 'c1', payments: [], creditAmount: 2000 }))).toBe('CREDIT_LIMIT_EXCEEDED');
  });

  it('refuses an unknown customer', async () => {
    expect(await code(shop.sell({ items: [{ productId: 'a', quantity: 1 }], customerId: 'zzz', payments: [{ method: 'CASH', amount: 2000 }] }))).toBe('CUSTOMER_NOT_FOUND');
  });

  it('no loyalty points can be spent offline (the balance may be out of date)', async () => {
    expect(await code(shop.sell({ items: [{ productId: 'a', quantity: 1 }], customerId: 'c1', redeemPoints: 10, payments: [{ method: 'CASH', amount: 2000 }] } as never))).toBe('REDEEM_OFFLINE');
  });

  it('each bill gets its own id', async () => {
    const a = await shop.sell({ items: [{ productId: 'b', quantity: 1 }], payments: [{ method: 'CASH', amount: 600 }] });
    const b = await shop.sell({ items: [{ productId: 'b', quantity: 1 }], payments: [{ method: 'CASH', amount: 600 }] });
    expect(a.clientId).not.toBe(b.clientId);
  });

  it('shows the lower stock straight away', async () => {
    await shop.sell({ items: [{ productId: 'a', quantity: 4 }], payments: [{ method: 'CASH', amount: 8000 }] });
    expect(shop.product('a')?.onHand).toBe(6);
  });
});

describe('payments, kharcha and returns', () => {
  it('takes an udhaar payment', async () => {
    await shop.recordPayment({ customerId: 'c1', amount: 400, method: 'CASH' });
    expect(box.pending()[0]).toMatchObject({ type: 'CUSTOMER_PAYMENT', payload: { customerId: 'c1', amount: 400, method: 'CASH' } });
    expect(shop.customer('c1')?.udhaarBalance).toBe(600);
  });

  it('refuses a payment above what is owed, for an unknown customer, or an amount that is not valid', async () => {
    expect(await code(shop.recordPayment({ customerId: 'c1', amount: 1001, method: 'CASH' }))).toBe('PAYMENT_EXCEEDS_UDHAAR');
    expect(await code(shop.recordPayment({ customerId: 'zzz', amount: 1, method: 'CASH' }))).toBe('CUSTOMER_NOT_FOUND');
    expect(await code(shop.recordPayment({ customerId: 'c1', amount: 0, method: 'CASH' }))).toBe('AMOUNT_INVALID');
    expect(await code(shop.recordPayment({ customerId: 'c1', amount: 1.5, method: 'CASH' }))).toBe('AMOUNT_INVALID');
  });

  it('records kharcha', async () => {
    await shop.recordExpense({ amount: 250, category: 'Chai', note: 'staff' });
    expect(box.pending()[0]).toMatchObject({ type: 'CASH_ENTRY', payload: { kind: 'EXPENSE', amount: 250, category: 'Chai', note: 'staff', method: 'CASH' } });
    expect(await code(shop.recordExpense({ amount: 0 }))).toBe('AMOUNT_INVALID');
  });

  it('returns part of a bill that is still waiting to be sent', async () => {
    const bill = await shop.sell({ items: [{ productId: 'a', quantity: 2 }, { productId: 'b', quantity: 1 }], payments: [{ method: 'CASH', amount: 4600 }] });
    await shop.recordReturn({ saleClientId: bill.clientId, items: [{ lineNo: 2, quantity: 1 }], refundMethod: 'CASH', reason: 'kharab' });
    expect(box.pending()[1]).toMatchObject({ type: 'SALE_RETURN', payload: { saleClientId: bill.clientId, items: [{ lineNo: 2, quantity: 1 }], refundMethod: 'CASH', reason: 'kharab' } });
  });

  it('cannot return more than was sold on a waiting bill, nor the same line twice', async () => {
    const bill = await shop.sell({ items: [{ productId: 'a', quantity: 2 }], payments: [{ method: 'CASH', amount: 4000 }] });
    expect(await code(shop.recordReturn({ saleClientId: bill.clientId, items: [{ lineNo: 1, quantity: 3 }] }))).toBe('RETURN_TOO_MANY:1');
    expect(await code(shop.recordReturn({ saleClientId: bill.clientId, items: [{ lineNo: 5, quantity: 1 }] }))).toBe('LINE_INVALID');
    await shop.recordReturn({ saleClientId: bill.clientId, items: [{ lineNo: 1, quantity: 1.5 }] });
    expect(await code(shop.recordReturn({ saleClientId: bill.clientId, items: [{ lineNo: 1, quantity: 1 }] }))).toBe('RETURN_TOO_MANY:1');
  });

  it('a return of a bill that is no longer on the phone is sent as is; the server judges it', async () => {
    await shop.recordReturn({ saleClientId: 'old-bill', items: [{ lineNo: 1, quantity: 1 }] });
    expect(box.pending()[0]?.type).toBe('SALE_RETURN');
  });

  it('refuses a return with nothing in it', async () => {
    expect(await code(shop.recordReturn({ saleClientId: 'x', items: [] }))).toBe('EMPTY_RETURN');
  });
});

describe('sell with a price typed at the counter', () => {
  it('sends the cut to the server as a fixed discount on the line, so the server prices it the same way', async () => {
    await shop.sell({ items: [{ productId: 'a', quantity: 3, unitPrice: 1900 }], payments: [{ method: 'CASH', amount: 5700 }] });
    const op = box.pending()[0];
    expect(op?.payload).toMatchObject({ items: [{ productId: 'a', quantity: 3, discount: { type: 'fixed', value: 300 } }] });
    expect(JSON.stringify(op?.payload)).not.toContain('unitPrice');
  });
});
