import { beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('storage: bucketed, not one giant blob', () => {
  // A single phone can accumulate thousands of products/customers over months of real use. Storing
  // everything as one JSON blob meant any save re-serialized the WHOLE dataset, which on a full resync
  // (e.g. a cashier's phone switching branches) could block the JS thread for minutes -- looking exactly
  // like a crash. These tests guard the fix: a normal save only touches what actually changed, a full
  // resync is still correct but spreads the work (and a damaged bucket never takes down the rest).

  it('an incremental pull only writes the buckets whose products actually changed', async () => {
    await cache.applyPull(pull({ products: [product('a', 5), product('zzz-far-away-id', 3)] }));
    const setSpy = vi.spyOn(store, 'set');
    await cache.applyPull(pull({ full: false, cursor: '9', products: [product('a', 6)] }));
    const writtenProductKeys = setSpy.mock.calls.map(([key]) => key).filter((k) => k.startsWith('cache:p:'));
    // Only the bucket 'a' lives in was rewritten -- not every bucket, and not 'zzz-far-away-id''s bucket.
    expect(writtenProductKeys.length).toBeLessThanOrEqual(1);
  });

  it('a full pull replaces everything and is still correct even though every bucket is touched', async () => {
    const many = Array.from({ length: 200 }, (_, i) => product(`p${i}`, i));
    await cache.applyPull(pull({ products: many }));
    expect(cache.products()).toHaveLength(200);
    expect(cache.product('p0')?.onHand).toBe(0);
    expect(cache.product('p150')?.onHand).toBe(150);

    const again = await LocalCache.load(store);
    expect(again.products()).toHaveLength(200);
    expect(again.product('p199')?.onHand).toBe(199);
  });

  it('upsertProduct and upsertCustomer survive a restart even as the very first save ever made', async () => {
    const fresh = new MemoryStore();
    const c = await LocalCache.load(fresh);
    await c.upsertProduct(product('new-item', 2));
    await c.upsertCustomer(customer('new-cust', 0));
    const reloaded = await LocalCache.load(fresh);
    expect(reloaded.product('new-item')?.onHand).toBe(2);
    expect(reloaded.customer('new-cust')).toBeDefined();
  });

  it('migrates an existing phone from the old single-blob format without losing anything', async () => {
    const legacyStore = new MemoryStore();
    const legacyData = {
      cursor: '42',
      lastSyncedAt: '2026-01-01T00:00:00Z',
      products: { a: product('a', 7), b: product('b', 1) },
      customers: { c1: customer('c1', 300) },
      loyalty: DEFAULT_LOYALTY_CONFIG,
    };
    await legacyStore.set('cache', JSON.stringify(legacyData));

    const migrated = await LocalCache.load(legacyStore);
    expect(migrated.product('a')?.onHand).toBe(7);
    expect(migrated.customer('c1')?.udhaarBalance).toBe(300);
    expect(migrated.cursor()).toBe('42');
    // The old blob is retired so it is never re-read (and never re-migrated) again.
    expect(await legacyStore.get('cache')).toBe('');

    const again = await LocalCache.load(legacyStore);
    expect(again.product('a')?.onHand).toBe(7);
    expect(again.customer('c1')?.udhaarBalance).toBe(300);
  });

  it('a store.set that never resolves fails the save after a timeout instead of hanging forever', async () => {
    // A native storage call can, rarely, hang forever with no error (seen on a real phone: sync got stuck
    // mid-save and never recovered). Before this fix there was nothing to stop that one hung call from
    // blocking sync -- and so the sync spinner -- for good.
    vi.useFakeTimers();
    try {
      const hanging = new MemoryStore();
      const realSet = hanging.set.bind(hanging);
      vi.spyOn(hanging, 'set').mockImplementation((key, value) => (key === 'cache:meta' ? new Promise<void>(() => {}) : realSet(key, value)));

      const stuck = LocalCache.load(hanging).then((c) => c.applyPull(pull({ products: [product('a', 5)] })));
      const settled = stuck.then(
        () => 'resolved' as const,
        () => 'rejected' as const,
      );
      await vi.advanceTimersByTimeAsync(8000);
      await expect(settled).resolves.toBe('rejected');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a damaged bucket is skipped without losing the other buckets', async () => {
    // Enough products, spread across ids, that they land in more than one of the 16 buckets.
    const many = Array.from({ length: 30 }, (_, i) => product(`item-${i}`, i));
    await cache.applyPull(pull({ products: many }));

    // Corrupt one non-empty bucket directly in the store, as if a write had been interrupted.
    let nonEmptyBuckets = 0;
    let bucketToCorrupt = -1;
    for (let b = 0; b < 16; b++) {
      const raw = await store.get(`cache:p:${b}`);
      if (raw && raw !== '{}') {
        nonEmptyBuckets++;
        if (bucketToCorrupt === -1) bucketToCorrupt = b;
      }
    }
    expect(nonEmptyBuckets).toBeGreaterThan(1); // otherwise this test would not prove anything
    await store.set(`cache:p:${bucketToCorrupt}`, '{not json');

    const reloaded = await LocalCache.load(store);
    // The damaged bucket comes back empty, but every other bucket still loads fine -- the whole
    // dataset is not wiped out by one damaged bucket, and most products survive.
    expect(reloaded.products().length).toBeGreaterThan(0);
    expect(reloaded.products().length).toBeLessThan(30);
  });
});
