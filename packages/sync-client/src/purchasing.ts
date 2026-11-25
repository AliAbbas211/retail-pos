import {
  calculatePurchase,
  calculatePurchaseReturn,
  emptyPurchaseReturnHistory,
  remainingPurchaseReturnable,
  type PurchaseResult,
  type PurchaseReturnHistory,
  type ReturnablePurchase,
} from '@retail-pos/core';
import type { Requester } from './catalog';
import { TransportError, type PaymentMethod } from './types';

export interface NewSupplier {
  name: string;
  phone?: string;
  address?: string;
}

export interface SupplierView {
  id: string;
  name: string;
  phone?: string;
  address?: string;
  createdAt: string;
  /** What we still owe this supplier (paisa). */
  payable: number;
}

export interface SupplierLedgerEntry {
  id: string;
  type: 'PURCHASE' | 'PAYMENT' | 'RETURN' | 'REFUND';
  amount: number;
  purchaseId?: string;
  method?: PaymentMethod;
  note?: string;
  createdAt: string;
  /** Running balance (what we owe) right after this entry. */
  balance: number;
}

export interface PurchaseLineInput {
  productId: string;
  quantity: number;
  unitCost: number;
  /** When given, the item's sale price is updated along with the purchase. */
  newSalePrice?: number;
}

export interface NewPurchase {
  /** Made once per purchase by the screen and kept until it works, so a retry can never double it. */
  clientId: string;
  supplierId: string;
  supplierInvoiceNo?: string;
  items: PurchaseLineInput[];
  /** Paisa off the subtotal. */
  discount?: number;
  /** Paisa paid now; the rest stays owed to the supplier. */
  paid?: number;
  paymentMethod?: PaymentMethod;
  note?: string;
}

export interface PurchaseLine {
  productId: string;
  name: string;
  quantity: number;
  unitCost: number;
  gross: number;
  discountShare: number;
  net: number;
}

export interface PurchaseReceipt {
  id: string;
  purchaseNo: string;
  clientId: string;
  supplierId: string;
  supplierInvoiceNo?: string;
  createdAt: string;
  lines: PurchaseLine[];
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  credit: number;
  paymentMethod?: PaymentMethod;
  note?: string;
}

/** One line of a return, as the server shows it. */
export interface PurchaseReturnLine {
  lineNo: number;
  productId: string;
  name: string;
  quantity: number;
  /** What the supplier credits us for this line (paisa). */
  credit: number;
}

/** A return already made on a purchase, as the server shows it. */
export interface PurchaseReturnReceipt {
  id: string;
  purchaseId: string;
  /** PUR-000001-R1, -R2 ... */
  returnNo: string;
  clientId: string;
  createdAt: string;
  reason?: string;
  lines: PurchaseReturnLine[];
  /** Total credit: lowers what we owe the supplier. */
  creditTotal: number;
  /** Cash the supplier actually handed back (part of creditTotal). */
  refundReceived: number;
  refundMethod?: PaymentMethod;
}

export interface PurchaseForReturn {
  purchase: PurchaseReceipt;
  earlier: PurchaseReturnReceipt[];
  /** How much of each line can still go back, in purchase order. */
  remaining: number[];
}

export interface PurchaseReturnItem {
  /** 1-based position on the purchase. */
  lineNo: number;
  quantity: number;
}

export interface PurchaseReturnPreview {
  /** What the supplier will credit us for this return. */
  creditTotal: number;
  /** True when nothing is left to send back on this purchase after this return. */
  fullyReturned: boolean;
}

export type PurchasingErrorCode =
  | 'VALIDATION_FAILED'
  | 'NAME_TAKEN'
  | 'NOT_FOUND'
  | 'SUPPLIER_NOT_FOUND'
  | 'PRODUCT_NOT_FOUND'
  | 'PAYMENT_INVALID'
  | 'PAYMENT_EXCEEDS_BALANCE'
  | 'RETURN_EXCEEDS_BOUGHT'
  | 'INSUFFICIENT_STOCK'
  | 'NOTHING_TO_RETURN'
  | 'NEEDS_INTERNET'
  | 'NOT_ALLOWED'
  | 'UNKNOWN';

export class PurchasingError extends Error {
  constructor(readonly code: PurchasingErrorCode) {
    super(code);
    this.name = 'PurchasingError';
  }
}

