import { assertPaisa, type Paisa } from './money';
import { remainingAllowance, type PurchaseLimit } from './inventory';

/**
 * Online customer order (customer ordering app -> store picks it up as a real sale).
 * Kept deliberately simple for v1: no discounts or loyalty here — those apply when
 * staff turns an accepted order into an actual `POST /sales` at pickup/delivery time.
 */
export type OrderStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'READY' | 'COMPLETED' | 'CANCELLED';

export interface OrderItemInput {
  productId: string;
  name: string;
  /** Selling price per unit, in paisa, snapshotted at order time. */
  unitPrice: Paisa;
  /** May be fractional for loose items (kg, metre). */
  quantity: number;
}

export interface OrderLine {
  productId: string;
  name: string;
  unitPrice: Paisa;
  quantity: number;
  lineTotal: Paisa;
}

export interface OrderResult {
  lines: OrderLine[];
  /** Sum of line quantities (not distinct line count). */
  itemCount: number;
  subtotal: Paisa;
}

function validateItem(item: OrderItemInput): void {
  assertPaisa(item.unitPrice, 'unitPrice');
  if (item.unitPrice < 0) throw new RangeError('unitPrice must not be negative');
  if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
    throw new RangeError(`quantity must be greater than 0, got ${item.quantity}`);
  }
}

/** Pure, deterministic order total. Same paisa-rounding convention as calculateSale(). */
export function calculateOrder(items: OrderItemInput[]): OrderResult {
  if (items.length === 0) throw new RangeError('an order needs at least one item');

  const lines: OrderLine[] = items.map((item) => {
    validateItem(item);
    return {
      productId: item.productId,
      name: item.name,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      lineTotal: Math.round(item.unitPrice * item.quantity),
    };
  });

  return {
    lines,
    itemCount: lines.reduce((a, l) => a + l.quantity, 0),
    subtotal: lines.reduce((a, l) => a + l.lineTotal, 0),
  };
}

export interface OrderLimitContext {
  productId: string;
  limit?: PurchaseLimit;
  /** Same PER_DAY semantics as in-store purchase limits: how much this customer already bought today (shop day, in-store + online, combined by the caller). */
  alreadyBoughtToday: number;
}

export type OrderItemError =
  | { code: 'QUANTITY_INVALID'; productId: string }
  | { code: 'PURCHASE_LIMIT_EXCEEDED'; productId: string; allowed: number };

export interface OrderValidation {
  valid: boolean;
  errors: OrderItemError[];
}

/**
 * Re-checks each requested quantity against the item's purchase limit (the same
 * `remainingAllowance()` the in-store cashier flow uses), so the customer app enforces
 * the identical rule the server will enforce again at accept time.
 */
export function validateOrderLimits(items: OrderItemInput[], contexts: OrderLimitContext[]): OrderValidation {
  const byProduct = new Map(contexts.map((c) => [c.productId, c]));
  const errors: OrderItemError[] = [];

  for (const item of items) {
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
      errors.push({ code: 'QUANTITY_INVALID', productId: item.productId });
      continue;
    }
    const ctx = byProduct.get(item.productId);
    const allowed = remainingAllowance(ctx?.limit, ctx?.alreadyBoughtToday ?? 0);
    if (item.quantity > allowed) {
      errors.push({ code: 'PURCHASE_LIMIT_EXCEEDED', productId: item.productId, allowed });
    }
  }

  return { valid: errors.length === 0, errors };
}

/** Allowed next statuses from each status. Terminal statuses allow nothing further. */
const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING: ['ACCEPTED', 'REJECTED', 'CANCELLED'],
  ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['COMPLETED', 'CANCELLED'],
  REJECTED: [],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}
