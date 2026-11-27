import { UniqueViolationError } from '../store';
import type { CustomerAccountRecord, CustomerAccountRepository } from './types';

export class InMemoryCustomerAccountRepository implements CustomerAccountRepository {
  private accounts: CustomerAccountRecord[] = [];

  snapshot() {
    return structuredClone(this.accounts);
  }
  restore(s: ReturnType<InMemoryCustomerAccountRepository['snapshot']>): void {
    this.accounts = s;
  }

  async insert(a: CustomerAccountRecord) {
    if (this.accounts.some((x) => x.phone === a.phone)) throw new UniqueViolationError('customer_accounts_phone_uq');
    this.accounts.push(structuredClone(a));
  }

  async findByPhone(phone: string) {
    const a = this.accounts.find((x) => x.phone === phone);
    return a && structuredClone(a);
  }

  async findById(id: string) {
    const a = this.accounts.find((x) => x.id === id);
    return a && structuredClone(a);
  }

  async save(a: CustomerAccountRecord) {
    const i = this.accounts.findIndex((x) => x.id === a.id);
    if (i >= 0) this.accounts[i] = structuredClone(a);
  }
}
