import {
  SYNC_SETTLE_MS,
  can,
  formatCursor,
  parseCursor,
  safeCursor,
  validateBatch,
  validateOp,
  type LoyaltyConfig,
  type Permission,
  type Role,
  type SyncOpType,
} from '@retail-pos/core';
import { CashbookError, type CashbookService } from '../cashbook/service';
import type { CashEntryInput } from '../cashbook/types';
import { CustomerError, type CustomerService } from '../customers/service';
import type { CustomerView } from '../customers/types';
import type { ProductService } from '../products/service';
import { productForRole, type ShownProduct } from '../products/privacy';
import type { ProductView } from '../products/types';
import { ReturnError, type ReturnsService } from '../sales/returns';
import { SaleError, type SalesService, type Staff } from '../sales/service';
import type { ReturnInput, SaleInput } from '../sales/types';
import { cashEntryBody, customerPaymentBody, returnBody, saleBody } from '../schemas';
import type { SettingsService } from '../settings/service';
import type { UnitOfWork } from '../store';
import { checkSchema } from '../validate';

export type SyncErrorCode = 'VALIDATION_FAILED' | 'CURSOR_INVALID';

export class SyncError extends Error {
  constructor(
    public readonly code: SyncErrorCode,
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'SyncError';
  }
}

/**
 * CREATED   - saved now.
 * DUPLICATE - this clientId was saved before; nothing changed. The phone can treat it as done.
 * REJECTED  - the server refused it for a business reason; sending it again will not help (needs a person to look).
 * RETRY     - a temporary problem on the server; send it again later.
 */
export type SyncStatus = 'CREATED' | 'DUPLICATE' | 'REJECTED' | 'RETRY';

export interface SyncResult {
  clientId: string;
  type: SyncOpType | string;
  status: SyncStatus;
  /** Server id of what was saved (sale, return, cash entry; the customer for a payment). */
  id?: string;
  receiptNo?: string;
  saleId?: string;
  udhaarBalance?: number;
  error?: { code: string; details: string[] };
}

export interface PullResult {
  /** Give this back as `since` next time. */
  cursor: string;
  /** True when this is everything (no `since` was given), false when it is only what changed. */
  full: boolean;
  serverTime: string;
  products: ShownProduct[];
  customers: CustomerView[];
  loyalty: LoyaltyConfig;
}

const PERMISSION_OF: Record<SyncOpType, Permission> = {
  SALE: 'sales.create',
  SALE_RETURN: 'sales.refund',
  CUSTOMER_PAYMENT: 'sales.create',
  CASH_ENTRY: 'cashbook.manage',
};

const isDomainError = (e: unknown): e is { code: string; details: string[] } =>
  e instanceof SaleError || e instanceof ReturnError || e instanceof CustomerError || e instanceof CashbookError;

export interface SyncDeps {
  uow: UnitOfWork;
  products: ProductService;
  customers: CustomerService;
  sales: SalesService;
  returns: ReturnsService;
  cashbook: CashbookService;
  settings: SettingsService;
  now: () => Date;
}

export class SyncService {
  constructor(private readonly d: SyncDeps) {}

  /**
   * Takes what a phone did while offline. Each operation is saved on its own (its own transaction), in the order sent,
   * so one refused bill never blocks the rest. Safe to send again: every operation carries the phone's clientId.
   */
  async push(staff: Staff, ops: unknown): Promise<{ results: SyncResult[]; serverTime: string }> {
    const batchProblem = validateBatch(ops);
    if (batchProblem) throw new SyncError('VALIDATION_FAILED', [batchProblem]);

    const results: SyncResult[] = [];
    for (const op of ops as unknown[]) {
      const problem = validateOp(op);
      if (problem) {
        const o = (op ?? {}) as { clientId?: unknown; type?: unknown };
        results.push({
          clientId: typeof o.clientId === 'string' ? o.clientId : '',
          type: typeof o.type === 'string' ? o.type : '',
          status: 'REJECTED',
          error: { code: 'VALIDATION_FAILED', details: [problem] },
        });
        continue;
      }
      results.push(await this.applyOne(staff, op as { type: SyncOpType; clientId: string; payload: Record<string, unknown> }));
    }
    return { results, serverTime: this.d.now().toISOString() };
  }

