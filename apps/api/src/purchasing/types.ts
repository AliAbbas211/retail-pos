import type { PaymentMethod } from '../customers/types';

export interface SupplierRecord {
  id: string;
  branchId: string;
  name: string;
  phone?: string;
  address?: string;
  createdAt: string;
}

export interface SupplierLedgerRecord {
  id: string;
  branchId: string;
  supplierId: string;
  type: 'PURCHASE' | 'PAYMENT' | 'RETURN' | 'REFUND';
  /** Signed paisa: a purchase adds what we owe, a payment or a return subtracts, a refund received adds it back. */
  amount: number;
  purchaseId?: string;
  method?: PaymentMethod;
  note?: string;
  createdAt: string;
}

export interface SupplierView extends SupplierRecord {
  /** What we still owe this supplier (paisa). */
  payable: number;
}

export interface PurchaseLineRecord {
  productId: string;
  name: string;
  quantity: number;
  unitCost: number;
  gross: number;
  discountShare: number;
  net: number;
}

export interface PurchaseRecord {
  id: string;
  branchId: string;
  /** Number of the purchase, per branch: PUR-000001. */
  purchaseNo: string;
  /** Id generated on the device; makes retries safe. */
  clientId: string;
  supplierId: string;
  /** The supplier's own bill number, if any. */
  supplierInvoiceNo?: string;
  userId: string;
  createdAt: string;
  lines: PurchaseLineRecord[];
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  /** Still owed to the supplier from this purchase. */
  credit: number;
  paymentMethod?: PaymentMethod;
  note?: string;
}

export interface PurchaseInput {
  clientId: string;
  supplierId: string;
  supplierInvoiceNo?: string;
  items: Array<{ productId: string; quantity: number; unitCost: number; newSalePrice?: number }>;
  discount?: number;
  paid?: number;
  paymentMethod?: PaymentMethod;
  note?: string;
}

export interface PurchaseReturnLineRecord {
  /** 1-based position on the purchase. */
  lineNo: number;
  productId: string;
  name: string;
  quantity: number;
  /** What the supplier credits us for these goods (paisa). */
  credit: number;
}

export interface PurchaseReturnRecord {
  id: string;
  branchId: string;
  purchaseId: string;
  /** PUR-000001-R1, -R2 ... */
  returnNo: string;
  clientId: string;
  userId: string;
  createdAt: string;
  reason?: string;
  lines: PurchaseReturnLineRecord[];
  /** Total credit: lowers what we owe the supplier. */
  creditTotal: number;
  /** Cash the supplier actually handed back (part of creditTotal). */
  refundReceived: number;
  refundMethod?: PaymentMethod;
}

export interface PurchaseReturnInput {
  clientId: string;
  items: Array<{ lineNo: number; quantity: number }>;
  refundReceived?: number;
  refundMethod?: PaymentMethod;
  reason?: string;
}

export interface PurchasingRepository {
  insertSupplier(s: SupplierRecord): Promise<void>;
  findSupplier(branchId: string, id: string): Promise<SupplierRecord | undefined>;
  /** Like findSupplier, but locks the row until the transaction ends so payments and purchases take turns. */
  findSupplierForUpdate(branchId: string, id: string): Promise<SupplierRecord | undefined>;
  findSupplierByName(branchId: string, name: string): Promise<SupplierRecord | undefined>;
  listSuppliers(branchId: string): Promise<SupplierRecord[]>;
  insertSupplierLedger(e: SupplierLedgerRecord): Promise<void>;
  listSupplierLedger(branchId: string, supplierId: string): Promise<SupplierLedgerRecord[]>;
  /** What we owe each supplier (sum of the statement; negative = the supplier owes us). */
  listPayables(branchId: string): Promise<Array<{ supplierId: string; balance: number }>>;
  /** Payments to suppliers and refunds from suppliers, from `from` (inclusive) up to `to` (exclusive). */
  listSupplierMoneyBetween(branchId: string, from: string, to: string): Promise<SupplierLedgerRecord[]>;
  insertPurchase(p: PurchaseRecord): Promise<void>;
  findPurchase(branchId: string, id: string): Promise<PurchaseRecord | undefined>;
  /** Like findPurchase, but locks the row so two returns of one purchase take turns. */
  findPurchaseForUpdate(branchId: string, id: string): Promise<PurchaseRecord | undefined>;
  findPurchaseByClientId(branchId: string, clientId: string): Promise<PurchaseRecord | undefined>;
  /** Newest first. */
  listPurchases(branchId: string, supplierId?: string): Promise<PurchaseRecord[]>;
  nextPurchaseNo(branchId: string): Promise<number>;
  insertPurchaseReturn(r: PurchaseReturnRecord): Promise<void>;
  findPurchaseReturnByClientId(branchId: string, clientId: string): Promise<PurchaseReturnRecord | undefined>;
  /** Oldest first. */
  listPurchaseReturns(branchId: string, purchaseId: string): Promise<PurchaseReturnRecord[]>;
}
