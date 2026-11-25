import { UniqueViolationError } from '../store';
import type { InMemoryJournalRepository } from '../sync/in-memory';
import type { CustomerRecord, CustomerRepository, LedgerEntryRecord, LoyaltyTxRecord } from './types';

export class InMemoryCustomerRepository implements CustomerRepository {
  private customers: CustomerRecord[] = [];
  private ledger: LedgerEntryRecord[] = [];
  private loyalty: LoyaltyTxRecord[] = [];

  constructor(private readonly journal?: InMemoryJournalRepository) {}

  snapshot() {
    return structuredClone({ c: this.customers, l: this.ledger, y: this.loyalty });
  }
  restore(s: ReturnType<InMemoryCustomerRepository['snapshot']>): void {
    this.customers = s.c;
    this.ledger = s.l;
    this.loyalty = s.y;
  }

  async insertCustomer(c: CustomerRecord) {
    if (this.customers.some((x) => x.branchId === c.branchId && x.phone === c.phone)) {
      throw new UniqueViolationError('customers_branch_phone_uq');
    }
    this.customers.push({ ...c });
    await this.journal?.record(c.branchId, 'CUSTOMER', c.id);
  }
  async findCustomer(branchId: string, id: string) {
    return this.customers.find((c) => c.branchId === branchId && c.id === id);
  }
  /** Same as findCustomer; PostgreSQL also locks the row until the transaction ends. */
  async findCustomerForUpdate(branchId: string, id: string) {
    return this.findCustomer(branchId, id);
  }
  async findCustomerByPhone(branchId: string, phone: string) {
    return this.customers.find((c) => c.branchId === branchId && c.phone === phone);
  }
  async listCustomers(branchId: string) {
    return this.customers.filter((c) => c.branchId === branchId);
  }
  async insertLedger(e: LedgerEntryRecord) {
    if (e.clientId !== undefined && this.ledger.some((x) => x.branchId === e.branchId && x.clientId === e.clientId)) {
      throw new UniqueViolationError('customer_ledger_client_uq');
    }
    this.ledger.push({ ...e });
    await this.journal?.record(e.branchId, 'CUSTOMER', e.customerId);
  }
  async findLedgerByClientId(branchId: string, clientId: string) {
    const e = this.ledger.find((x) => x.branchId === branchId && x.clientId === clientId);
    return e && { ...e };
  }
  async listLedger(branchId: string, customerId: string) {
    return this.ledger.filter((e) => e.branchId === branchId && e.customerId === customerId);
  }
  async listBalances(branchId: string) {
    const totals = new Map<string, number>();
    for (const e of this.ledger) if (e.branchId === branchId) totals.set(e.customerId, (totals.get(e.customerId) ?? 0) + e.amount);
    return [...totals.entries()].map(([customerId, balance]) => ({ customerId, balance }));
  }
  async listPaymentsBetween(branchId: string, from: string, to: string) {
    return this.ledger.filter((e) => e.branchId === branchId && e.type === 'PAYMENT' && e.createdAt >= from && e.createdAt < to).map((e) => ({ ...e }));
  }
  async insertLoyalty(t: LoyaltyTxRecord) {
    this.loyalty.push({ ...t });
    await this.journal?.record(t.branchId, 'CUSTOMER', t.customerId);
  }
  async listLoyalty(branchId: string, customerId: string) {
    return this.loyalty.filter((t) => t.branchId === branchId && t.customerId === customerId);
  }
}
