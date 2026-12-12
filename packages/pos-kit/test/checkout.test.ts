import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LOYALTY_CONFIG } from '@retail-pos/core';
import { LocalCache, LocalShop, MemoryStore, Outbox } from '@retail-pos/sync-client';
import { DEFAULT_SHOP_PROFILE, buildReceipt, loadShopProfile, saveShopProfile } from '../src';

let shop: LocalShop;
let store: MemoryStore;
beforeEach(async () => {
  store = new MemoryStore();
  const box = await Outbox.load(store);
  const cache = await LocalCache.load(store);
  await cache.applyPull({
    cursor: '1',
    full: true,
    serverTime: '',
    loyalty: DEFAULT_LOYALTY_CONFIG,
    products: [
      { id: 'a', name: 'Atta 10kg', unit: 'bag', costPrice: 1800, salePrice: 2000, onHand: 10 },
      { id: 'b', name: 'Oil 1L', unit: 'pcs', costPrice: 500, salePrice: 600, onHand: 10 },
    ],
    customers: [{ id: 'c1', name: 'Ali', phone: '0300', udhaarBalance: 1000, points: 0 }],
  });
  let n = 0;
  shop = new LocalShop(cache, box, { newId: () => `id-${++n}`, now: () => new Date('2026-11-11T10:00:00Z') });
});

describe('buildReceipt', () => {
  it('turns a sold bill into a receipt', async () => {
    const input = { items: [{ productId: 'a', quantity: 2, discount: { type: 'percent' as const, value: 10 } }, { productId: 'b', quantity: 1 }], billDiscount: { type: 'fixed' as const, value: 100 }, customerId: 'c1', payments: [{ method: 'CASH' as const, amount: 3600 }], creditAmount: 500 };
    const sold = await shop.sell(input);
    const r = buildReceipt({ profile: { ...DEFAULT_SHOP_PROFILE, shopName: 'Madina Store' }, cashier: 'Ali', clientId: sold.clientId, soldAt: '2026-11-11T10:00:00Z', quote: sold.quote, customerName: 'Kamran', payments: input.payments, credit: 500, udhaarAfter: shop.customer('c1')?.udhaarBalance });
    expect(r).toMatchObject({
      shopName: 'Madina Store',
      clientId: 'id-1',
      cashier: 'Ali',
      customerName: 'Kamran',
      subtotal: 4600,
      netTotal: 4100,
      discountTotal: 500,
      credit: 500,
      udhaarAfter: 1500,
      lines: [{ name: 'Atta 10kg', quantity: 2, unitPrice: 2000, net: 3600 }, { name: 'Oil 1L', quantity: 1, unitPrice: 600, net: 600 }],
    });
    expect(r.receiptNo).toBeUndefined();
  });

  it('carries the customer phone number when one is given, for WhatsApp sharing', async () => {
    const sold = await shop.sell({ items: [{ productId: 'b', quantity: 1 }], payments: [{ method: 'CASH', amount: 600 }], customerId: 'c1' });
    const r = buildReceipt({ profile: DEFAULT_SHOP_PROFILE, cashier: 'x', clientId: sold.clientId, soldAt: '', quote: sold.quote, customerName: 'Ali', customerPhone: '0300-1111111', payments: [{ method: 'CASH', amount: 600 }], credit: 0 });
    expect(r.customerPhone).toBe('0300-1111111');
  });

  it('leaves out customerPhone when there is no customer', async () => {
    const sold = await shop.sell({ items: [{ productId: 'b', quantity: 1 }], payments: [{ method: 'CASH', amount: 600 }] });
    const r = buildReceipt({ profile: DEFAULT_SHOP_PROFILE, cashier: 'x', clientId: sold.clientId, soldAt: '', quote: sold.quote, payments: [{ method: 'CASH', amount: 600 }], credit: 0 });
    expect(r).not.toHaveProperty('customerPhone');
  });

  it('leaves out loyalty figures on an ordinary bill (nothing redeemed, offline earning is invisible until it syncs)', async () => {
    const sold = await shop.sell({ items: [{ productId: 'b', quantity: 1 }], payments: [{ method: 'CASH', amount: 600 }], customerId: 'c1' });
    const r = buildReceipt({ profile: DEFAULT_SHOP_PROFILE, cashier: 'x', clientId: sold.clientId, soldAt: '', quote: sold.quote, payments: [{ method: 'CASH', amount: 600 }], credit: 0 });
    expect(r).not.toHaveProperty('loyaltyRedeemed');
    expect(r).not.toHaveProperty('loyaltyEarned');
  });

  it('prints the server-confirmed loyalty figures when a redeem sale passes them, instead of the quote\'s own (which never saw the real balance), and takes the redeemed amount off the printed total without touching the merchandise discount', async () => {
    const sold = await shop.sell({ items: [{ productId: 'b', quantity: 1 }], payments: [{ method: 'CASH', amount: 600 }], customerId: 'c1' });
    const r = buildReceipt({ profile: DEFAULT_SHOP_PROFILE, cashier: 'x', clientId: sold.clientId, soldAt: '', quote: sold.quote, payments: [{ method: 'CASH', amount: 600 }], credit: 0, loyalty: { redeemed: 10, redeemedAmount: 1000, earned: 0 } });
    expect(r).toMatchObject({ loyaltyRedeemed: 10, loyaltyRedeemedAmount: 1000, netTotal: 600 - 1000, discountTotal: 0 });
    expect(r).not.toHaveProperty('loyaltyEarned');
  });

  it('carries the server bill number when there is one', async () => {
    const sold = await shop.sell({ items: [{ productId: 'b', quantity: 1 }], payments: [{ method: 'CASH', amount: 600 }] });
    expect(buildReceipt({ profile: DEFAULT_SHOP_PROFILE, cashier: 'x', clientId: sold.clientId, soldAt: '', quote: sold.quote, payments: [{ method: 'CASH', amount: 600 }], credit: 0, receiptNo: '000042' }).receiptNo).toBe('000042');
  });

  it('copies address, phone and footer from the shop profile and leaves out what is empty', async () => {
    const sold = await shop.sell({ items: [{ productId: 'b', quantity: 1 }], payments: [{ method: 'CASH', amount: 600 }] });
    const r = buildReceipt({ profile: { shopName: 'S', address: 'Gulshan', phone: '', footer: 'Shukriya', paperWidth: 32 }, cashier: 'x', clientId: 'k', soldAt: '', quote: sold.quote, payments: [], credit: 0 });
    expect(r).toMatchObject({ address: 'Gulshan', footer: 'Shukriya' });
    expect(r).not.toHaveProperty('phone');
    expect(r).not.toHaveProperty('customerName');
  });
});

