import type { CartState } from '@retail-pos/pos-kit';

/**
 * A bill the cashier set aside mid-sale (customer stepped out, forgot wallet, etc.) to serve the
 * next customer and come back to it later. Kept in this browser's own localStorage -- a till is
 * one browser, so that's exactly the right scope; nothing here needs to sync across devices or
 * survive a server round trip.
 */
export interface HeldBill {
  id: string;
  /** When it was put on hold (ISO 8601). */
  heldAt: string;
  cart: CartState;
  /** Sale.tsx keeps the bill-discount as free text (kind + text), not as cart.billDiscount --
   * held so resuming the bill puts the same text back in the discount field. */
  discKind: 'fixed' | 'percent';
  discText: string;
  /** For the held-bills list, so it doesn't need to re-look-up the customer by id. */
  customerLabel?: string;
}

const KEY = 'heldBills';

function readAll(storage: Storage): HeldBill[] {
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HeldBill[]) : [];
  } catch {
    return [];
  }
}

function writeAll(storage: Storage, bills: HeldBill[]): void {
  storage.setItem(KEY, JSON.stringify(bills));
}

/** Newest first, so the cashier sees the bill they just held at the top of the list. Ties (two
 * bills held in the same millisecond) break by insertion order, newest-inserted first. */
export function listHeldBills(storage: Storage = localStorage): HeldBill[] {
  return readAll(storage)
    .map((bill, insertedAt) => ({ bill, insertedAt }))
    .sort((a, b) => b.bill.heldAt.localeCompare(a.bill.heldAt) || b.insertedAt - a.insertedAt)
    .map((x) => x.bill);
}

export function holdBill(bill: Omit<HeldBill, 'id' | 'heldAt'>, storage: Storage = localStorage): HeldBill {
  const full: HeldBill = { ...bill, id: `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, heldAt: new Date().toISOString() };
  writeAll(storage, [...readAll(storage), full]);
  return full;
}

/** Called once a held bill is resumed (or the cashier discards it without resuming). */
export function removeHeldBill(id: string, storage: Storage = localStorage): void {
  writeAll(storage, readAll(storage).filter((b) => b.id !== id));
}
