import { assertPaisa, percentOf, type Paisa } from './money';

/**
 * A discount is either a percentage (0–100) or a fixed amount in paisa.
 * The same type is used for item-level and bill-level discounts.
 */
export type Discount =
  | { type: 'percent'; value: number }
  | { type: 'fixed'; value: Paisa };

export interface DiscountResult {
  discountAmount: Paisa;
  net: Paisa;
}

function validate(discount: Discount): void {
  if (discount.type === 'percent') {
    if (!Number.isFinite(discount.value) || discount.value < 0 || discount.value > 100) {
      throw new RangeError(`percent discount must be between 0 and 100, got ${discount.value}`);
    }
  } else {
    assertPaisa(discount.value, 'fixed discount');
    if (discount.value < 0) {
      throw new RangeError(`fixed discount must not be negative, got ${discount.value}`);
    }
  }
}

/** Apply a discount to `amount`. The discount is capped so `net` is never negative. */
export function applyDiscount(amount: Paisa, discount: Discount | undefined): DiscountResult {
  assertPaisa(amount, 'amount');
  if (amount < 0) throw new RangeError(`amount must not be negative, got ${amount}`);
  if (!discount) return { discountAmount: 0, net: amount };

  validate(discount);
  const raw = discount.type === 'percent' ? percentOf(amount, discount.value) : discount.value;
  const discountAmount = Math.min(raw, amount);
  return { discountAmount, net: amount - discountAmount };
}

export interface DiscountWindow {
  startsAt?: Date;
  endsAt?: Date;
  isActive?: boolean;
}

/** Is a date-bounded offer (e.g. Eid sale) running at `now`? Bounds are inclusive. */
export function isActiveOn(window: DiscountWindow, now: Date): boolean {
  if (window.isActive === false) return false;
  if (window.startsAt && now.getTime() < window.startsAt.getTime()) return false;
  if (window.endsAt && now.getTime() > window.endsAt.getTime()) return false;
  return true;
}

/**
 * Would this discount exceed what a cashier is allowed to give?
 * Fixed amounts are compared by their effective percentage of `baseAmount`.
 * Integer cross-multiplication avoids float rounding at the boundary.
 */
export function discountExceedsCashierLimit(
  discount: Discount | undefined,
  baseAmount: Paisa,
  maxPercent: number,
): boolean {
  if (!discount || baseAmount === 0) return false;
  validate(discount);
  if (discount.type === 'percent') return discount.value > maxPercent;
  const effective = Math.min(discount.value, baseAmount);
  return effective * 100 > maxPercent * baseAmount;
}
