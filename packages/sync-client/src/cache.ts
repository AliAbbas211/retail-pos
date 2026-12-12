import { DEFAULT_LOYALTY_CONFIG, type LoyaltyConfig } from '@retail-pos/core';
import type { CustomerSnapshot, KeyValueStore, OutboxOp, ProductSnapshot, PullResponse } from './types';

/** The old, single-blob storage format this replaces (kept only so an existing phone's data can be migrated once). */
const LEGACY_KEY = 'cache';
const META_KEY = 'cache:meta';

/**
 * Products and customers are split across a fixed number of buckets, each its own storage key, instead
 * of one giant blob. A single phone can accumulate thousands of products/customers over months of real
 * use; re-serializing ALL of them on every save (the old design) meant a full resync -- e.g. right after
 * a cashier's phone switches branches -- could block the JS thread with one multi-megabyte
 * `JSON.stringify` for minutes on a low-end phone. That looks exactly like a crash (nothing responds, no
 * error, no log) but is really just one huge synchronous call with nowhere to breathe.
 *
 * Bucketing fixes this two ways: (1) a normal incremental pull or a single `upsertProduct` only ever
 * touches the one or two buckets its ids land in, so day-to-day saves stay small and fast regardless of
 * total history size; (2) even a full resync, which does touch every bucket, does so as many small
 * `JSON.stringify` calls with a yield back to the event loop between each one, so the app stays visibly
 * responsive (and a crash/alert, if one happens, actually gets a chance to show) instead of freezing
 * solid for however long the whole dataset takes.
 */
const BUCKETS = 16;

function bucketOf(id: string, buckets: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % buckets;
}
const productKey = (b: number) => `cache:p:${b}`;
const customerKey = (b: number) => `cache:c:${b}`;

/** Gives the event loop (and so the UI, touch handling, and any crash alert) a chance to run between buckets. */
const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * A single phone's native key-value storage (SQLite on Android) can, rarely, hang on one call forever --
 * no error, no resolve, nothing in the logs. Every save and load in this file used to `await` the store
 * directly, so that one hung call stopped sync (or even app startup) dead for good: the sync spinner never
 * clears, every later sync piles up behind the same stuck promise, and the screen is stuck with nothing
 * ever moving. This wraps every store call with a timeout so a hang surfaces as one failed sync (offline,
 * retried next minute) instead of as a permanently stuck app.
 */
const STORE_OP_TIMEOUT_MS = 8000;
class StoreTimeoutError extends Error {
  constructor(op: string, key: string) {
    super(`KeyValueStore.${op}(${key}) did not resolve within ${STORE_OP_TIMEOUT_MS}ms`);
    this.name = 'StoreTimeoutError';
  }
}
function withStoreTimeout<T>(promise: Promise<T>, op: string, key: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new StoreTimeoutError(op, key)), STORE_OP_TIMEOUT_MS);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e as Error);
      },
    );
  });
}
const timedGet = (store: KeyValueStore, key: string) => withStoreTimeout(store.get(key), 'get', key);
const timedSet = (store: KeyValueStore, key: string, value: string) => withStoreTimeout(store.set(key, value), 'set', key);

const emptyBuckets = <T>(n: number): Record<string, T>[] => Array.from({ length: n }, () => ({}) as Record<string, T>);

// TEMPORARY DIAGNOSTIC: see the matching comment in apps/pos/src/lib/app-state.tsx. This is the exact code
// the original (incorrect, or at least incomplete) freeze theory pointed at, so it gets the most detail.
const bc = (msg: string) => {
  // eslint-disable-next-line no-console
  console.log(`[BC ${new Date().toISOString()}] ${msg}`);
};

interface Meta {
  cursor?: string;
  lastSyncedAt?: string;
  loyalty: LoyaltyConfig;
}

interface SaleLineOf {
  productId: string;
  quantity: number;
}
const milli = (q: number) => Math.round(q * 1000);
const unmilli = (m: number) => m / 1000;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const linesOf = (op: OutboxOp): SaleLineOf[] => {
  const items = op.payload.items;
  if (!Array.isArray(items)) return [];
  return items
    .filter((i): i is { productId: string; quantity: number } => !!i && typeof i.productId === 'string')
    .map((i) => ({ productId: i.productId, quantity: num(i.quantity) }));
};

/**
 * What the phone knows about products and customers, as of the last pull. The "view" methods add what the cashier did since
 * (bills still waiting to be sent), so stock and udhaar on the screen are right even with no internet.
 */
export class LocalCache {
  /** Each entry is one bucket's id -> snapshot map; which bucket an id lives in is `bucketOf(id, BUCKETS)`. */
  private products_: Record<string, ProductSnapshot>[] = emptyBuckets(BUCKETS);
  private customers_: Record<string, CustomerSnapshot>[] = emptyBuckets(BUCKETS);
  private meta: Meta = { loyalty: DEFAULT_LOYALTY_CONFIG };
  private dirtyProductBuckets = new Set<number>();
  private dirtyCustomerBuckets = new Set<number>();
  private metaDirty = false;

