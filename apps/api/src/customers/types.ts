export type PaymentMethod = 'CASH' | 'CARD' | 'EASYPAISA' | 'JAZZCASH' | 'BANK_TRANSFER';
export const PAYMENT_METHODS: readonly PaymentMethod[] = ['CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER'];

export interface CustomerRecord {
  id: string;
  branchId: string;
  name: string;
  phone: string;
  /** Highest udhaar balance allowed, in paisa. No limit when absent. */
  creditLimit?: number;
  createdAt: string;
}

export interface LedgerEntryRecord {
  id: string;
  branchId: string;
  customerId: string;
  type: 'SALE' | 'PAYMENT' | 'RETURN';
  /** Signed paisa: a credit sale adds, a payment or a return subtracts. */
  amount: number;
  saleId?: string;
  method?: PaymentMethod;
  /** The phone's own id of a payment, so the same payment sent twice counts once. */
  clientId?: string;
  createdAt: string;
}

export interface LoyaltyTxRecord {
  id: string;
  branchId: string;
  customerId: string;
  type: 'EARN' | 'REDEEM' | 'REVERSAL' | 'RESTORE';
  /** Signed points. */
  points: number;
  saleId?: string;
  createdAt: string;
}

export interface CustomerView extends CustomerRecord {
  udhaarBalance: number;
  points: number;
}

export interface CustomerRepository {
  insertCustomer(c: CustomerRecord): Promise<void>;
  findCustomer(branchId: string, id: string): Promise<CustomerRecord | undefined>;
  /** Like findCustomer, but locks the row until the transaction ends (credit limit, loyalty and daily-limit checks). */
  findCustomerForUpdate(branchId: string, id: string): Promise<CustomerRecord | undefined>;
  findCustomerByPhone(branchId: string, phone: string): Promise<CustomerRecord | undefined>;
  listCustomers(branchId: string): Promise<CustomerRecord[]>;
  insertLedger(e: LedgerEntryRecord): Promise<void>;
  findLedgerByClientId(branchId: string, clientId: string): Promise<LedgerEntryRecord | undefined>;
  listLedger(branchId: string, customerId: string): Promise<LedgerEntryRecord[]>;
  /** What each customer owes (sum of their ledger), only customers with ledger rows. */
  listBalances(branchId: string): Promise<Array<{ customerId: string; balance: number }>>;
  /** Udhaar payments received from `from` (inclusive) up to `to` (exclusive), all customers. */
  listPaymentsBetween(branchId: string, from: string, to: string): Promise<LedgerEntryRecord[]>;
  insertLoyalty(t: LoyaltyTxRecord): Promise<void>;
  listLoyalty(branchId: string, customerId: string): Promise<LoyaltyTxRecord[]>;
}
