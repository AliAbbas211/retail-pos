import { assertPaisa, type Paisa } from './money';

/**
 * Purchase (maal ki kharid) from a supplier. Pure rules; the services only store what this returns.
 *
 *  - line gross = unit cost x quantity (rounded to paisa)
 *  - a bill discount is spread over the lines in proportion to their gross, cumulatively, so the shares add up to
 *    exactly the discount (no paisa lost or invented)
 *  - the effective unit cost (what one unit really cost after the discount) is net / quantity, rounded half up;
 *    that is the number that becomes the item's new cost price
 *  - what is paid now is split from what stays owed to the supplier (credit)
 */

export interface PurchaseLineInput {
  quantity: number;
  unitCost: Paisa;
}

export interface PurchaseLineResult {
  quantity: number;
  unitCost: Paisa;
  gross: Paisa;
  discountShare: Paisa;
  net: Paisa;
  effectiveUnitCost: Paisa;
}

export interface PurchaseResult {
  lines: PurchaseLineResult[];
  subtotal: Paisa;
  discount: Paisa;
  total: Paisa;
  paid: Paisa;
  /** Still owed to the supplier: total - paid. */
  credit: Paisa;
}

export function calculatePurchase(lines: readonly PurchaseLineInput[], discount: Paisa = 0, paid: Paisa = 0): PurchaseResult {
  if (lines.length === 0) throw new RangeError('a purchase needs at least one line');
  for (const l of lines) {
    if (!Number.isFinite(l.quantity) || l.quantity <= 0) throw new RangeError(`quantity must be above zero, got ${l.quantity}`);
    assertPaisa(l.unitCost, 'unitCost');
    if (l.unitCost < 0) throw new RangeError(`unitCost must not be negative, got ${l.unitCost}`);
  }
  assertPaisa(discount, 'discount');
  assertPaisa(paid, 'paid');

  const grosses = lines.map((l) => Math.round(l.unitCost * l.quantity));
  const subtotal = grosses.reduce((a, b) => a + b, 0);
  if (discount < 0 || discount > subtotal) throw new RangeError(`discount must be between 0 and ${subtotal}, got ${discount}`);
  const total = subtotal - discount;
  if (paid < 0 || paid > total) throw new RangeError(`paid must be between 0 and ${total}, got ${paid}`);

  let cumulative = 0;
  let sharedSoFar = 0;
  const result = lines.map((l, i): PurchaseLineResult => {
    const gross = grosses[i]!;
    cumulative += gross;
    const sharedNow = subtotal === 0 ? 0 : Math.round((discount * cumulative) / subtotal);
    const discountShare = sharedNow - sharedSoFar;
    sharedSoFar = sharedNow;
    const net = gross - discountShare;
    return { quantity: l.quantity, unitCost: l.unitCost, gross, discountShare, net, effectiveUnitCost: Math.round(net / l.quantity) };
  });

  return { lines: result, subtotal, discount, total, paid, credit: total - paid };
}
