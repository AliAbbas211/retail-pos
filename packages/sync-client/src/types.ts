import type { LoyaltyConfig } from '@retail-pos/core';

export type OpType = 'SALE' | 'SALE_RETURN' | 'CUSTOMER_PAYMENT' | 'CASH_ENTRY';
export type PaymentMethod = 'CASH' | 'CARD' | 'EASYPAISA' | 'JAZZCASH' | 'BANK_TRANSFER';

/** What goes over the wire for one offline operation (see POST /sync/push). */
export interface WireOp {
  type: OpType;
  clientId: string;
  payload: Record<string, unknown>;
}

export interface OpError {
  code: string;
  details: string[];
}

/** An operation waiting on the phone. */
export interface OutboxOp extends WireOp {
  /** When the cashier did it (ISO). */
  createdAt: string;
  /** How many times the server answered RETRY (or was unreachable with a server error). */
  attempts: number;
  /** Do not send before this time (ISO); backoff after RETRY. */
  nextAttemptAt: string;
  /** PENDING = still to be sent. REVIEW = the server refused it for a business reason; a person must look. */
  state: 'PENDING' | 'REVIEW';
  error?: OpError;
}

export type PushStatus = 'CREATED' | 'DUPLICATE' | 'REJECTED' | 'RETRY';

export interface PushResult {
  clientId: string;
  type: string;
  status: PushStatus;
  id?: string;
  receiptNo?: string;
  saleId?: string;
  udhaarBalance?: number;
  /** On a SALE result: points spent, the rupees they covered, and points earned on this bill. */
  loyaltyRedeemed?: number;
  loyaltyRedeemedAmount?: number;
  loyaltyEarned?: number;
  error?: OpError;
}

export interface PushResponse {
  results: PushResult[];
  serverTime: string;
}

export interface ProductSnapshot {
  id: string;
  name: string;
  barcode?: string;
  unit: string;
  /** Absent for a cashier: what the shop pays is not for cashiers. */
  costPrice?: number;
  salePrice: number;
  onHand: number;
  reorderLevel?: number;
  /** Counts up when the item's picture is replaced; absent when it has none. */
  imageVersion?: number;
  purchaseLimit?: { quantity: number; period: 'PER_ORDER' | 'PER_DAY' };
  [more: string]: unknown;
}

export interface CustomerSnapshot {
  id: string;
  name: string;
  phone: string;
  creditLimit?: number;
  udhaarBalance: number;
  points: number;
  [more: string]: unknown;
}

export interface PullResponse {
  cursor: string;
  full: boolean;
  serverTime: string;
  products: ProductSnapshot[];
  customers: CustomerSnapshot[];
  loyalty: LoyaltyConfig;
}

export type TransportErrorKind =
  /** No connection (or the request timed out). */
  | 'NETWORK'
  /** The login is no longer valid: the cashier must sign in again. */
  | 'AUTH'
  /** The server failed (5xx) or answered something unexpected. */
  | 'SERVER'
  /** The server refused the cursor: start again with a full pull. */
  | 'CURSOR_INVALID'
  /** The server refused the whole request (a bug on our side, e.g. a batch that is too big). */
  | 'BAD_REQUEST';

export class TransportError extends Error {
  constructor(
    public readonly kind: TransportErrorKind,
    message: string = kind,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'TransportError';
  }
}

/** Talks to the server. `HttpTransport` is the real one; tests use a fake. */
export interface Transport {
  push(ops: WireOp[]): Promise<PushResponse>;
  pull(since?: string): Promise<PullResponse>;
}

/** Where the phone keeps its state between runs (AsyncStorage / SQLite / a file). Values are JSON text. */
export interface KeyValueStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
}

export class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, string>();
  async get(key: string): Promise<string | undefined> {
    return this.data.get(key);
  }
  async set(key: string, value: string): Promise<void> {
    this.data.set(key, value);
  }
}