describe('shop profile', () => {
  it('has a default so the first receipt is never blank', async () => {
    expect((await loadShopProfile(store)).shopName.length).toBeGreaterThan(0);
  });
  it('defaults the receipt paper width to 32 (58mm), the commonest thermal printer', async () => {
    expect((await loadShopProfile(store)).paperWidth).toBe(32);
    expect(DEFAULT_SHOP_PROFILE.paperWidth).toBe(32);
  });
  it('is saved and loaded; a damaged file gives the default', async () => {
    await saveShopProfile(store, { shopName: 'Madina', address: 'G7', phone: '0300', footer: 'Thanks', paperWidth: 48 });
    expect(await loadShopProfile(store)).toEqual({ shopName: 'Madina', address: 'G7', phone: '0300', footer: 'Thanks', paperWidth: 48 });
    await store.set('shop-profile', '{{{');
    expect(await loadShopProfile(store)).toEqual(DEFAULT_SHOP_PROFILE);
  });
  it('trims, and falls back to the default name when the name is left empty', async () => {
    await saveShopProfile(store, { shopName: '   ', address: ' G7 ', phone: '', footer: '', paperWidth: 32 });
    const p = await loadShopProfile(store);
    expect(p.shopName).toBe(DEFAULT_SHOP_PROFILE.shopName);
    expect(p.address).toBe('G7');
  });
  it('falls back to 32 for a paper width that is not one of the known sizes', async () => {
    await saveShopProfile(store, { shopName: 'X', address: '', phone: '', footer: '', paperWidth: 999 as never });
    expect((await loadShopProfile(store)).paperWidth).toBe(32);
    await store.set('shop-profile', JSON.stringify({ shopName: 'X' }));
    expect((await loadShopProfile(store)).paperWidth).toBe(32);
  });
  it('accepts 42 and 48 (80mm printers) as well as 32', async () => {
    await saveShopProfile(store, { shopName: 'X', address: '', phone: '', footer: '', paperWidth: 42 });
    expect((await loadShopProfile(store)).paperWidth).toBe(42);
  });

  it('a store.get that never resolves falls back to the default profile after a timeout instead of hanging app startup forever', async () => {
    // loadShopProfile runs inside createCore()'s Promise.all alongside Session/Outbox/LocalCache loading
    // -- a hung read here, most likely on a brand new device's very first read of this key, used to block
    // the whole app's startup forever with nothing in the logs. Since a shop always has a safe default,
    // this is handled by falling back rather than failing the whole startup over a missing profile.
    vi.useFakeTimers();
    try {
      vi.spyOn(store, 'get').mockImplementation(() => new Promise(() => {}));
      const settled = loadShopProfile(store);
      await vi.advanceTimersByTimeAsync(8000);
      await expect(settled).resolves.toEqual(DEFAULT_SHOP_PROFILE);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('buildReceipt tendered cash', () => {
  const profile = { shopName: 'Shop', address: '', phone: '', footer: '', paperWidth: 32 as const };
  const quote = { lines: [{ name: 'Tea', quantity: 1, unitPrice: 15000, net: 15000 }], subtotal: 15000, netTotal: 15000 } as never;
  it('carries the cash handed over and the change onto the receipt', () => {
    const r = buildReceipt({ profile, cashier: 'A', clientId: 'c1', soldAt: '2026-11-11T10:00:00Z', quote, payments: [{ method: 'CASH', amount: 15000 }], credit: 0, tendered: 50000, change: 35000 });
    expect(r.tendered).toBe(50000);
    expect(r.change).toBe(35000);
  });
  it('leaves them out when there is no change', () => {
    const r = buildReceipt({ profile, cashier: 'A', clientId: 'c1', soldAt: '2026-11-11T10:00:00Z', quote, payments: [{ method: 'CASH', amount: 15000 }], credit: 0, tendered: 15000, change: 0 });
    expect(r.tendered).toBeUndefined();
    expect(r.change).toBeUndefined();
  });
});