  private constructor(private readonly store: KeyValueStore) {}

  static async load(store: KeyValueStore): Promise<LocalCache> {
    bc('cache.load: starting');
    const c = new LocalCache(store);
    const metaRaw = await timedGet(store, META_KEY);
    if (metaRaw) {
      bc('cache.load: meta key found, loading bucketed format');
      await c.loadBucketed(metaRaw);
    } else {
      bc('cache.load: no meta key, trying legacy/empty path');
      await c.loadLegacyOrEmpty();
    }
    bc('cache.load: done');
    return c;
  }

  private async loadBucketed(metaRaw: string): Promise<void> {
    try {
      const m = JSON.parse(metaRaw) as Partial<Meta>;
      this.meta = { cursor: m.cursor, lastSyncedAt: m.lastSyncedAt, loyalty: m.loyalty ?? DEFAULT_LOYALTY_CONFIG };
    } catch {
      // a damaged meta entry: keep defaults: the buckets below still load whatever they can
    }
    const [products, customers] = await Promise.all([
      Promise.all(Array.from({ length: BUCKETS }, (_, b) => timedGet(this.store, productKey(b)))),
      Promise.all(Array.from({ length: BUCKETS }, (_, b) => timedGet(this.store, customerKey(b)))),
    ]);
    products.forEach((raw, b) => (this.products_[b] = parseBucket(raw)));
    customers.forEach((raw, b) => (this.customers_[b] = parseBucket(raw)));
  }

  /** A phone updating from the old single-blob format: read it once, redistribute into buckets, and retire it. */
  private async loadLegacyOrEmpty(): Promise<void> {
    const raw = await timedGet(this.store, LEGACY_KEY);
    if (!raw) {
      bc('cache.load: no legacy blob either, starting empty');
      return;
    }
    bc(`cache.load: legacy blob found, length=${raw.length} chars, JSON.parse starting`);
    try {
      const p = JSON.parse(raw) as Partial<{
        cursor: string;
        lastSyncedAt: string;
        products: Record<string, ProductSnapshot>;
        customers: Record<string, CustomerSnapshot>;
        loyalty: LoyaltyConfig;
      }>;
      bc('cache.load: legacy blob JSON.parse done');
      if (!p || typeof p !== 'object' || !p.products || !p.customers) return;
      bc(
        `cache.load: migrating legacy blob, products=${Object.keys(p.products).length} customers=${Object.keys(p.customers).length}`,
      );
      this.meta = { cursor: p.cursor, lastSyncedAt: p.lastSyncedAt, loyalty: p.loyalty ?? DEFAULT_LOYALTY_CONFIG };
      for (const [id, product] of Object.entries(p.products)) this.products_[bucketOf(id, BUCKETS)]![id] = product;
      for (const [id, customer] of Object.entries(p.customers)) this.customers_[bucketOf(id, BUCKETS)]![id] = customer;
      this.markAllDirty();
      bc('cache.load: legacy migration in-memory done, saving buckets');
      await this.save();
      await timedSet(this.store, LEGACY_KEY, ''); // retire the old blob now that everything lives in buckets
      bc('cache.load: legacy migration complete, old blob cleared');
    } catch {
      // a damaged legacy blob: start empty, same as the old behaviour
    }
  }

  private markAllDirty(): void {
    for (let b = 0; b < BUCKETS; b++) {
      this.dirtyProductBuckets.add(b);
      this.dirtyCustomerBuckets.add(b);
    }
    this.metaDirty = true;
  }

  private async save(): Promise<void> {
    bc(
      `cache.save: starting, dirty products=${this.dirtyProductBuckets.size} customers=${this.dirtyCustomerBuckets.size} metaDirty=${this.metaDirty}`,
    );
    if (this.metaDirty) {
      await timedSet(this.store, META_KEY, JSON.stringify(this.meta));
      this.metaDirty = false;
    }
    await this.persistDirty('products', this.dirtyProductBuckets, productKey, this.products_);
    await this.persistDirty('customers', this.dirtyCustomerBuckets, customerKey, this.customers_);
    bc('cache.save: done');
  }

  private async persistDirty<T>(
    label: string,
    dirty: Set<number>,
    keyOf: (b: number) => string,
    buckets: Record<string, T>[],
  ): Promise<void> {
    if (dirty.size === 0) return;
    for (const b of dirty) {
      const bucket = buckets[b]!;
      const size = Object.keys(bucket).length;
      bc(`cache.save: ${label} bucket ${b} stringify starting (${size} items)`);
      await timedSet(this.store, keyOf(b), JSON.stringify(bucket));
      bc(`cache.save: ${label} bucket ${b} stringify + store.set done`);
      await yieldToEventLoop();
    }
    dirty.clear();
  }

  cursor(): string | undefined {
    return this.meta.cursor;
  }
  lastSyncedAt(): string | undefined {
    return this.meta.lastSyncedAt;
  }
  loyalty(): LoyaltyConfig {
    return this.meta.loyalty;
  }
  products(): ProductSnapshot[] {
    return this.products_.flatMap((bucket) => Object.values(bucket));
  }
  customers(): CustomerSnapshot[] {
    return this.customers_.flatMap((bucket) => Object.values(bucket));
  }
  product(id: string): ProductSnapshot | undefined {
    return this.products_[bucketOf(id, BUCKETS)]![id];
  }
  customer(id: string): CustomerSnapshot | undefined {
    return this.customers_[bucketOf(id, BUCKETS)]![id];
  }

