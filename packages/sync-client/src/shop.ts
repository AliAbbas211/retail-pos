import { calculateSale, type Discount, type SaleResult } from '@retail-pos/core';
import type { LocalCache } from './cache';
import type { Outbox } from './outbox';
import type { CustomerSnapshot, PaymentMethod, ProductSnapshot } from './types';

export class ShopError extends Error {
  constructor(
    public readonly code: string,
    public readonly details: string[] = [],
  ) {
    super([code, ...details].join(':'));
    this.name = 'ShopError';
  }
}

export interface CartLine {
  productId: string;
  quantity: number;
  discount?: Discount;
  /** A lower price per unit typed in at the counter (paisa). Goes to the server as a discount on the line. */
  unitPrice?: number;
}
export interface QuoteInput {
  items: CartLine[];
  billDiscount?: Discount;
}
export interface StockWarning {
  productId: string;
  onHand: number;
  wanted: number;
}
export type Quote = SaleResult & { stockWarnings: StockWarning[] };

export interface SellInput extends QuoteInput {
  customerId?: string;
  payments: Array<{ method: PaymentMethod; amount: number }>;
  creditAmount?: number;
  /** Loyalty points cannot be spent offline: the balance on the phone may be out of date. */
  redeemPoints?: number;
}

export interface ShopDeps {
  newId: () => string;
  now: () => Date;
}

const isPaisa = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);
const milli = (q: number) => Math.round(q * 1000);

/**
 * What the cashier does at the counter, with or without internet: work out the bill from the prices on the phone, check it
 * the way the server will, and put it in the queue. The server has the last word when the queue is sent.
 */
/** The discount a line carries: the one given, or the cut implied by a lower price typed in at the counter. */
export function lineDiscount(line: CartLine, listPrice: number): Discount | undefined {
  if (line.unitPrice === undefined) return line.discount;
  if (!Number.isInteger(line.unitPrice) || line.unitPrice <= 0) throw new ShopError('PRICE_INVALID', [line.productId]);
  if (line.unitPrice > listPrice) throw new ShopError('PRICE_ABOVE_LIST', [line.productId]);
  if (line.unitPrice === listPrice) return undefined;
  return { type: 'fixed', value: Math.round((listPrice - line.unitPrice) * line.quantity) };
}

export class LocalShop {
  constructor(
    private readonly cache: LocalCache,
    private readonly outbox: Outbox,
    private readonly deps: ShopDeps,
  ) {}

  /** Stock and udhaar as the cashier should see them: the server's figure adjusted for bills still waiting. */
  product(id: string): ProductSnapshot | undefined {
    return this.cache.productView(id, this.outbox.pending());
  }
  customer(id: string): CustomerSnapshot | undefined {
    return this.cache.customerView(id, this.outbox.pending());
  }

  quote(input: QuoteInput): Quote {
    if (input.items.length === 0) throw new ShopError('EMPTY_CART');
    const wanted = new Map<string, number>();
    const items = input.items.map((line) => {
      const p = this.cache.product(line.productId);
      if (!p) throw new ShopError('PRODUCT_NOT_FOUND', [line.productId]);
      if (typeof line.quantity !== 'number' || !Number.isFinite(line.quantity) || line.quantity <= 0) throw new ShopError('QUANTITY_INVALID', [line.productId]);
      wanted.set(p.id, (wanted.get(p.id) ?? 0) + line.quantity);
      const discount = lineDiscount(line, p.salePrice);
      return { productId: p.id, name: p.name, unitPrice: p.salePrice, costPrice: p.costPrice ?? 0, quantity: line.quantity, ...(discount && { discount }) };
    });
    const result = calculateSale({ items, ...(input.billDiscount && { billDiscount: input.billDiscount }) });
    const stockWarnings: StockWarning[] = [];
    for (const [productId, qty] of wanted) {
      const onHand = this.product(productId)?.onHand ?? 0;
      if (milli(qty) > milli(onHand)) stockWarnings.push({ productId, onHand, wanted: qty });
    }
    return { ...result, stockWarnings };
  }

