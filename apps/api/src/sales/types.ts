import type { Discount, SaleWarning } from '@retail-pos/core';
import type { PaymentMethod } from '../customers/types';

export interface SaleLineRecord {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  gross: number;
  discountAmount: number;
  net: number;
  cost: number;
}

export interface SaleRecord {
  id: string;
  branchId: string;
  /** Number printed on the bill, per branch. */
  receiptNo: string;
  /** Id generated on the device; makes retries safe. */
  clientId: string;
  cashierId: string;
  customerId?: string;
  soldAt: string;
  createdAt: string;
  lines: SaleLineRecord[];
  subtotal: number;
  itemDiscountTotal: number;
  billDiscount: number;
  loyaltyRedeemed: number;
  loyaltyRedeemedAmount: number;
  netTotal: number;
  costTotal: number;
  profit: number;
  loyaltyEarned: number;
  payments: Array<{ method: PaymentMethod; amount: number }>;
  creditAmount: number;
  warnings: SaleWarning[];
  status: 'COMPLETED';
}

export interface ReturnLineRecord {
  /** 1-based position of the line on the bill. */
  lineNo: number;
  productId: string;
  name: string;
  quantity: number;
  /** Value of these goods in money paid + points spent. */
  refundBase: number;
  cost: number;
  /** False when the goods came back damaged and went straight out of stock again. */
  restocked: boolean;
}

export interface SaleReturnRecord {
  id: string;
  branchId: string;
  saleId: string;
  /** `<receiptNo>-R<n>`, e.g. 000012-R1. */
  returnNo: string;
  /** Id generated on the device; makes retries safe. */
  clientId: string;
  userId: string;
  createdAt: string;
  reason?: string;
  lines: ReturnLineRecord[];
  /** Money going back: creditReversed + cashRefund. */
  refundTotal: number;
  creditReversed: number;
  cashRefund: number;
  refundMethod: PaymentMethod;
  pointsRestored: number;
  /** Signed points written as a REVERSAL: negative = points taken back. */
  loyaltyAdjustment: number;
  costReturned: number;
}

export interface ReturnInput {
  clientId: string;
  items: Array<{ lineNo: number; quantity: number; restock?: boolean }>;
  refundMethod?: PaymentMethod;
  reason?: string;
}

export interface SaleRepository {
  insertSale(sale: SaleRecord): Promise<void>;
  findSale(branchId: string, id: string): Promise<SaleRecord | undefined>;
  /** Like findSale, but locks the bill until the transaction ends so two returns of one bill take turns. */
  findSaleForUpdate(branchId: string, id: string): Promise<SaleRecord | undefined>;
  insertReturn(r: SaleReturnRecord): Promise<void>;
  findReturnByClientId(branchId: string, clientId: string): Promise<SaleReturnRecord | undefined>;
  listReturns(branchId: string, saleId: string): Promise<SaleReturnRecord[]>;
  listCustomerReturns(branchId: string, customerId: string): Promise<SaleReturnRecord[]>;
  findByClientId(branchId: string, clientId: string): Promise<SaleRecord | undefined>;
  /** Newest bills first. `search` matches part of the receipt number OR a bill whose customer id is in `customerIds` (plain text, case ignored). */
  listSales(branchId: string, opts?: { limit?: number; search?: string; customerIds?: string[] }): Promise<SaleRecord[]>;
  /** Bills sold from `from` (inclusive) up to `to` (exclusive), by the time of sale. */
  listSalesBetween(branchId: string, from: string, to: string): Promise<SaleRecord[]>;
  /** Returns made in the same window, by the time they were recorded. */
  listReturnsBetween(branchId: string, from: string, to: string): Promise<SaleReturnRecord[]>;
  listCustomerSales(branchId: string, customerId: string): Promise<SaleRecord[]>;
  nextReceiptNo(branchId: string): Promise<number>;
}

export interface SaleInput {
  clientId: string;
  customerId?: string;
  items: Array<{ productId: string; quantity: number; discount?: Discount }>;
  billDiscount?: Discount;
  redeemPoints?: number;
  payments: Array<{ method: PaymentMethod; amount: number }>;
  creditAmount?: number;
  soldAt?: string;
}
