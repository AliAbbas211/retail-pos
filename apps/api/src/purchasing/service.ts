import { randomUUID } from 'node:crypto';
import {
  calculatePurchase,
  calculatePurchaseReturn,
  emptyPurchaseReturnHistory,
  isLooseUnit,
  remainingPurchaseReturnable,
  stockOnHand,
  type PurchaseReturnHistory,
} from '@retail-pos/core';
import { PAYMENT_METHODS, type PaymentMethod } from '../customers/types';
import type { ProductRecord } from '../products/types';
import type { Staff } from '../sales/service';
import { UniqueViolationError, type Repos, type UnitOfWork } from '../store';
import type { PurchaseInput, PurchaseRecord, PurchaseReturnInput, PurchaseReturnRecord, SupplierLedgerRecord, SupplierRecord, SupplierView } from './types';

export type PurchaseErrorCode =
  | 'VALIDATION_FAILED'
  | 'NAME_TAKEN'
  | 'NOT_FOUND'
  | 'SUPPLIER_NOT_FOUND'
  | 'PRODUCT_NOT_FOUND'
  | 'PAYMENT_INVALID'
  | 'PAYMENT_EXCEEDS_BALANCE'
  | 'RETURN_EXCEEDS_BOUGHT'
  | 'INSUFFICIENT_STOCK';

export class PurchaseError extends Error {
  constructor(
    public readonly code: PurchaseErrorCode,
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'PurchaseError';
  }
}