const SERVER_REASONS: ReadonlySet<string> = new Set([
  'VALIDATION_FAILED',
  'NAME_TAKEN',
  'NOT_FOUND',
  'SUPPLIER_NOT_FOUND',
  'PRODUCT_NOT_FOUND',
  'PAYMENT_EXCEEDS_BALANCE',
  'RETURN_EXCEEDS_BOUGHT',
  'INSUFFICIENT_STOCK',
]);
const isPaisa = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;
const milli = (q: number): number => Math.round(q * 1000);

const returnable = (purchase: PurchaseReceipt): ReturnablePurchase => ({
  lines: purchase.lines.map((l) => ({ quantity: l.quantity, net: l.net })),
});

/** Rebuilds "what already went back" from the earlier returns, the way the server does. */
function historyOf(purchase: ReturnablePurchase, earlier: PurchaseReturnReceipt[]): PurchaseReturnHistory {
  const history = emptyPurchaseReturnHistory(purchase);
  for (const r of earlier) {
    for (const l of r.lines) {
      const h = history.lines[l.lineNo - 1];
      if (!h) continue;
      h.quantity = (milli(h.quantity) + milli(l.quantity)) / 1000;
      h.credit += l.credit;
    }
  }
  return history;
}

/**
 * Buying stock from suppliers: suppliers, their running balance, and purchases (which move stock and the
 * cost price in the same step the server takes). Owner and manager only; needs the internet throughout.
 */
export class Purchasing {
  constructor(private readonly api: Requester) {}

  async listSuppliers(search?: string): Promise<SupplierView[]> {
    const q = search?.trim();
    return this.call('GET', `/suppliers${q ? `?search=${encodeURIComponent(q)}` : ''}`);
  }

  async createSupplier(input: NewSupplier): Promise<SupplierView> {
    const name = input.name.trim();
    if (name.length === 0) throw new PurchasingError('VALIDATION_FAILED');
    const phone = input.phone?.trim();
    const address = input.address?.trim();
    return this.call('POST', '/suppliers', { name, ...(phone && { phone }), ...(address && { address }) });
  }

  async supplier(id: string): Promise<SupplierView> {
    return this.call('GET', `/suppliers/${encodeURIComponent(id)}`);
  }

  /** The supplier's statement, oldest first, with the running balance after each row. */
  async ledger(id: string): Promise<SupplierLedgerEntry[]> {
    return this.call('GET', `/suppliers/${encodeURIComponent(id)}/ledger`);
  }

  /** We pay the supplier some or all of what we owe. */
  async pay(id: string, input: { amount: number; method: PaymentMethod; note?: string }): Promise<SupplierView> {
    if (!Number.isInteger(input.amount) || input.amount <= 0) throw new PurchasingError('PAYMENT_INVALID');
    const note = input.note?.trim();
    return this.call('POST', `/suppliers/${encodeURIComponent(id)}/payments`, { amount: input.amount, method: input.method, ...(note && { note }) });
  }

  /** What the purchase will come to, worked out the same way the server will. Throws on bad numbers, before asking anyone. */
  preview(items: readonly PurchaseLineInput[], discount = 0, paid = 0): PurchaseResult {
    try {
      return calculatePurchase(items.map((i) => ({ quantity: i.quantity, unitCost: i.unitCost })), discount, paid);
    } catch {
      throw new PurchasingError('VALIDATION_FAILED');
    }
  }

  async createPurchase(input: NewPurchase): Promise<PurchaseReceipt> {
    if (!input.clientId) throw new PurchasingError('VALIDATION_FAILED');
    if (input.items.length === 0) throw new PurchasingError('VALIDATION_FAILED');
    for (const i of input.items) {
      if (!Number.isFinite(i.quantity) || i.quantity <= 0 || !isPaisa(i.unitCost)) throw new PurchasingError('VALIDATION_FAILED');
    }
    if (input.discount !== undefined && !isPaisa(input.discount)) throw new PurchasingError('VALIDATION_FAILED');
    if (input.paid !== undefined && !isPaisa(input.paid)) throw new PurchasingError('VALIDATION_FAILED');
    const note = input.note?.trim();
    const invoice = input.supplierInvoiceNo?.trim();
    return this.call('POST', '/purchases', {
      clientId: input.clientId,
      supplierId: input.supplierId,
      ...(invoice && { supplierInvoiceNo: invoice }),
      items: input.items,
      ...(input.discount !== undefined && { discount: input.discount }),
      ...(input.paid !== undefined && { paid: input.paid }),
      ...(input.paymentMethod && { paymentMethod: input.paymentMethod }),
      ...(note && { note }),
    });
  }

