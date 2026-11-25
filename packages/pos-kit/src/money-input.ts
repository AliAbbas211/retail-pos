import type { Paisa } from '@retail-pos/core';
import type { PaymentMethod } from '@retail-pos/sync-client';

/** What a cashier types ("1,200", "150.5") as paisa. Undefined when it is not a plain non-negative amount with at most 2 decimals. */
export function parseRupees(text: string): Paisa | undefined {
  const t = text.trim().replace(/,/g, '');
  const m = /^(\d*)(?:\.(\d{1,2}))?$/.exec(t);
  if (!m || (m[1] === '' && m[2] === undefined)) return undefined;
  const rupees = Number(m[1] || '0');
  const paisa = Number((m[2] ?? '').padEnd(2, '0') || '0');
  return rupees * 100 + paisa;
}

/** Quantity typed on the screen: above zero, at most 3 decimals (the server keeps 3). */
export function parseQuantity(text: string): number | undefined {
  const t = text.trim();
  if (!/^\d+(?:\.\d{1,3})?$/.test(t)) return undefined;
  const q = Number(t);
  return q > 0 ? q : undefined;
}

export type PaymentPlan =
  | { ok: true; payments: Array<{ method: PaymentMethod; amount: Paisa }>; credit: Paisa; change: Paisa }
  | { ok: false; error: 'OVERPAID' | 'CUSTOMER_REQUIRED' | 'AMOUNT_INVALID' };

/** From "bill total + how the customer pays + how much they hand over" to what goes on the bill: payments, udhaar and change to give back. */
export function planPayment(i: { netTotal: Paisa; method: PaymentMethod; received?: Paisa; customerSelected: boolean }): PaymentPlan {
  const received = i.received ?? i.netTotal;
  if (!Number.isInteger(received) || received < 0) return { ok: false, error: 'AMOUNT_INVALID' };
  if (received >= i.netTotal) {
    const change = received - i.netTotal;
    if (change > 0 && i.method !== 'CASH') return { ok: false, error: 'OVERPAID' };
    return { ok: true, payments: i.netTotal > 0 ? [{ method: i.method, amount: i.netTotal }] : [], credit: 0, change };
  }
  if (!i.customerSelected) return { ok: false, error: 'CUSTOMER_REQUIRED' };
  return { ok: true, payments: received > 0 ? [{ method: i.method, amount: received }] : [], credit: i.netTotal - received, change: 0 };
}