  private async applyOne(staff: Staff, op: { type: SyncOpType; clientId: string; payload: Record<string, unknown> }): Promise<SyncResult> {
    const base = { clientId: op.clientId, type: op.type };
    const rejected = (code: string, details: string[] = []): SyncResult => ({ ...base, status: 'REJECTED', error: { code, details } });
    if (!can(staff.role, PERMISSION_OF[op.type])) return rejected('FORBIDDEN');

    try {
      switch (op.type) {
        case 'SALE': {
          const input = { ...op.payload, clientId: op.clientId };
          const bad = checkSchema(input, saleBody);
          if (bad) return rejected('VALIDATION_FAILED', [bad]);
          const { sale, created } = await this.d.sales.createSale(staff, input as unknown as SaleInput);
          return { ...base, status: created ? 'CREATED' : 'DUPLICATE', id: sale.id, receiptNo: sale.receiptNo };
        }
        case 'SALE_RETURN': {
          const { saleClientId, ...rest } = op.payload;
          if (typeof saleClientId !== 'string' || saleClientId.length === 0) return rejected('VALIDATION_FAILED', ['SALE_CLIENT_ID_REQUIRED']);
          const input = { ...rest, clientId: op.clientId };
          const bad = checkSchema(input, returnBody);
          if (bad) return rejected('VALIDATION_FAILED', [bad]);
          const sale = await this.d.uow.run((r) => r.sales.findByClientId(staff.branchId, saleClientId));
          // The bill this return belongs to never reached the server (or was refused): send the bill first.
          if (!sale) return rejected('SALE_NOT_SYNCED', [saleClientId]);
          const { ret, created } = await this.d.returns.createReturn(staff, sale.id, input as unknown as ReturnInput);
          return { ...base, status: created ? 'CREATED' : 'DUPLICATE', id: ret.id, saleId: sale.id };
        }
        case 'CUSTOMER_PAYMENT': {
          const input: Record<string, unknown> = { ...op.payload, clientId: op.clientId };
          const bad = checkSchema(input, customerPaymentBody) ?? (typeof input.customerId === 'string' && input.customerId ? null : 'payload must have required property \'customerId\'');
          if (bad) return rejected('VALIDATION_FAILED', [bad]);
          const { customer, created } = await this.d.customers.takePayment(
            staff.branchId,
            input.customerId as string,
            input.amount as number,
            input.method as never,
            op.clientId,
          );
          return { ...base, status: created ? 'CREATED' : 'DUPLICATE', id: customer.id, udhaarBalance: customer.udhaarBalance };
        }
        case 'CASH_ENTRY': {
          const input = { ...op.payload, clientId: op.clientId };
          const bad = checkSchema(input, cashEntryBody);
          if (bad) return rejected('VALIDATION_FAILED', [bad]);
          const { entry, created } = await this.d.cashbook.addEntry(staff, input as unknown as CashEntryInput);
          return { ...base, status: created ? 'CREATED' : 'DUPLICATE', id: entry.id };
        }
      }
    } catch (err) {
      if (isDomainError(err)) return rejected(err.code, err.details);
      return { ...base, status: 'RETRY', error: { code: 'INTERNAL_ERROR', details: [] } };
    }
  }

  /** Everything (no `since`) or only what changed after the cursor. */
  async pull(branchId: string, rawSince: unknown, role?: Role): Promise<PullResult> {
    const since = parseCursor(rawSince);
    if (since === null) throw new SyncError('CURSOR_INVALID', ['CURSOR_MALFORMED']);

    // Read the newest seq first: a change that lands while we read the rest is simply sent again next time.
    const { maxSeq, fresh, changes } = await this.d.uow.run(async (r) => {
      const max = await r.sync.maxSeq(branchId);
      return {
        maxSeq: max,
        fresh: since > max ? [] : await r.sync.freshSeqs(branchId, since, SYNC_SETTLE_MS),
        changes: since === 0 || since > max ? [] : await r.sync.changedSince(branchId, since),
      };
    });
    // A cursor from the future cannot be ours (database restored, wrong server): the phone must start over.
    if (since > maxSeq) throw new SyncError('CURSOR_INVALID', ['CURSOR_AHEAD_OF_SERVER']);

    const full = since === 0;
    const ids = (entity: 'PRODUCT' | 'CUSTOMER') => changes.filter((c) => c.entity === entity).map((c) => c.entityId);
    const [products, customers, loyalty] = await Promise.all([
      this.d.products.viewsOf(branchId, full ? undefined : ids('PRODUCT')),
      this.d.customers.viewsOf(branchId, full ? undefined : ids('CUSTOMER')),
      this.d.settings.getLoyalty(branchId),
    ]);
    return {
      cursor: formatCursor(safeCursor(since, maxSeq, fresh)),
      full,
      serverTime: this.d.now().toISOString(),
      products: role ? products.map((p) => productForRole(p, role)) : products,
      customers,
      loyalty,
    };
  }
}