  async sell(input: SellInput): Promise<{ clientId: string; quote: Quote }> {
    const quote = this.quote(input);
    if ((input.redeemPoints ?? 0) > 0) throw new ShopError('REDEEM_OFFLINE');
    const customer = input.customerId !== undefined ? this.customer(input.customerId) : undefined;
    if (input.customerId !== undefined && !customer) throw new ShopError('CUSTOMER_NOT_FOUND');

    if (input.payments.some((p) => !isPaisa(p.amount) || p.amount <= 0)) throw new ShopError('PAYMENT_INVALID');
    const credit = input.creditAmount ?? 0;
    if (!isPaisa(credit) || credit < 0) throw new ShopError('PAYMENT_INVALID');
    if (credit > 0 && !customer) throw new ShopError('CUSTOMER_REQUIRED');

    const paid = input.payments.reduce((a, p) => a + p.amount, 0);
    if (paid + credit !== quote.netTotal) throw new ShopError('PAYMENT_MISMATCH');

    if (customer && credit > 0 && customer.creditLimit !== undefined && customer.udhaarBalance + credit > customer.creditLimit) {
      throw new ShopError('CREDIT_LIMIT_EXCEEDED');
    }

    const clientId = this.deps.newId();
    await this.outbox.enqueue({
      type: 'SALE',
      clientId,
      payload: {
        items: input.items.map((i) => {
          const discount = lineDiscount(i, this.cache.product(i.productId)?.salePrice ?? 0);
          return { productId: i.productId, quantity: i.quantity, ...(discount && { discount }) };
        }),
        ...(input.billDiscount && { billDiscount: input.billDiscount }),
        ...(customer && { customerId: customer.id }),
        payments: input.payments.map((p) => ({ method: p.method, amount: p.amount })),
        creditAmount: credit,
        soldAt: this.deps.now().toISOString(),
      },
    });
    return { clientId, quote };
  }

  async recordPayment(input: { customerId: string; amount: number; method: PaymentMethod }): Promise<string> {
    if (!isPaisa(input.amount) || input.amount <= 0) throw new ShopError('AMOUNT_INVALID');
    const customer = this.customer(input.customerId);
    if (!customer) throw new ShopError('CUSTOMER_NOT_FOUND');
    if (input.amount > customer.udhaarBalance) throw new ShopError('PAYMENT_EXCEEDS_UDHAAR');
    const clientId = this.deps.newId();
    await this.outbox.enqueue({ type: 'CUSTOMER_PAYMENT', clientId, payload: { customerId: input.customerId, amount: input.amount, method: input.method } });
    return clientId;
  }

  async recordExpense(input: { amount: number; category?: string; note?: string }): Promise<string> {
    if (!isPaisa(input.amount) || input.amount <= 0) throw new ShopError('AMOUNT_INVALID');
    const clientId = this.deps.newId();
    await this.outbox.enqueue({
      type: 'CASH_ENTRY',
      clientId,
      payload: { kind: 'EXPENSE', amount: input.amount, method: 'CASH', ...(input.category && { category: input.category }), ...(input.note && { note: input.note }) },
    });
    return clientId;
  }

  async recordReturn(input: {
    saleClientId: string;
    items: Array<{ lineNo: number; quantity: number; restock?: boolean }>;
    refundMethod?: PaymentMethod;
    reason?: string;
  }): Promise<string> {
    if (input.items.length === 0) throw new ShopError('EMPTY_RETURN');
    const waiting = this.outbox.pending();
    const bill = waiting.find((o) => o.type === 'SALE' && o.clientId === input.saleClientId);
    if (bill) {
      const lines = (bill.payload.items as Array<{ quantity: number }>) ?? [];
      const already = new Map<number, number>();
      for (const o of waiting) {
        if (o.type !== 'SALE_RETURN' || o.payload.saleClientId !== input.saleClientId) continue;
        for (const it of o.payload.items as Array<{ lineNo: number; quantity: number }>) already.set(it.lineNo, (already.get(it.lineNo) ?? 0) + milli(it.quantity));
      }
      const asked = new Map<number, number>();
      for (const it of input.items) {
        if (!Number.isInteger(it.lineNo) || it.lineNo < 1 || it.lineNo > lines.length) throw new ShopError('LINE_INVALID');
        asked.set(it.lineNo, (asked.get(it.lineNo) ?? 0) + milli(it.quantity));
      }
      const tooMany = [...asked].filter(([lineNo, m]) => m + (already.get(lineNo) ?? 0) > milli(lines[lineNo - 1]!.quantity)).map(([lineNo]) => String(lineNo));
      if (tooMany.length) throw new ShopError('RETURN_TOO_MANY', tooMany);
    }
    const clientId = this.deps.newId();
    await this.outbox.enqueue({
      type: 'SALE_RETURN',
      clientId,
      payload: {
        saleClientId: input.saleClientId,
        items: input.items.map((i) => ({ lineNo: i.lineNo, quantity: i.quantity, ...(i.restock !== undefined && { restock: i.restock }) })),
        ...(input.refundMethod && { refundMethod: input.refundMethod }),
        ...(input.reason && { reason: input.reason }),
      },
    });
    return clientId;
  }
}
