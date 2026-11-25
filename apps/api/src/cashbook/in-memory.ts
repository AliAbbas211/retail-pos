import { UniqueViolationError } from '../store';
import type { CashClosingRecord, CashEntryRecord, CashbookRepository } from './types';

export class InMemoryCashbookRepository implements CashbookRepository {
  private entries: CashEntryRecord[] = [];
  private closings: CashClosingRecord[] = [];

  snapshot() {
    return structuredClone({ e: this.entries, c: this.closings });
  }
  restore(s: ReturnType<InMemoryCashbookRepository['snapshot']>): void {
    this.entries = s.e;
    this.closings = s.c;
  }

  async insertEntry(e: CashEntryRecord) {
    if (this.entries.some((x) => x.branchId === e.branchId && x.clientId === e.clientId)) throw new UniqueViolationError('cash_entries_branch_client_uq');
    this.entries.push(structuredClone(e));
  }
  async findEntryByClientId(branchId: string, clientId: string) {
    const e = this.entries.find((x) => x.branchId === branchId && x.clientId === clientId);
    return e && structuredClone(e);
  }
  async listEntriesBetween(branchId: string, from: string, to: string) {
    return this.entries
      .filter((x) => x.branchId === branchId && x.createdAt >= from && x.createdAt < to)
      .map((x) => structuredClone(x));
  }
  async insertClosing(c: CashClosingRecord) {
    if (this.closings.some((x) => x.branchId === c.branchId && x.clientId === c.clientId)) throw new UniqueViolationError('cash_closings_branch_client_uq');
    if (this.closings.some((x) => x.branchId === c.branchId && x.businessDate === c.businessDate)) throw new UniqueViolationError('cash_closings_branch_date_uq');
    this.closings.push(structuredClone(c));
  }
  async findClosingByClientId(branchId: string, clientId: string) {
    const c = this.closings.find((x) => x.branchId === branchId && x.clientId === clientId);
    return c && structuredClone(c);
  }
  async findClosingByDate(branchId: string, businessDate: string) {
    const c = this.closings.find((x) => x.branchId === branchId && x.businessDate === businessDate);
    return c && structuredClone(c);
  }
  async findClosingFromDate(branchId: string, date: string) {
    const c = this.sorted(branchId).reverse().find((x) => x.businessDate >= date);
    return c && structuredClone(c);
  }
  async findLastClosingBefore(branchId: string, date: string) {
    const c = this.sorted(branchId).reverse().find((x) => x.businessDate < date);
    return c && structuredClone(c);
  }
  async listClosings(branchId: string) {
    return this.sorted(branchId).reverse().map((x) => structuredClone(x));
  }
  private sorted(branchId: string): CashClosingRecord[] {
    return this.closings.filter((x) => x.branchId === branchId).sort((a, b) => a.businessDate.localeCompare(b.businessDate));
  }
}