export interface NewSupplier {
  name: string;
  phone?: string;
  address?: string;
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const isPaisa = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;
const milli = (q: number): number => Math.round(q * 1000);
const purchaseNoOf = (n: number): string => `PUR-${String(n).padStart(6, '0')}`;

/** Rebuilds "what already went back" from the stored returns of a purchase. */
function historyOf(purchase: { lines: Array<{ quantity: number; net: number }> }, returns: PurchaseReturnRecord[]): PurchaseReturnHistory {
  const history = emptyPurchaseReturnHistory(purchase);
  for (const ret of returns) {
    for (const l of ret.lines) {
      const h = history.lines[l.lineNo - 1]!;
      h.quantity = (milli(h.quantity) + milli(l.quantity)) / 1000;
      h.credit += l.credit;
    }
  }
  return history;
}

export class PurchasingService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly now: () => Date,
  ) {}

  // ------------------------------------------------------------ suppliers
  async createSupplier(branchId: string, input: NewSupplier): Promise<SupplierView> {
    const name = (input.name ?? '').trim();
    const phone = input.phone?.trim();
    const address = input.address?.trim();
    const errors: string[] = [];
    if (name.length === 0) errors.push('NAME_REQUIRED');
    else if (name.length > 120) errors.push('NAME_TOO_LONG');
    if (phone !== undefined && phone.length > 30) errors.push('PHONE_INVALID');
    if (address !== undefined && address.length > 300) errors.push('ADDRESS_INVALID');
    if (errors.length > 0) throw new PurchaseError('VALIDATION_FAILED', errors);

    try {
      return await this.uow.run(async (r) => {
        if (await r.purchasing.findSupplierByName(branchId, name)) throw new PurchaseError('NAME_TAKEN');
        const record: SupplierRecord = {
          id: randomUUID(),
          branchId,
          name,
          ...(phone && { phone }),
          ...(address && { address }),
          createdAt: this.now().toISOString(),
        };
        await r.purchasing.insertSupplier(record);
        return this.view(r, record);
      });
    } catch (err) {
      if (err instanceof UniqueViolationError) throw new PurchaseError('NAME_TAKEN');
      throw err;
    }
  }

  async getSupplier(branchId: string, id: string): Promise<SupplierView> {
    return this.uow.run(async (r) => this.view(r, await this.mustFindSupplier(r, branchId, id)));
  }

  async listSuppliers(branchId: string, filter: { search?: string }): Promise<SupplierView[]> {
    return this.uow.run(async (r) => {
      const search = filter.search?.trim().toLowerCase();
      const matches = (await r.purchasing.listSuppliers(branchId)).filter(
        (s) => !search || s.name.toLowerCase().includes(search) || (s.phone ?? '').includes(search),
      );
      const views = await Promise.all(matches.map((s) => this.view(r, s)));
      return views.sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  /** Statement, oldest first, each row with the running balance (what we owe) after it. */
  async ledger(branchId: string, id: string): Promise<Array<SupplierLedgerRecord & { balance: number }>> {
    return this.uow.run(async (r) => {
      await this.mustFindSupplier(r, branchId, id);
      let running = 0;
      return (await r.purchasing.listSupplierLedger(branchId, id)).map((e) => {
        running += e.amount;
        return { ...e, balance: running };
      });
    });
  }

  /** We pay the supplier some or all of what we owe. */
  async paySupplier(branchId: string, id: string, input: { amount: number; method: PaymentMethod; note?: string }): Promise<SupplierView> {
    const { amount, method, note } = input;
    if (!Number.isInteger(amount) || amount <= 0 || !PAYMENT_METHODS.includes(method) || (note !== undefined && (typeof note !== 'string' || note.length > 500))) {
      throw new PurchaseError('PAYMENT_INVALID');
    }
    return this.uow.run(async (r) => {
      // Lock the supplier so two payments (or a payment and a purchase) at once cannot both use the same balance.
      const supplier = await r.purchasing.findSupplierForUpdate(branchId, id);
      if (!supplier) throw new PurchaseError('NOT_FOUND');
      const balance = sum((await r.purchasing.listSupplierLedger(branchId, id)).map((e) => e.amount));
      if (amount > balance) throw new PurchaseError('PAYMENT_EXCEEDS_BALANCE');
      await r.purchasing.insertSupplierLedger({
        id: randomUUID(),
        branchId,
        supplierId: id,
        type: 'PAYMENT',
        amount: -amount,
        method,
        ...(note && { note }),
        createdAt: this.now().toISOString(),
      });
      return this.view(r, supplier);
    });
  }

  // ------------------------------------------------------------ purchases
  /**
   * Buys stock from a supplier. Stock, new cost price, supplier statement and the purchase record are written
   * in ONE transaction. The supplier is locked, so purchases and payments of one supplier take turns.
   */
  async createPurchase(staff: Staff, input: PurchaseInput): Promise<{ purchase: PurchaseRecord; created: boolean }> {
    const { branchId } = staff;
    if (!input.clientId) throw new PurchaseError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);

    const replay = await this.uow.run((r) => r.purchasing.findPurchaseByClientId(branchId, input.clientId));
    if (replay) return { purchase: replay, created: false };

    this.validateShape(input);

    try {
      return await this.uow.run((r) => this.write(r, staff, input));
    } catch (err) {
      if (err instanceof UniqueViolationError && err.constraint === 'purchases_branch_client_uq') {
        const winner = await this.uow.run((r) => r.purchasing.findPurchaseByClientId(branchId, input.clientId));
        if (winner) return { purchase: winner, created: false };
      }
      throw err;
    }
  }

  async getPurchase(branchId: string, id: string): Promise<PurchaseRecord> {
    return this.uow.run(async (r) => {
      const p = await r.purchasing.findPurchase(branchId, id);
      if (!p) throw new PurchaseError('NOT_FOUND');
      return p;
    });
  }

  async listPurchases(branchId: string, filter: { supplierId?: string }): Promise<PurchaseRecord[]> {
    return this.uow.run((r) => r.purchasing.listPurchases(branchId, filter.supplierId));
  }

  private validateShape(input: PurchaseInput): void {
    const errors = new Set<string>();
    const items = Array.isArray(input.items) ? input.items : [];
    if (items.length === 0) errors.add('EMPTY_PURCHASE');
    const seen = new Set<string>();
    let linesOk = items.length > 0;
    for (const item of items) {
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
        errors.add('QUANTITY_INVALID');
        linesOk = false;
      }
      if (!isPaisa(item.unitCost)) {
        errors.add('COST_INVALID');
        linesOk = false;
      }
      if (item.newSalePrice !== undefined && !isPaisa(item.newSalePrice)) errors.add('PRICE_INVALID');
      if (seen.has(item.productId)) errors.add('PRODUCT_REPEATED');
      seen.add(item.productId);
    }
    const discountOk = input.discount === undefined || isPaisa(input.discount);
    const paidOk = input.paid === undefined || isPaisa(input.paid);
    if (!discountOk) errors.add('DISCOUNT_INVALID');
    if (!paidOk) errors.add('PAID_INVALID');
    if (input.paymentMethod !== undefined && !PAYMENT_METHODS.includes(input.paymentMethod)) errors.add('PAYMENT_METHOD_INVALID');
    if (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 500)) errors.add('NOTE_INVALID');
    if (input.supplierInvoiceNo !== undefined && (typeof input.supplierInvoiceNo !== 'string' || input.supplierInvoiceNo.length > 100)) errors.add('INVOICE_NO_INVALID');

    if (linesOk && discountOk && paidOk) {
      const subtotal = sum(items.map((i) => Math.round(i.unitCost * i.quantity)));
      const discount = input.discount ?? 0;
      if (discount > subtotal) errors.add('DISCOUNT_TOO_BIG');
      else if ((input.paid ?? 0) > subtotal - discount) errors.add('PAID_TOO_BIG');
    }
    if (errors.size > 0) throw new PurchaseError('VALIDATION_FAILED', [...errors]);
  }

  private async write(r: Repos, staff: Staff, input: PurchaseInput): Promise<{ purchase: PurchaseRecord; created: boolean }> {
    const { branchId } = staff;
    const supplier = await r.purchasing.findSupplierForUpdate(branchId, input.supplierId);
    if (!supplier) throw new PurchaseError('SUPPLIER_NOT_FOUND');

    const products: ProductRecord[] = [];
    for (const item of input.items) {
      const product = await r.products.findProduct(branchId, item.productId);
      if (!product) throw new PurchaseError('PRODUCT_NOT_FOUND');
      if (!isLooseUnit(product.unit) && !Number.isInteger(item.quantity)) throw new PurchaseError('VALIDATION_FAILED', ['QUANTITY_INVALID']);
      products.push(product);
    }

    const discount = input.discount ?? 0;
    const paid = input.paid ?? 0;
    const calc = calculatePurchase(input.items.map((i) => ({ quantity: i.quantity, unitCost: i.unitCost })), discount, paid);
    const createdAt = this.now().toISOString();
    const purchaseId = randomUUID();
    const purchase: PurchaseRecord = {
      id: purchaseId,
      branchId,
      purchaseNo: purchaseNoOf(await r.purchasing.nextPurchaseNo(branchId)),
      clientId: input.clientId,
      supplierId: supplier.id,
      ...(input.supplierInvoiceNo && { supplierInvoiceNo: input.supplierInvoiceNo }),
      userId: staff.id,
      createdAt,
      lines: calc.lines.map((l, i) => ({
        productId: products[i]!.id,
        name: products[i]!.name,
        quantity: l.quantity,
        unitCost: l.unitCost,
        gross: l.gross,
        discountShare: l.discountShare,
        net: l.net,
      })),
      subtotal: calc.subtotal,
      discount: calc.discount,
      total: calc.total,
      paid: calc.paid,
      credit: calc.credit,
      ...(calc.paid > 0 && { paymentMethod: input.paymentMethod ?? 'CASH' }),
      ...(input.note && { note: input.note }),
    };

    for (const [i, line] of calc.lines.entries()) {
      const product = products[i]!;
      await r.products.insertMovement({ id: randomUUID(), branchId, productId: product.id, quantity: line.quantity, kind: 'PURCHASE', createdAt });

      // The item now costs what this purchase really cost per unit (after the bill discount).
      const newCost = line.effectiveUnitCost;
      const newSale = input.items[i]!.newSalePrice ?? product.salePrice;
      if (newCost !== product.costPrice || newSale !== product.salePrice) {
        await r.products.updateProduct({ ...product, costPrice: newCost, salePrice: newSale });
        await r.products.insertPriceChange({
          id: randomUUID(),
          branchId,
          productId: product.id,
          oldCostPrice: product.costPrice,
          newCostPrice: newCost,
          oldSalePrice: product.salePrice,
          newSalePrice: newSale,
          changedBy: staff.id,
          createdAt,
        });
      }
    }

    await r.purchasing.insertPurchase(purchase);
    if (calc.total > 0) {
      await r.purchasing.insertSupplierLedger({ id: randomUUID(), branchId, supplierId: supplier.id, type: 'PURCHASE', amount: calc.total, purchaseId, createdAt });
    }
    if (calc.paid > 0) {
      await r.purchasing.insertSupplierLedger({
        id: randomUUID(),
        branchId,
        supplierId: supplier.id,
        type: 'PAYMENT',
        amount: -calc.paid,
        purchaseId,
        method: purchase.paymentMethod!,
        createdAt,
      });
    }
    return { purchase, created: true };
  }

  // ------------------------------------------------------------ returns to the supplier (maal wapsi)
  /**
   * Sends goods of one purchase back. Stock, the supplier statement and the return record are written in ONE
   * transaction. The purchase is locked, so two returns of it take turns and can never return more than was bought.
   */
  async createPurchaseReturn(staff: Staff, purchaseId: string, input: PurchaseReturnInput): Promise<{ ret: PurchaseReturnRecord; created: boolean }> {
    const { branchId } = staff;
    if (!input.clientId) throw new PurchaseError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);

    const replay = await this.uow.run((r) => r.purchasing.findPurchaseReturnByClientId(branchId, input.clientId));
    if (replay) return { ret: replay, created: false };

    this.validateReturnShape(input);

    try {
      return await this.uow.run((r) => this.writeReturn(r, staff, purchaseId, input));
    } catch (err) {
      if (err instanceof UniqueViolationError && err.constraint === 'purchase_returns_branch_client_uq') {
        const winner = await this.uow.run((r) => r.purchasing.findPurchaseReturnByClientId(branchId, input.clientId));
        if (winner) return { ret: winner, created: false };
      }
      throw err;
    }
  }

  async listPurchaseReturns(branchId: string, purchaseId: string): Promise<PurchaseReturnRecord[]> {
    return this.uow.run(async (r) => {
      if (!(await r.purchasing.findPurchase(branchId, purchaseId))) throw new PurchaseError('NOT_FOUND');
      return r.purchasing.listPurchaseReturns(branchId, purchaseId);
    });
  }

  private validateReturnShape(input: PurchaseReturnInput): void {
    const errors = new Set<string>();
    const items = Array.isArray(input.items) ? input.items : [];
    if (items.length === 0) errors.add('EMPTY_RETURN');
    const seen = new Set<number>();
    for (const item of items) {
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) errors.add('QUANTITY_INVALID');
      if (!Number.isInteger(item.lineNo) || item.lineNo < 1) errors.add('LINE_INVALID');
      else if (seen.has(item.lineNo)) errors.add('LINE_REPEATED');
      seen.add(item.lineNo);
    }
    if (input.refundReceived !== undefined && !isPaisa(input.refundReceived)) errors.add('REFUND_INVALID');
    if (input.refundMethod !== undefined && !PAYMENT_METHODS.includes(input.refundMethod)) errors.add('REFUND_METHOD_INVALID');
    if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > 500)) errors.add('REASON_INVALID');
    if (errors.size > 0) throw new PurchaseError('VALIDATION_FAILED', [...errors]);
  }

  private async writeReturn(r: Repos, staff: Staff, purchaseId: string, input: PurchaseReturnInput): Promise<{ ret: PurchaseReturnRecord; created: boolean }> {
    const { branchId } = staff;
    const purchase = await r.purchasing.findPurchaseForUpdate(branchId, purchaseId);
    if (!purchase) throw new PurchaseError('NOT_FOUND');
    if (input.items.some((i) => i.lineNo > purchase.lines.length)) throw new PurchaseError('VALIDATION_FAILED', ['LINE_INVALID']);
    // Same supplier row lock as purchases and payments, so the balance cannot change under us.
    await r.purchasing.findSupplierForUpdate(branchId, purchase.supplierId);

    // Whole pieces only for items sold by the piece.
    const products: ProductRecord[] = [];
    for (const item of input.items) {
      const product = await r.products.findProduct(branchId, purchase.lines[item.lineNo - 1]!.productId);
      if (!product) throw new PurchaseError('PRODUCT_NOT_FOUND');
      if (!isLooseUnit(product.unit) && !Number.isInteger(item.quantity)) throw new PurchaseError('VALIDATION_FAILED', ['QUANTITY_INVALID']);
      products.push(product);
    }

    const earlier = await r.purchasing.listPurchaseReturns(branchId, purchase.id);
    const returnable = { lines: purchase.lines.map((l) => ({ quantity: l.quantity, net: l.net })) };
    const history = historyOf(returnable, earlier);
    const left = remainingPurchaseReturnable(returnable, history);
    const tooMany = input.items.filter((i) => milli(i.quantity) > milli(left[i.lineNo - 1]!)).map((i) => String(i.lineNo));
    if (tooMany.length > 0) throw new PurchaseError('RETURN_EXCEEDS_BOUGHT', tooMany);

    // The goods must really be on the shelf to go back.
    const short: string[] = [];
    for (const [idx, item] of input.items.entries()) {
      const onHand = stockOnHand(await r.products.listMovements(branchId, products[idx]!.id));
      if (milli(item.quantity) > milli(onHand)) short.push(products[idx]!.name);
    }
    if (short.length > 0) throw new PurchaseError('INSUFFICIENT_STOCK', short);

    const calc = calculatePurchaseReturn(returnable, history, input.items);
    const refundReceived = input.refundReceived ?? 0;
    if (refundReceived > calc.creditTotal) throw new PurchaseError('VALIDATION_FAILED', ['REFUND_TOO_BIG']);

    const createdAt = this.now().toISOString();
    const ret: PurchaseReturnRecord = {
      id: randomUUID(),
      branchId,
      purchaseId: purchase.id,
      returnNo: `${purchase.purchaseNo}-R${earlier.length + 1}`,
      clientId: input.clientId,
      userId: staff.id,
      createdAt,
      ...(input.reason !== undefined && input.reason !== '' && { reason: input.reason }),
      lines: calc.lines.map((l) => ({
        lineNo: l.lineNo,
        productId: purchase.lines[l.lineNo - 1]!.productId,
        name: purchase.lines[l.lineNo - 1]!.name,
        quantity: l.quantity,
        credit: l.credit,
      })),
      creditTotal: calc.creditTotal,
      refundReceived,
      ...(refundReceived > 0 && { refundMethod: input.refundMethod ?? 'CASH' }),
    };

    await r.purchasing.insertPurchaseReturn(ret);
    for (const line of ret.lines) {
      await r.products.insertMovement({ id: randomUUID(), branchId, productId: line.productId, quantity: -line.quantity, kind: 'RETURN_TO_SUPPLIER', createdAt });
    }
    if (ret.creditTotal > 0) {
      await r.purchasing.insertSupplierLedger({ id: randomUUID(), branchId, supplierId: purchase.supplierId, type: 'RETURN', amount: -ret.creditTotal, purchaseId: purchase.id, createdAt });
    }
    if (refundReceived > 0) {
      await r.purchasing.insertSupplierLedger({ id: randomUUID(), branchId, supplierId: purchase.supplierId, type: 'REFUND', amount: refundReceived, purchaseId: purchase.id, method: ret.refundMethod!, createdAt });
    }
    return { ret, created: true };
  }

  private async mustFindSupplier(r: Repos, branchId: string, id: string): Promise<SupplierRecord> {
    const s = await r.purchasing.findSupplier(branchId, id);
    if (!s) throw new PurchaseError('NOT_FOUND');
    return s;
  }

  private async view(r: Repos, s: SupplierRecord): Promise<SupplierView> {
    const ledger = await r.purchasing.listSupplierLedger(s.branchId, s.id);
    return { ...s, payable: sum(ledger.map((e) => e.amount)) };
  }
}
