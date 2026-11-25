import { DEFAULT_LOYALTY_CONFIG, type LoyaltyConfig } from '@retail-pos/core';
import type { CustomerSnapshot, KeyValueStore, OutboxOp, ProductSnapshot, PullResponse } from './types';

const KEY = 'cache';

interface Saved {
  cursor?: string;
  lastSyncedAt?: string;
  products: Record<string, ProductSnapshot>;
  customers: Record<string, CustomerSnapshot>;
  loyalty: LoyaltyConfig;
}

const milli = (q: number) => Math.round(q * 1000);
const unmilli = (m: number) => m / 1000;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

interface SaleLineOf {
  productId: string;
  quantity: number;
}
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
  private data: Saved = { products: {}, customers: {}, loyalty: DEFAULT_LOYALTY_CONFIG };

  private constructor(private readonly store: KeyValueStore) {}

  static async load(store: KeyValueStore): Promise<LocalCache> {
    const c = new LocalCache(store);
    const raw = await store.get(KEY);
    if (raw) {
      try {
        const p = JSON.parse(raw) as Partial<Saved>;
        if (p && typeof p === 'object' && p.products && p.customers) {
          c.data = { cursor: p.cursor, lastSyncedAt: p.lastSyncedAt, products: p.products, customers: p.customers, loyalty: p.loyalty ?? DEFAULT_LOYALTY_CONFIG };
        }
      } catch {
        // a damaged file: start empty, the next pull fills it again
      }
    }
    return c;
  }

  private save(): Promise<void> {
    return this.store.set(KEY, JSON.stringify(this.data));
  }

  cursor(): string | undefined {
    return this.data.cursor;
  }
  lastSyncedAt(): string | undefined {
    return this.data.lastSyncedAt;
  }
  loyalty(): LoyaltyConfig {
    return this.data.loyalty;
  }
  products(): ProductSnapshot[] {
    return Object.values(this.data.products);
  }
  customers(): CustomerSnapshot[] {
    return Object.values(this.data.customers);
  }
  product(id: string): ProductSnapshot | undefined {
    return this.data.products[id];
  }
  customer(id: string): CustomerSnapshot | undefined {
    return this.data.customers[id];
  }

  async applyPull(p: PullResponse): Promise<void> {
    if (p.full) this.data = { ...this.data, products: {}, customers: {} };
    for (const pr of p.products) this.data.products[pr.id] = pr;
    for (const cu of p.customers) this.data.customers[cu.id] = cu;
    this.data.loyalty = p.loyalty;
    this.data.cursor = p.cursor;
    this.data.lastSyncedAt = p.serverTime;
    await this.save();
  }

  /** An item the phone just created: usable at once, before the next sync brings it back. */
  async upsertProduct(p: ProductSnapshot): Promise<void> {
    this.data.products[p.id] = p;
    await this.save();
  }

  /** A customer the phone just added: usable at once (a credit bill, a payment), before the next sync brings it back. */
  async upsertCustomer(c: CustomerSnapshot): Promise<void> {
    this.data.customers[c.id] = c;
    await this.save();
  }

  /** The server does not recognise our cursor: forget it, the next pull brings everything. */
  async resetCursor(): Promise<void> {
    delete this.data.cursor;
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
    const p = this.data.products[id];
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
    const c = this.data.customers[id];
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
