import type { LocalCache } from './cache';
import { lineDiscount, ShopError, type SellInput } from './shop';
import { TransportError, type Transport } from './types';

export interface DirectSaleResult {
  clientId: string;
  saleId?: string;
  receiptNo?: string;
  /** The customer's udhaar balance right after this bill, when a customer was on it. */
  udhaarBalance?: number;
  /** What the server actually redeemed/earned — the authority on this, since the balance on the phone can be stale. */
  loyaltyRedeemed?: number;
  loyaltyRedeemedAmount?: number;
  loyaltyEarned?: number;
}

export type DirectSaleErrorCode =
  | 'EMPTY_CART'
  | 'PAYMENT_INVALID'
  | 'CUSTOMER_REQUIRED'
  | 'CUSTOMER_NOT_FOUND'
  | 'PRODUCT_NOT_FOUND'
  | 'PAYMENT_MISMATCH'
  | 'CREDIT_LIMIT_EXCEEDED'
  | 'PURCHASE_LIMIT_EXCEEDED'
  | 'DISCOUNT_LIMIT_EXCEEDED'
  | 'VALIDATION_FAILED'
  | 'NETWORK'
  | 'NOT_ALLOWED'
  | 'SERVER'
  | 'UNKNOWN';

export class DirectSaleError extends Error {
  constructor(
    readonly code: DirectSaleErrorCode,
    readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'DirectSaleError';
  }
}

const isPaisa = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

/**
 * A sale that spends loyalty points. Unlike every other bill, this can never sit in the offline queue: the
 * points balance kept on the phone can be stale, so only the server, reached right now, may approve it.
 * Used only when the cashier is online and a customer is redeeming points — every other sale still goes
 * through `LocalShop`, offline-first as always.
 */
export class DirectSale {
  constructor(
    private readonly transport: Transport,
    private readonly cache: LocalCache,
    private readonly deps: { newId: () => string; now: () => Date },
  ) {}

  async sell(input: SellInput): Promise<DirectSaleResult> {
    if (input.items.length === 0) throw new DirectSaleError('EMPTY_CART');
    if (input.payments.some((p) => !isPaisa(p.amount) || p.amount <= 0)) throw new DirectSaleError('PAYMENT_INVALID');
    const credit = input.creditAmount ?? 0;
    if (!isPaisa(credit) || credit < 0) throw new DirectSaleError('PAYMENT_INVALID');
    const redeemPoints = input.redeemPoints ?? 0;
    if (!Number.isInteger(redeemPoints) || redeemPoints < 0) throw new DirectSaleError('VALIDATION_FAILED');

    let items;
    try {
      items = input.items.map((i) => {
        const discount = lineDiscount(i, this.cache.product(i.productId)?.salePrice ?? 0);
        return { productId: i.productId, quantity: i.quantity, ...(discount && { discount }) };
      });
    } catch (e) {
      if (e instanceof ShopError) throw new DirectSaleError(e.code as DirectSaleErrorCode, e.details);
      throw e;
    }

    const clientId = this.deps.newId();
    let response;
    try {
      response = await this.transport.push([
        {
          type: 'SALE',
          clientId,
          payload: {
            items,
            ...(input.billDiscount && { billDiscount: input.billDiscount }),
            ...(input.customerId && { customerId: input.customerId }),
            redeemPoints,
            payments: input.payments.map((p) => ({ method: p.method, amount: p.amount })),
            creditAmount: credit,
            soldAt: this.deps.now().toISOString(),
          },
        },
      ]);
    } catch (e) {
      if (e instanceof TransportError) {
        if (e.kind === 'NETWORK') throw new DirectSaleError('NETWORK');
        if (e.kind === 'AUTH') throw new DirectSaleError('NOT_ALLOWED');
      }
      throw new DirectSaleError('SERVER');
    }

    const result = response.results.find((r) => r.clientId === clientId);
    if (!result) throw new DirectSaleError('UNKNOWN');
    if (result.status === 'CREATED' || result.status === 'DUPLICATE') {
      return {
        clientId,
        saleId: result.saleId,
        receiptNo: result.receiptNo,
        udhaarBalance: result.udhaarBalance,
        loyaltyRedeemed: result.loyaltyRedeemed,
        loyaltyRedeemedAmount: result.loyaltyRedeemedAmount,
        loyaltyEarned: result.loyaltyEarned,
      };
    }
    if (result.status === 'RETRY') throw new DirectSaleError('SERVER');
    throw new DirectSaleError((result.error?.code as DirectSaleErrorCode | undefined) ?? 'UNKNOWN', result.error?.details ?? []);
  }
}
