import { UniqueViolationError } from '../store';
import type { SaleRecord, SaleRepository, SaleReturnRecord } from './types';

export class InMemorySaleRepository implements SaleRepository {
  private sales: SaleRecord[] = [];
  private returns: SaleReturnRecord[] = [];
  private counters = new Map<string, number>();

  snapshot() {
    return structuredClone({ s: this.sales, r: this.returns, c: [...this.counters.entries()] });
  }
  restore(s: ReturnType<InMemorySaleRepository['snapshot']>): void {
    this.sales = s.s;
    this.returns = s.r;
    this.counters = new Map(s.c);
  }

  async insertSale(sale: SaleRecord) {
    if (this.sales.some((s) => s.branchId === sale.branchId && s.clientId === sale.clientId)) {
      throw new UniqueViolationError('sales_branch_client_uq');
    }
    if (this.sales.some((s) => s.branchId === sale.branchId && s.receiptNo === sale.receiptNo)) {
      throw new UniqueViolationError('sales_branch_receipt_uq');
    }
    this.sales.push(structuredClone(sale));
  }
  async findSale(branchId: string, id: string) {
    const s = this.sales.find((x) => x.branchId === branchId && x.id === id);
    return s && structuredClone(s);
  }
  async findSaleForUpdate(branchId: string, id: string) {
    return this.findSale(branchId, id);
  }
  async insertReturn(r: SaleReturnRecord) {
    if (this.returns.some((x) => x.branchId === r.branchId && x.clientId === r.clientId)) {
      throw new UniqueViolationError('sale_returns_branch_client_uq');
    }
    if (this.returns.some((x) => x.saleId === r.saleId && x.returnNo === r.returnNo)) {
      throw new UniqueViolationError('sale_returns_sale_no_uq');
    }
    this.returns.push(structuredClone(r));
  }
  async findReturnByClientId(branchId: string, clientId: string) {
    const r = this.returns.find((x) => x.branchId === branchId && x.clientId === clientId);
    return r && structuredClone(r);
  }
  async listReturns(branchId: string, saleId: string) {
    return this.returns.filter((x) => x.branchId === branchId && x.saleId === saleId).map((x) => structuredClone(x));
  }
  async listCustomerReturns(branchId: string, customerId: string) {
    const mine = new Set(this.sales.filter((s) => s.branchId === branchId && s.customerId === customerId).map((s) => s.id));
    return this.returns.filter((x) => x.branchId === branchId && mine.has(x.saleId)).map((x) => structuredClone(x));
  }
  async findByClientId(branchId: string, clientId: string) {
    const s = this.sales.find((x) => x.branchId === branchId && x.clientId === clientId);
    return s && structuredClone(s);
  }
  async listSales(branchId: string, opts: { limit?: number; search?: string; customerIds?: string[] } = {}) {
    const needle = opts.search?.trim().toLowerCase();
    const byName = new Set(opts.customerIds ?? []);
    const found = this.sales
      .filter((s) => s.branchId === branchId && (!needle || s.receiptNo.toLowerCase().includes(needle) || (s.customerId !== undefined && byName.has(s.customerId))))
      .sort((a, b) => b.soldAt.localeCompare(a.soldAt) || b.receiptNo.localeCompare(a.receiptNo));
    return found.slice(0, opts.limit ?? found.length).map((s) => structuredClone(s));
  }
  async listSalesBetween(branchId: string, from: string, to: string) {
    return this.sales.filter((s) => s.branchId === branchId && s.soldAt >= from && s.soldAt < to).map((s) => structuredClone(s));
  }
  async listReturnsBetween(branchId: string, from: string, to: string) {
    return this.returns.filter((r) => r.branchId === branchId && r.createdAt >= from && r.createdAt < to).map((r) => structuredClone(r));
  }
  async listCustomerSales(branchId: string, customerId: string) {
    return this.sales.filter((s) => s.branchId === branchId && s.customerId === customerId).map((s) => structuredClone(s));
  }
  async nextReceiptNo(branchId: string) {
    const next = (this.counters.get(branchId) ?? 0) + 1;
    this.counters.set(branchId, next);
    return next;
  }
}
