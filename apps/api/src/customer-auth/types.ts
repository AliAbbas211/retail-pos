/** A customer's own self-service login for the ordering app — separate from staff `UserRecord`/JWT. */
export interface CustomerAccountRecord {
  id: string;
  /** The branch whose shop this account orders from. */
  branchId: string;
  /** Links to the same `CustomerRecord` row the in-store cashier flow uses (credit, loyalty, ledger — all shared). */
  customerId: string;
  /** Login id, globally unique (not branch-scoped, same as staff `identifier`). */
  phone: string;
  passwordHash: string;
  createdAt: string;
  failedAttempts: number;
  lockedUntil: string | null;
}

/** What the API may show: never the hash or the lockout bookkeeping. */
export type CustomerAccountView = Omit<CustomerAccountRecord, 'passwordHash' | 'failedAttempts' | 'lockedUntil'>;

export interface CustomerAccountRepository {
  insert(a: CustomerAccountRecord): Promise<void>;
  findByPhone(phone: string): Promise<CustomerAccountRecord | undefined>;
  findById(id: string): Promise<CustomerAccountRecord | undefined>;
  save(a: CustomerAccountRecord): Promise<void>;
}
