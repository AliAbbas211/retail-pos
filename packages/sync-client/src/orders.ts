import type { OrderStatus } from '@retail-pos/core';
import type { Requester } from './catalog';
import { TransportError, type PaymentMethod } from './types';

export type { OrderStatus };

export interface OrderLineView {
  productId: string;
  name: string;
  /** Paisa. */
  unitPrice: number;
  quantity: number;
  /** Paisa. */
  lineTotal: number;
}

export interface OrderView {
  id: string;
  branchId: string;
  /** Per-branch order number, e.g. ORD-000001. */
  orderNo: string;
  customerId: string;
  status: OrderStatus;
  lines: OrderLineView[];
  itemCount: number;
  /** Paisa. */
  subtotal: number;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

/** What `complete()` hands back: the now-COMPLETED order, and the real bill it just generated
 * (enough for the cashier to see the receipt number and total -- the full sale is on /sales). */
export interface OrderCompleteResult {
  order: OrderView;
  sale: { id: string; receiptNo: string; netTotal: number; creditAmount: number };
}

export type OrdersErrorCode =
  | 'VALIDATION_FAILED'
  | 'NOT_FOUND'
  | 'TRANSITION_INVALID'
  | 'PAYMENT_MISMATCH'
  | 'CREDIT_LIMIT_EXCEEDED'
  | 'PRODUCT_NOT_FOUND'
  | 'CUSTOMER_NOT_FOUND'
  | 'NEEDS_INTERNET'
  | 'NOT_ALLOWED'
  | 'UNKNOWN';

export class OrdersError extends Error {
  constructor(readonly code: OrdersErrorCode) {
    super(code);
    this.name = 'OrdersError';
  }
}

const SERVER_REASONS: ReadonlySet<string> = new Set([
  'VALIDATION_FAILED',
  'NOT_FOUND',
  'TRANSITION_INVALID',
  'PAYMENT_MISMATCH',
  'CREDIT_LIMIT_EXCEEDED',
  'PRODUCT_NOT_FOUND',
  'CUSTOMER_NOT_FOUND',
]);

/**
 * The staff side of online customer orders: the queue a cashier/manager works through (accept,
 * reject, mark ready, complete), one order at a time. The customer app's own order placement and
 * tracking is a separate, customer-scoped flow (not this class) -- this is `/staff/orders/*` only,
 * gated server-side on `orders.manage` (owner/manager, not a plain cashier).
 */
export class Orders {
  constructor(private readonly api: Requester) {}

  /** The queue, newest first; filtered to one status (typically 'PENDING') when given. */
  async listQueue(status?: OrderStatus): Promise<OrderView[]> {
    return this.call('GET', `/staff/orders${status ? `?status=${status}` : ''}`);
  }

  async get(id: string): Promise<OrderView> {
    return this.call('GET', `/staff/orders/${id}`);
  }

  /** Moves an order to its next status (accept, reject, mark ready, complete, cancel). The server
   * rejects a status the order can't move to from where it is (TRANSITION_INVALID). */
  async setStatus(id: string, status: OrderStatus): Promise<OrderView> {
    return this.call('PATCH', `/staff/orders/${id}/status`, { status });
  }

  /** Hands a READY order over and collects payment for it in the same step -- the server turns it
   * into a real sale (deducts stock, writes the bill) atomically with the status change. */
  async complete(id: string, payment: { payments: Array<{ method: PaymentMethod; amount: number }>; creditAmount?: number }): Promise<OrderCompleteResult> {
    return this.call('POST', `/staff/orders/${id}/complete`, payment);
  }

  private async call<T>(method: 'GET' | 'PATCH' | 'POST', path: string, body?: unknown): Promise<T> {
    try {
      return (await this.api.request(method, path, body)) as T;
    } catch (e) {
      if (e instanceof TransportError) {
        if (e.kind === 'NETWORK') throw new OrdersError('NEEDS_INTERNET');
        if (e.kind === 'AUTH' && e.status === 403) throw new OrdersError('NOT_ALLOWED');
        if (e.kind === 'BAD_REQUEST') throw new OrdersError(SERVER_REASONS.has(e.message) ? (e.message as OrdersErrorCode) : 'UNKNOWN');
        if (e.kind === 'SERVER') throw new OrdersError('UNKNOWN');
      }
      throw e;
    }
  }
}
