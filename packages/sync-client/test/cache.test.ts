import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOYALTY_CONFIG } from '@retail-pos/core';
import { LocalCache, MemoryStore, type CustomerSnapshot, type OutboxOp, type ProductSnapshot, type PullResponse } from '../src';

const product = (id: string, onHand: number, extra: Partial<ProductSnapshot> = {}): ProductSnapshot => ({ id, name: `P-${id}`, unit: 'pcs', costPrice: 800, salePrice: 1000, onHand, ...extra });
const customer = (id: string, udhaarBalance: number, extra: Partial<CustomerSnapshot> = {}): CustomerSnapshot => ({ id, name: `C-${id}`, phone: '0300', udhaarBalance, points: 0, ...extra });
const pull = (p: Partial<PullResponse>): PullResponse => ({ cursor: '5', full: true, serverTime: '2026-11-11T10:00:00Z', products: [], customers: [], loyalty: DEFAULT_LOYALTY_CONFIG, ...p });
const op = (type: OutboxOp['type'], clientId: string, payload: Record<string, unknown>): OutboxOp => ({ type, clientId, payload, createdAt: '', attempts: 0, nextAttemptAt: '', state: 'PENDING' });

let store: MemoryStore;
let cache: LocalCache;
beforeEach(async () => {
  store = new MemoryStore();
  cache = await LocalCache.load(store);
});

describe('applyPull', () => {
  it('starts empty with no cursor', () => {
    expect(cache.cursor()).toBeUndefined();
    expect(cache.products()).toEqual([]);
  });

  it('a full pull replaces everything', async () => {
    await cache.applyPull(pull({ products: [product('a', 5), product('b', 3)], customers: [customer('c1', 0)] }));
    await cache.applyPull(pull({ cursor: '9', products: [product('b', 4)], customers: [] }));
    expect(cache.products().map((p) => p.id)).toEqual(['b']);
    expect(cache.customers()).toEqual([]);
    expect(cache.cursor()).toBe('9');
  });

  it('a partial pull updates only what it brings', async () => {
    await cache.applyPull(pull({ products: [product('a', 5), product('b', 3)], customers: [customer('c1', 100)] }));
    await cache.applyPull(pull({ full: false, cursor: '8', products: [product('b', 10, { salePrice: 1200 })], customers: [customer('c1', 50)] }));
    expect(cache.product('a')?.onHand).toBe(5);
    expect(cache.product('b')).toMatchObject({ onHand: 10, salePrice: 1200 });
    expect(cache.customer('c1')?.udhaarBalance).toBe(50);
    expect(cache.cursor()).toBe('8');
  });

  it('is remembered across restarts', async () => {
    await cache.applyPull(pull({ products: [product('a', 5)], loyalty: { ...DEFAULT_LOYALTY_CONFIG } }));
    const again = await LocalCache.load(store);
    expect(again.product('a')?.onHand).toBe(5);
    expect(again.cursor()).toBe('5');
    expect(again.lastSyncedAt()).toBe('2026-11-11T10:00:00Z');
  });

  it('forgetting the cursor makes the next pull a full one', async () => {
    await cache.applyPull(pull({}));
    await cache.resetCursor();
    expect(cache.cursor()).toBeUndefined();
  });

  it('survives garbage in the store', async () => {
    const bad = new MemoryStore();
    await bad.set('cache', '{{{');
    const c = await LocalCache.load(bad);
    expect(c.products()).toEqual([]);
  });
});

describe('what the cashier sees while bills are still waiting', () => {
  beforeEach(async () => {
    await cache.applyPull(pull({ products: [product('a', 10), product('b', 2)], customers: [customer('c1', 500, { creditLimit: 2000 })] }));
  });

  it('stock goes down by what is sold but not yet sent', () => {
    const waiting = [
      op('SALE', 'b1', { items: [{ productId: 'a', quantity: 3 }], payments: [] }),
      op('SALE', 'b2', { items: [{ productId: 'a', quantity: 1.5 }, { productId: 'b', quantity: 2 }], payments: [] }),
    ];
    expect(cache.productView('a', waiting)?.onHand).toBe(5.5);
    expect(cache.productView('b', waiting)?.onHand).toBe(0);
    expect(cache.productView('a', [])?.onHand).toBe(10);
  });

  it('does not lose a fraction to floating point', () => {
    const waiting = [0.1, 0.2].map((q, i) => op('SALE', `b${i}`, { items: [{ productId: 'a', quantity: q }], payments: [] }));
    expect(cache.productView('a', waiting)?.onHand).toBe(9.7);
  });

  it('returns of a waiting bill put the stock back (only lines marked restock)', () => {
    const waiting = [
      op('SALE', 'b1', { items: [{ productId: 'a', quantity: 4 }, { productId: 'b', quantity: 1 }], payments: [] }),
      op('SALE_RETURN', 'r1', { saleClientId: 'b1', items: [{ lineNo: 1, quantity: 1 }, { lineNo: 2, quantity: 1, restock: false }] }),
    ];
    expect(cache.productView('a', waiting)?.onHand).toBe(7);
    expect(cache.productView('b', waiting)?.onHand).toBe(1);
  });

  it('returns of a bill the server already has are not known here, so stock is left as the server says', () => {
    const waiting = [op('SALE_RETURN', 'r1', { saleClientId: 'old', items: [{ lineNo: 1, quantity: 1 }] })];
    expect(cache.productView('a', waiting)?.onHand).toBe(10);
  });

  it('udhaar grows by credit given and shrinks by payments taken', () => {
    const waiting = [
      op('SALE', 'b1', { customerId: 'c1', items: [], payments: [], creditAmount: 300 }),
      op('SALE', 'b2', { customerId: 'c2', items: [], payments: [], creditAmount: 999 }),
      op('CUSTOMER_PAYMENT', 'p1', { customerId: 'c1', amount: 100, method: 'CASH' }),
    ];
    expect(cache.customerView('c1', waiting)?.udhaarBalance).toBe(700);
    expect(cache.customerView('c1', [])?.udhaarBalance).toBe(500);
  });

  it('knows nothing about products or customers it never pulled', () => {
    expect(cache.productView('zzz', [])).toBeUndefined();
    expect(cache.customerView('zzz', [])).toBeUndefined();
  });

  it('finds a product by barcode and searches by name', async () => {
    await cache.applyPull(pull({ full: false, products: [product('c', 1, { barcode: '8964000', name: 'Surf Excel 1kg' })] }));
    expect(cache.byBarcode('8964000')?.id).toBe('c');
    expect(cache.byBarcode('nope')).toBeUndefined();
    expect(cache.search('surf').map((p) => p.id)).toEqual(['c']);
    expect(cache.search('  ')).toEqual([]);
  });
});
