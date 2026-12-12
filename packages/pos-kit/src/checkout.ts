import type { Paisa } from '@retail-pos/core';
import { timedGet, timedSet, type KeyValueStore, type PaymentMethod, type Quote } from '@retail-pos/sync-client';
import type { ReceiptData } from './receipt';

/** Receipt paper width in characters: 32 for a 58mm thermal printer, 42 or 48 for an 80mm one. */
export type PaperWidth = 32 | 42 | 48;

const PAPER_WIDTHS: readonly PaperWidth[] = [32, 42, 48];

function isPaperWidth(v: unknown): v is PaperWidth {
  return typeof v === 'number' && (PAPER_WIDTHS as readonly number[]).includes(v);
}

/** The shop's own details printed on every receipt. Kept on the phone (the server has no shop profile yet). */
export interface ShopProfile {
  shopName: string;
  address: string;
  phone: string;
  footer: string;
  /** Bluetooth/ESC-POS receipt width; defaults to 32 (the commonest 58mm printer) until the shop picks their printer. */
  paperWidth: PaperWidth;
}

export const DEFAULT_SHOP_PROFILE: ShopProfile = { shopName: 'My Shop', address: '', phone: '', footer: 'Shukriya! Dobara tashreef layein.', paperWidth: 32 };

const KEY = 'shop-profile';

export async function loadShopProfile(store: KeyValueStore): Promise<ShopProfile> {
  // This always has a safe default, so a hung native storage read (store-timeout.ts) -- which otherwise
  // would have blocked app startup forever, since this runs inside createCore()'s Promise.all -- is
  // caught here and treated the same as "no profile saved yet" rather than left to freeze everything.
  let raw: string | undefined;
  try {
    raw = await timedGet(store, KEY);
  } catch {
    return DEFAULT_SHOP_PROFILE;
  }
  if (!raw) return DEFAULT_SHOP_PROFILE;
  try {
    const p = JSON.parse(raw) as Partial<ShopProfile>;
    if (!p || typeof p !== 'object') return DEFAULT_SHOP_PROFILE;
    return {
      shopName: String(p.shopName ?? '').trim() || DEFAULT_SHOP_PROFILE.shopName,
      address: String(p.address ?? '').trim(),
      phone: String(p.phone ?? '').trim(),
      footer: String(p.footer ?? '').trim(),
      paperWidth: isPaperWidth(p.paperWidth) ? p.paperWidth : DEFAULT_SHOP_PROFILE.paperWidth,
    };
  } catch {
    return DEFAULT_SHOP_PROFILE;
  }
}

export async function saveShopProfile(store: KeyValueStore, profile: ShopProfile): Promise<void> {
  await timedSet(store, KEY, JSON.stringify(profile));
}

export interface BuildReceiptInput {
  profile: ShopProfile;
  cashier: string;
  clientId: string;
  soldAt: string;
  quote: Quote;
  customerName?: string;
  customerPhone?: string;
  payments: Array<{ method: PaymentMethod; amount: Paisa }>;
  credit: Paisa;
  udhaarAfter?: Paisa;
  receiptNo?: string;
  /** Cash handed over and change given back. */
  tendered?: Paisa;
  change?: Paisa;
  /**
   * What was actually redeemed/earned, when the server has said (a loyalty-redeeming sale, which always goes
   * straight to the server). Left out for an ordinary offline bill, where the quote's own figures (always 0,
   * since the phone never asks the server to redeem points for it) are the right ones to print.
   */
  loyalty?: { redeemed: number; redeemedAmount: Paisa; earned: number };
}

export function buildReceipt(i: BuildReceiptInput): ReceiptData {
  const q = i.quote;
  const loyaltyRedeemed = i.loyalty?.redeemed ?? q.loyaltyRedeemed;
  const loyaltyRedeemedAmount = i.loyalty?.redeemedAmount ?? q.loyaltyRedeemedAmount;
  const loyaltyEarned = i.loyalty?.earned ?? q.loyaltyEarned;
  return {
    shopName: i.profile.shopName,
    ...(i.profile.address && { address: i.profile.address }),
    ...(i.profile.phone && { phone: i.profile.phone }),
    ...(i.receiptNo && { receiptNo: i.receiptNo }),
    clientId: i.clientId,
    soldAt: i.soldAt,
    cashier: i.cashier,
    ...(i.customerName && { customerName: i.customerName }),
    ...(i.customerPhone && { customerPhone: i.customerPhone }),
    lines: q.lines.map((l) => ({ name: l.name, quantity: l.quantity, unitPrice: l.unitPrice, net: l.net })),
    subtotal: q.subtotal,
    // Merchandise discount only — loyalty points redeemed have their own line below, not folded in here.
    discountTotal: q.subtotal - q.netTotal,
    // What was actually payable: the quote's bill total minus whatever loyalty points covered.
    netTotal: q.netTotal - loyaltyRedeemedAmount,
    payments: i.payments,
    credit: i.credit,
    ...(i.change && i.tendered !== undefined && { tendered: i.tendered, change: i.change }),
    ...(i.udhaarAfter !== undefined && { udhaarAfter: i.udhaarAfter }),
    ...(loyaltyRedeemed > 0 && { loyaltyRedeemed, loyaltyRedeemedAmount }),
    ...(loyaltyEarned > 0 && { loyaltyEarned }),
    ...(i.profile.footer && { footer: i.profile.footer }),
  };
}