  async applyPull(p: PullResponse): Promise<void> {
    bc(`cache.applyPull: starting, full=${p.full} products=${p.products.length} customers=${p.customers.length}`);
    if (p.full) {
      this.products_ = emptyBuckets(BUCKETS);
      this.customers_ = emptyBuckets(BUCKETS);
      this.markAllDirty(); // a full replace touches every bucket, even ones that end up empty
    }
    for (const pr of p.products) {
      const b = bucketOf(pr.id, BUCKETS);
      this.products_[b]![pr.id] = pr;
      this.dirtyProductBuckets.add(b);
    }
    for (const cu of p.customers) {
      const b = bucketOf(cu.id, BUCKETS);
      this.customers_[b]![cu.id] = cu;
      this.dirtyCustomerBuckets.add(b);
    }
    this.meta = { ...this.meta, loyalty: p.loyalty, cursor: p.cursor, lastSyncedAt: p.serverTime };
    this.metaDirty = true;
    bc('cache.applyPull: in-memory buckets updated, calling save()');
    await this.save();
    bc('cache.applyPull: done');
  }

  /** An item the phone just created: usable at once, before the next sync brings it back. */
  async upsertProduct(p: ProductSnapshot): Promise<void> {
    const b = bucketOf(p.id, BUCKETS);
    this.products_[b]![p.id] = p;
    this.dirtyProductBuckets.add(b);
    // Writing the meta key is also what marks this store as "already in the new bucketed format" for
    // the next load() -- without it, a store whose very first save was an upsert (meta content
    // unchanged) would look identical to one never saved at all, and load() would wrongly fall back to
    // the legacy/empty path and lose exactly what was just saved.
    this.metaDirty = true;
    await this.save();
  }

  /** A customer the phone just added: usable at once (a credit bill, a payment), before the next sync brings it back. */
  async upsertCustomer(c: CustomerSnapshot): Promise<void> {
    const b = bucketOf(c.id, BUCKETS);
    this.customers_[b]![c.id] = c;
    this.dirtyCustomerBuckets.add(b);
    this.metaDirty = true; // see the comment in upsertProduct
    await this.save();
  }

  /** The server does not recognise our cursor: forget it, the next pull brings everything. */
  async resetCursor(): Promise<void> {
    this.meta = { ...this.meta, cursor: undefined };
    this.metaDirty = true;
    await this.save();
  }

  byBarcode(code: string): ProductSnapshot | undefined {
    return this.products().find((p) => p.barcode !== undefined && p.barcode === code);
  }

  search(text: string, limit = 30): ProductSnapshot[] {
    const q = text.trim().toLowerCase();
    if (!q) return [];
    return this.products()
      .filter((p) => p.name.toLowerCase().includes(q) || (p.barcode ?? '').includes(q))
      .slice(0, limit);
  }

  /** Stock the cashier can sell: the server's number minus bills not yet sent, plus returns of those bills put back. */
  productView(id: string, waiting: OutboxOp[]): ProductSnapshot | undefined {
    const p = this.product(id);
    if (!p) return undefined;
    let m = milli(p.onHand);
    const bills = new Map<string, OutboxOp>();
    for (const op of waiting) if (op.type === 'SALE') bills.set(op.clientId, op);
    for (const op of waiting) {
      if (op.type === 'SALE') {
        for (const l of linesOf(op)) if (l.productId === id) m -= milli(l.quantity);
      } else if (op.type === 'SALE_RETURN') {
        const bill = bills.get(String(op.payload.saleClientId));
        const items = op.payload.items;
        if (!bill || !Array.isArray(items)) continue;
        const lines = linesOf(bill);
        for (const it of items as Array<{ lineNo?: number; quantity?: number; restock?: boolean }>) {
          const line = lines[num(it.lineNo) - 1];
          if (line && line.productId === id && it.restock !== false) m += milli(num(it.quantity));
        }
      }
    }
    return { ...p, onHand: unmilli(m) };
  }

  /** Udhaar as the shop sees it now: the server's number, plus credit given and minus payments taken since. */
  customerView(id: string, waiting: OutboxOp[]): CustomerSnapshot | undefined {
    const c = this.customer(id);
    if (!c) return undefined;
    let owed = c.udhaarBalance;
    for (const op of waiting) {
      if (op.payload.customerId !== id) continue;
      if (op.type === 'SALE') owed += num(op.payload.creditAmount);
      else if (op.type === 'CUSTOMER_PAYMENT') owed -= num(op.payload.amount);
    }
    return { ...c, udhaarBalance: owed };
  }
}

function parseBucket<T>(raw: string | undefined): Record<string, T> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, T>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {}; // a damaged bucket: skip it rather than lose every other bucket too
  }
}
