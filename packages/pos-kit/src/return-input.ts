export type ReturnQuantity = { qty: number } | { error: 'QUANTITY_INVALID' | 'RETURN_TOO_MANY' };

/**
 * How many of a bill line the cashier wants to take back, from what they typed.
 * Empty or 0 = this line stays; goods sold by the piece come back in whole pieces; never more than is left.
 */
export function parseReturnQuantity(text: string, opts: { loose: boolean; max: number }): ReturnQuantity {
  const t = text.trim();
  if (t === '') return { qty: 0 };
  if (!/^\d+(?:\.\d{1,3})?$/.test(t)) return { error: 'QUANTITY_INVALID' };
  const qty = Number(t);
  if (qty === 0) return { qty: 0 };
  if (!opts.loose && !Number.isInteger(qty)) return { error: 'QUANTITY_INVALID' };
  if (Math.round(qty * 1000) > Math.round(opts.max * 1000)) return { error: 'RETURN_TOO_MANY' };
  return { qty };
}
