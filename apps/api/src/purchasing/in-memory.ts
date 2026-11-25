import { UniqueViolationError } from '../store';
import type { PurchaseRecord, PurchaseReturnRecord, PurchasingRepository, SupplierLedgerRecord, SupplierRecord } from './types';

export class InMemoryPurchasingRepository implements PurchasingRepository {
  private suppliers: SupplierRecord[] = [];
  private ledger: SupplierLedgerRecord[] = [];
  private purchases: PurchaseRecord[] = [];
  private returns: PurchaseReturnRecord[] = [];
  private counters = new Map<string, number>();

  snapshot() {
    return structuredClone({ s: this.suppliers, l: this.ledger, p: this.purchases, r: this.returns, c: [...this.counters.entries()] });
  }
  restore(s: ReturnType<InMemoryPurchasingRepository['snapshot']>): void {
    this.suppliers = s.s;
    this.ledger = s.l;
    this.purchases = s.p;
    this.returns = s.r;
    this.counters = new Map(s.c);
  }

  async insertSupplier(s: SupplierRecord) {
    if (this.suppliers.some((x) => x.branchId === s.branchId && x.name.toLowerCase() === s.name.toLowerCase())) {
      throw new UniqueViolationError('suppliers_branch_name_uq');
    }
    this.suppliers.push(structuredClone(s));
  }
  async findSupplier(branchId: string, id: string) {
    const s = this.suppliers.find((x) => x.branchId === branchId && x.id === id);
    return s && structuredClone(s);
  }
  async findSupplierForUpdate(branchId: string, id: string) {
    return this.findSupplier(branchId, id);
  }
  async findSupplierByName(branchId: string, name: string) {
    const s = this.suppliers.find((x) => x.branchId === branchId && x.name.toLowerCase() === name.toLowerCase());
    return s && structuredClone(s);
  }
  async listSuppliers(branchId: string) {
    return this.suppliers.filter((x) => x.branchId === branchId).map((x) => structuredClone(x));
  }
  async insertSupplierLedger(e: SupplierLedgerRecord) {
    this.ledger.push(structuredClone(e));
  }
  async listSupplierLedger(branchId: string, supplierId: string) {
    return this.ledger.filter((x) => x.branchId === branchId && x.supplierId === supplierId).map((x) => structuredClone(x));
  }
  async listPayables(branchId: string) {
    const totals = new Map<string, number>();
    for (const e of this.ledger) if (e.branchId === branchId) totals.set(e.supplierId, (totals.get(e.supplierId) ?? 0) + e.amount);
    return [...totals.entries()].map(([supplierId, balance]) => ({ supplierId, balance }));
  }
  async listSupplierMoneyBetween(branchId: string, from: string, to: string) {
    return this.ledger
      .filter((x) => x.branchId === branchId && (x.type === 'PAYMENT' || x.type === 'REFUND') && x.createdAt >= from && x.createdAt < to)
      .map((x) => structuredClone(x));
  }
  async insertPurchase(p: PurchaseRecord) {
    if (this.purchases.some((x) => x.branchId === p.branchId && x.clientId === p.clientId)) {
      throw new UniqueViolationError('purchases_branch_client_uq');
    }
    if (this.purchases.some((x) => x.branchId === p.branchId && x.purchaseNo === p.purchaseNo)) {
      throw new UniqueViolationError('purchases_branch_no_uq');
    }
    this.purchases.push(structuredClone(p));
  }
  async findPurchase(branchId: string, id: string) {
    const p = this.purchases.find((x) => x.branchId === branchId && x.id === id);
    return p && structuredClone(p);
  }
  async findPurchaseForUpdate(branchId: string, id: string) {
    return this.findPurchase(branchId, id);
  }
  async findPurchaseByClientId(branchId: string, clientId: string) {
    const p = this.purchases.find((x) => x.branchId === branchId && x.clientId === clientId);
    return p && structuredClone(p);
  }
  async listPurchases(branchId: string, supplierId?: string) {
    return this.purchases
      .filter((x) => x.branchId === branchId && (supplierId === undefined || x.supplierId === supplierId))
      .map((x) => structuredClone(x))
      .reverse();
  }
  async nextPurchaseNo(branchId: string) {
    const next = (this.counters.get(branchId) ?? 0) + 1;
    this.counters.set(branchId, next);
    return next;
  }
  async insertPurchaseReturn(r: PurchaseReturnRecord) {
    if (this.returns.some((x) => x.branchId === r.branchId && x.clientId === r.clientId)) {
      throw new UniqueViolationError('purchase_returns_branch_client_uq');
    }
    if (this.returns.some((x) => x.purchaseId === r.purchaseId && x.returnNo === r.returnNo)) {
      throw new UniqueViolationError('purchase_returns_purchase_no_uq');
    }
    this.returns.push(structuredClone(r));
  }
  async findPurchaseReturnByClientId(branchId: string, clientId: string) {
    const r = this.returns.find((x) => x.branchId === branchId && x.clientId === clientId);
    return r && structuredClone(r);
  }
  async listPurchaseReturns(branchId: string, purchaseId: string) {
    return this.returns.filter((x) => x.branchId === branchId && x.purchaseId === purchaseId).map((x) => structuredClone(x));
  }
}