  async listPurchases(supplierId?: string): Promise<PurchaseReceipt[]> {
    return this.call('GET', `/purchases${supplierId ? `?supplierId=${encodeURIComponent(supplierId)}` : ''}`);
  }

  async purchase(id: string): Promise<PurchaseReceipt> {
    return this.call('GET', `/purchases/${encodeURIComponent(id)}`);
  }

  // ------------------------------------------------------------ returns to the supplier (maal wapsi)

  /** One purchase with everything needed to send goods back on it. */
  async openForReturn(purchaseId: string): Promise<PurchaseForReturn> {
    const [purchase, earlier] = await Promise.all([
      this.purchase(purchaseId),
      this.call<PurchaseReturnReceipt[]>('GET', `/purchases/${encodeURIComponent(purchaseId)}/returns`),
    ]);
    if (!purchase || !Array.isArray(purchase.lines) || !Array.isArray(earlier)) throw new PurchasingError('UNKNOWN');
    return { purchase, earlier, remaining: remainingPurchaseReturnable(returnable(purchase), historyOf(returnable(purchase), earlier)) };
  }

  /** What the supplier will credit for these items. Throws when the request is wrong (nothing, too much, an unknown line). */
  previewReturn(bill: PurchaseForReturn, items: PurchaseReturnItem[]): PurchaseReturnPreview {
    if (items.length === 0) throw new PurchasingError('NOTHING_TO_RETURN');
    const seen = new Set<number>();
    for (const it of items) {
      if (!Number.isInteger(it.lineNo) || it.lineNo < 1 || it.lineNo > bill.purchase.lines.length || seen.has(it.lineNo)) throw new PurchasingError('VALIDATION_FAILED');
      seen.add(it.lineNo);
      if (!Number.isFinite(it.quantity) || it.quantity <= 0) throw new PurchasingError('VALIDATION_FAILED');
      if (milli(it.quantity) > milli(bill.remaining[it.lineNo - 1] ?? 0)) throw new PurchasingError('RETURN_EXCEEDS_BOUGHT');
    }
    const calc = calculatePurchaseReturn(returnable(bill.purchase), historyOf(returnable(bill.purchase), bill.earlier), items.map((i) => ({ lineNo: i.lineNo, quantity: i.quantity })));
    return { creditTotal: calc.creditTotal, fullyReturned: calc.fullyReturned };
  }

  /**
   * Sends goods of this purchase back. `clientId` is made once per return by the screen and kept
   * until it works, so pressing the button again after a lost answer can never return the goods twice.
   */
  async submitReturn(
    purchaseId: string,
    bill: PurchaseForReturn,
    input: { clientId: string; items: PurchaseReturnItem[]; refundReceived?: number; refundMethod?: PaymentMethod; reason?: string },
  ): Promise<PurchaseReturnReceipt> {
    if (!input.clientId) throw new PurchasingError('VALIDATION_FAILED');
    this.previewReturn(bill, input.items);
    if (input.refundReceived !== undefined && !isPaisa(input.refundReceived)) throw new PurchasingError('VALIDATION_FAILED');
    const reason = input.reason?.trim();
    const made = await this.call<PurchaseReturnReceipt>('POST', `/purchases/${encodeURIComponent(purchaseId)}/returns`, {
      clientId: input.clientId,
      items: input.items.map((i) => ({ lineNo: i.lineNo, quantity: i.quantity })),
      ...(input.refundReceived !== undefined && { refundReceived: input.refundReceived }),
      ...(input.refundMethod && { refundMethod: input.refundMethod }),
      ...(reason && { reason }),
    });
    if (!made || typeof made.id !== 'string') throw new PurchasingError('UNKNOWN');
    return made;
  }

  /** Returns already made on a purchase, oldest first. */
  async purchaseReturns(purchaseId: string): Promise<PurchaseReturnReceipt[]> {
    return this.call('GET', `/purchases/${encodeURIComponent(purchaseId)}/returns`);
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    try {
      return (await this.api.request(method, path, body)) as T;
    } catch (e) {
      if (e instanceof TransportError) {
        if (e.kind === 'NETWORK') throw new PurchasingError('NEEDS_INTERNET');
        if (e.kind === 'AUTH' && e.status === 403) throw new PurchasingError('NOT_ALLOWED');
        if (e.kind === 'BAD_REQUEST') throw new PurchasingError(SERVER_REASONS.has(e.message) ? (e.message as PurchasingErrorCode) : 'UNKNOWN');
        if (e.kind === 'SERVER') throw new PurchasingError('UNKNOWN');
      }
      throw e;
    }
  }
}
