import type pg from 'pg';
import type { LoyaltyConfig } from '@retail-pos/core';
import type { UserRecord, UserRepository } from '../auth/types';
import type { CashClosingRecord, CashEntryRecord, CashbookRepository } from '../cashbook/types';
import type { CustomerRecord, CustomerRepository, LedgerEntryRecord, LoyaltyTxRecord } from '../customers/types';
import type { PriceChangeRecord, ProductImage, ProductRecord, ProductRepository, StockMovementRecord } from '../products/types';
import type { PurchaseLineRecord, PurchaseRecord, PurchaseReturnRecord, PurchasingRepository, SupplierLedgerRecord, SupplierRecord } from '../purchasing/types';
import type { SaleLineRecord, SaleRecord, SaleRepository, SaleReturnRecord } from '../sales/types';
import type { SettingsRepository } from '../settings/types';
import type { JournalChange, JournalEntity, JournalRepository } from '../sync/types';
import type { OrderLineRecord, OrderRecord, OrderRepository, OrderStatus } from '../orders/types';
import type { CustomerAccountRecord, CustomerAccountRepository } from '../customer-auth/types';
import type { PushTokenRecord, PushTokenRepository } from '../push/types';
import { UniqueViolationError } from '../store';

/** Anything that can run a query: a pool or a single transaction connection. */
export interface Queryable {
  query<R extends pg.QueryResultRow = Record<string, unknown>>(text: string, params?: unknown[]): Promise<pg.QueryResult<R>>;
}

type Row = Record<string, any>;

const iso = (d: Date): string => d.toISOString();
const opt = <T>(v: T | null | undefined): T | undefined => (v === null || v === undefined ? undefined : v);

/** Runs a query and turns PostgreSQL's "unique rule broken" error into a UniqueViolationError. */
async function run<R extends pg.QueryResultRow = Row>(q: Queryable, text: string, params: unknown[] = []): Promise<pg.QueryResult<R>> {
  try {
    return await q.query<R>(text, params);
  } catch (err) {
    const e = err as { code?: string; constraint?: string };
    if (e.code === '23505' && e.constraint) throw new UniqueViolationError(e.constraint);
    throw err;
  }
}

// ---------------------------------------------------------------- products
const productOf = (r: Row): ProductRecord => ({
  id: r.id,
  branchId: r.branch_id,
  name: r.name,
  ...(r.barcode !== null && { barcode: r.barcode }),
  unit: r.unit,
  costPrice: r.cost_price,
  salePrice: r.sale_price,
  ...(r.reorder_level !== null && { reorderLevel: r.reorder_level }),
  ...(r.purchase_limit_qty !== null && { purchaseLimit: { quantity: r.purchase_limit_qty, period: r.purchase_limit_period } }),
  ...(r.image_version !== null && r.image_version !== undefined && { imageVersion: r.image_version }),
  createdAt: iso(r.created_at),
});

export class PgProductRepository implements ProductRepository {
  private readonly journal: PgJournalRepository;
  constructor(private readonly q: Queryable) {
    this.journal = new PgJournalRepository(q);
  }

  async insertProduct(p: ProductRecord): Promise<void> {
    await run(
      this.q,
      `INSERT INTO products (id, branch_id, name, barcode, unit, cost_price, sale_price, reorder_level, purchase_limit_qty, purchase_limit_period, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [p.id, p.branchId, p.name, p.barcode ?? null, p.unit, p.costPrice, p.salePrice, p.reorderLevel ?? null, p.purchaseLimit?.quantity ?? null, p.purchaseLimit?.period ?? null, p.createdAt],
    );
    await this.journal.record(p.branchId, 'PRODUCT', p.id);
  }

  async updateProduct(p: ProductRecord): Promise<void> {
    await run(
      this.q,
      `UPDATE products SET name=$3, barcode=$4, unit=$5, cost_price=$6, sale_price=$7, reorder_level=$8, purchase_limit_qty=$9, purchase_limit_period=$10
       WHERE branch_id=$1 AND id=$2`,
      [p.branchId, p.id, p.name, p.barcode ?? null, p.unit, p.costPrice, p.salePrice, p.reorderLevel ?? null, p.purchaseLimit?.quantity ?? null, p.purchaseLimit?.period ?? null],
    );
    await this.journal.record(p.branchId, 'PRODUCT', p.id);
  }

  async saveImage(branchId: string, productId: string, image: ProductImage): Promise<ProductRecord | undefined> {
    const { rows } = await run(this.q, 'UPDATE products SET image_version = COALESCE(image_version, 0) + 1 WHERE branch_id=$1 AND id=$2 RETURNING *', [branchId, productId]);
    if (!rows[0]) return undefined;
    await run(
      this.q,
      `INSERT INTO product_images (product_id, mime, data, updated_at) VALUES ($1,$2,$3, now())
       ON CONFLICT (product_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now()`,
      [productId, image.mime, image.data],
    );
    await this.journal.record(branchId, 'PRODUCT', productId);
    return productOf(rows[0]);
  }

  async findImage(productId: string): Promise<ProductImage | undefined> {
    const { rows } = await run(this.q, 'SELECT mime, data FROM product_images WHERE product_id=$1', [productId]);
    return rows[0] && { mime: rows[0].mime, data: rows[0].data };
  }

  async findProduct(branchId: string, id: string): Promise<ProductRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM products WHERE branch_id=$1 AND id=$2', [branchId, id]);
    return rows[0] && productOf(rows[0]);
  }

  async findProductForUpdate(branchId: string, id: string): Promise<ProductRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM products WHERE branch_id=$1 AND id=$2 FOR UPDATE', [branchId, id]);
    return rows[0] && productOf(rows[0]);
  }

  async findByBarcode(branchId: string, barcode: string): Promise<ProductRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM products WHERE branch_id=$1 AND barcode=$2', [branchId, barcode]);
    return rows[0] && productOf(rows[0]);
  }

  async listProducts(branchId: string): Promise<ProductRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM products WHERE branch_id=$1 ORDER BY name', [branchId]);
    return rows.map(productOf);
  }

  async insertMovement(m: StockMovementRecord): Promise<void> {
    await run(this.q, 'INSERT INTO stock_movements (id, branch_id, product_id, quantity, kind, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [
      m.id, m.branchId, m.productId, m.quantity, m.kind, m.createdAt,
    ]);
    await this.journal.record(m.branchId, 'PRODUCT', m.productId);
  }

  private movementOf = (r: Row): StockMovementRecord => ({
    id: r.id, branchId: r.branch_id, productId: r.product_id, quantity: r.quantity, kind: r.kind, createdAt: iso(r.created_at),
  });

  async listMovements(branchId: string, productId: string): Promise<StockMovementRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM stock_movements WHERE branch_id=$1 AND product_id=$2 ORDER BY seq', [branchId, productId]);
    return rows.map(this.movementOf);
  }

  async listAllMovements(branchId: string): Promise<StockMovementRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM stock_movements WHERE branch_id=$1 ORDER BY seq', [branchId]);
    return rows.map(this.movementOf);
  }

  async insertPriceChange(c: PriceChangeRecord): Promise<void> {
    await run(
      this.q,
      `INSERT INTO price_changes (id, branch_id, product_id, old_cost_price, new_cost_price, old_sale_price, new_sale_price, changed_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [c.id, c.branchId, c.productId, c.oldCostPrice, c.newCostPrice, c.oldSalePrice, c.newSalePrice, c.changedBy, c.createdAt],
    );
  }

  async listPriceChanges(branchId: string, productId: string): Promise<PriceChangeRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM price_changes WHERE branch_id=$1 AND product_id=$2 ORDER BY seq', [branchId, productId]);
    return rows.map((r) => ({
      id: r.id, branchId: r.branch_id, productId: r.product_id, oldCostPrice: r.old_cost_price, newCostPrice: r.new_cost_price,
      oldSalePrice: r.old_sale_price, newSalePrice: r.new_sale_price, changedBy: r.changed_by, createdAt: iso(r.created_at),
    }));
  }
}

// ---------------------------------------------------------------- users
const userOf = (r: Row): UserRecord => ({
  id: r.id,
  branchId: r.branch_id,
  name: r.name,
  identifier: r.identifier,
  passwordHash: r.password_hash,
  role: r.role,
  ...(r.max_discount_percent !== null && { maxDiscountPercent: r.max_discount_percent }),
  isActive: r.is_active,
  failedAttempts: r.failed_attempts,
  ...(r.locked_until !== null && { lockedUntil: iso(r.locked_until) }),
  createdAt: iso(r.created_at),
});

export class PgUserRepository implements UserRepository {
  constructor(private readonly q: Queryable) {}

  async insert(u: UserRecord): Promise<void> {
    await run(
      this.q,
      `INSERT INTO users (id, branch_id, name, identifier, password_hash, role, max_discount_percent, is_active, failed_attempts, locked_until, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [u.id, u.branchId, u.name, u.identifier, u.passwordHash, u.role, u.maxDiscountPercent ?? null, u.isActive, u.failedAttempts, u.lockedUntil ?? null, u.createdAt],
    );
  }

  async findById(id: string): Promise<UserRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM users WHERE id=$1', [id]);
    return rows[0] && userOf(rows[0]);
  }

  async findByIdentifier(identifier: string): Promise<UserRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM users WHERE identifier=$1', [identifier]);
    return rows[0] && userOf(rows[0]);
  }

  async listByBranch(branchId: string): Promise<UserRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM users WHERE branch_id=$1 ORDER BY created_at, id', [branchId]);
    return rows.map(userOf);
  }

  async save(u: UserRecord): Promise<void> {
    await run(
      this.q,
      `UPDATE users SET name=$2, role=$3, max_discount_percent=$4, is_active=$5, failed_attempts=$6, locked_until=$7, password_hash=$8 WHERE id=$1`,
      [u.id, u.name, u.role, u.maxDiscountPercent ?? null, u.isActive, u.failedAttempts, u.lockedUntil ?? null, u.passwordHash],
    );
  }
}

// ---------------------------------------------------------------- customers
const customerOf = (r: Row): CustomerRecord => ({
  id: r.id, branchId: r.branch_id, name: r.name, phone: r.phone,
  ...(r.credit_limit !== null && { creditLimit: r.credit_limit }),
  createdAt: iso(r.created_at),
});

const ledgerOf = (r: Row): LedgerEntryRecord => ({
  id: r.id, branchId: r.branch_id, customerId: r.customer_id, type: r.type, amount: r.amount,
  ...(r.sale_id !== null && { saleId: r.sale_id }),
  ...(r.method !== null && { method: r.method }),
  ...(r.client_id !== null && { clientId: r.client_id }),
  createdAt: iso(r.created_at),
});

export class PgCustomerRepository implements CustomerRepository {
  private readonly journal: PgJournalRepository;
  constructor(private readonly q: Queryable) {
    this.journal = new PgJournalRepository(q);
  }

  async insertCustomer(c: CustomerRecord): Promise<void> {
    await run(this.q, 'INSERT INTO customers (id, branch_id, name, phone, credit_limit, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [
      c.id, c.branchId, c.name, c.phone, c.creditLimit ?? null, c.createdAt,
    ]);
    await this.journal.record(c.branchId, 'CUSTOMER', c.id);
  }

  async findCustomer(branchId: string, id: string): Promise<CustomerRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM customers WHERE branch_id=$1 AND id=$2', [branchId, id]);
    return rows[0] && customerOf(rows[0]);
  }

  async findCustomerForUpdate(branchId: string, id: string): Promise<CustomerRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM customers WHERE branch_id=$1 AND id=$2 FOR UPDATE', [branchId, id]);
    return rows[0] && customerOf(rows[0]);
  }

  async findCustomerByPhone(branchId: string, phone: string): Promise<CustomerRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM customers WHERE branch_id=$1 AND phone=$2', [branchId, phone]);
    return rows[0] && customerOf(rows[0]);
  }

  async listCustomers(branchId: string): Promise<CustomerRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM customers WHERE branch_id=$1 ORDER BY name', [branchId]);
    return rows.map(customerOf);
  }

  async insertLedger(e: LedgerEntryRecord): Promise<void> {
    await run(this.q, 'INSERT INTO customer_ledger (id, branch_id, customer_id, type, amount, sale_id, method, client_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [
      e.id, e.branchId, e.customerId, e.type, e.amount, e.saleId ?? null, e.method ?? null, e.clientId ?? null, e.createdAt,
    ]);
    await this.journal.record(e.branchId, 'CUSTOMER', e.customerId);
  }

  async findLedgerByClientId(branchId: string, clientId: string): Promise<LedgerEntryRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM customer_ledger WHERE branch_id=$1 AND client_id=$2', [branchId, clientId]);
    return rows[0] && ledgerOf(rows[0]);
  }

  async listLedger(branchId: string, customerId: string): Promise<LedgerEntryRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM customer_ledger WHERE branch_id=$1 AND customer_id=$2 ORDER BY seq', [branchId, customerId]);
    return rows.map(ledgerOf);
  }

  async listBalances(branchId: string): Promise<Array<{ customerId: string; balance: number }>> {
    const { rows } = await run(this.q, 'SELECT customer_id, SUM(amount) AS balance FROM customer_ledger WHERE branch_id=$1 GROUP BY customer_id', [branchId]);
    return rows.map((r) => ({ customerId: r.customer_id, balance: Number(r.balance) }));
  }

  async listPaymentsBetween(branchId: string, from: string, to: string): Promise<LedgerEntryRecord[]> {
    const { rows } = await run(
      this.q,
      "SELECT * FROM customer_ledger WHERE branch_id=$1 AND type='PAYMENT' AND created_at >= $2 AND created_at < $3 ORDER BY seq",
      [branchId, from, to],
    );
    return rows.map(ledgerOf);
  }

  async insertLoyalty(t: LoyaltyTxRecord): Promise<void> {
    await run(this.q, 'INSERT INTO loyalty_transactions (id, branch_id, customer_id, type, points, sale_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)', [
      t.id, t.branchId, t.customerId, t.type, t.points, t.saleId ?? null, t.createdAt,
    ]);
    await this.journal.record(t.branchId, 'CUSTOMER', t.customerId);
  }

  async listLoyalty(branchId: string, customerId: string): Promise<LoyaltyTxRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM loyalty_transactions WHERE branch_id=$1 AND customer_id=$2 ORDER BY seq', [branchId, customerId]);
    return rows.map((r) => ({
      id: r.id, branchId: r.branch_id, customerId: r.customer_id, type: r.type, points: r.points,
      ...(r.sale_id !== null && { saleId: r.sale_id }),
      createdAt: iso(r.created_at),
    }));
  }
}

// ---------------------------------------------------------------- sales
export class PgSaleRepository implements SaleRepository {
  constructor(private readonly q: Queryable) {}

  async insertSale(s: SaleRecord): Promise<void> {
    await run(
      this.q,
      `INSERT INTO sales (id, branch_id, receipt_no, client_id, cashier_id, customer_id, sold_at, created_at, subtotal, item_discount_total, bill_discount,
         loyalty_redeemed, loyalty_redeemed_amount, net_total, cost_total, profit, loyalty_earned, credit_amount, warnings, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
      [s.id, s.branchId, s.receiptNo, s.clientId, s.cashierId, s.customerId ?? null, s.soldAt, s.createdAt, s.subtotal, s.itemDiscountTotal, s.billDiscount,
        s.loyaltyRedeemed, s.loyaltyRedeemedAmount, s.netTotal, s.costTotal, s.profit, s.loyaltyEarned, s.creditAmount, JSON.stringify(s.warnings), s.status],
    );
    for (const [i, l] of s.lines.entries()) {
      await run(
        this.q,
        `INSERT INTO sale_lines (sale_id, line_no, product_id, name, quantity, unit_price, gross, discount_amount, net, cost) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [s.id, i + 1, l.productId, l.name, l.quantity, l.unitPrice, l.gross, l.discountAmount, l.net, l.cost],
      );
    }
    for (const p of s.payments) {
      await run(this.q, 'INSERT INTO sale_payments (sale_id, method, amount) VALUES ($1,$2,$3)', [s.id, p.method, p.amount]);
    }
  }

  private async hydrate(rows: Row[]): Promise<SaleRecord[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const lines = (await run(this.q, 'SELECT * FROM sale_lines WHERE sale_id = ANY($1) ORDER BY sale_id, line_no', [ids])).rows;
    const payments = (await run(this.q, 'SELECT * FROM sale_payments WHERE sale_id = ANY($1) ORDER BY seq', [ids])).rows;
    return rows.map((r) => ({
      id: r.id,
      branchId: r.branch_id,
      receiptNo: r.receipt_no,
      clientId: r.client_id,
      cashierId: r.cashier_id,
      ...(r.customer_id !== null && { customerId: r.customer_id }),
      soldAt: iso(r.sold_at),
      createdAt: iso(r.created_at),
      lines: lines.filter((l) => l.sale_id === r.id).map((l): SaleLineRecord => ({
        productId: l.product_id, name: l.name, quantity: l.quantity, unitPrice: l.unit_price, gross: l.gross,
        discountAmount: l.discount_amount, net: l.net, cost: l.cost,
      })),
      subtotal: r.subtotal,
      itemDiscountTotal: r.item_discount_total,
      billDiscount: r.bill_discount,
      loyaltyRedeemed: r.loyalty_redeemed,
      loyaltyRedeemedAmount: r.loyalty_redeemed_amount,
      netTotal: r.net_total,
      costTotal: r.cost_total,
      profit: r.profit,
      loyaltyEarned: r.loyalty_earned,
      payments: payments.filter((p) => p.sale_id === r.id).map((p) => ({ method: p.method, amount: p.amount })),
      creditAmount: r.credit_amount,
      warnings: r.warnings,
      status: r.status,
    }));
  }

  async findSale(branchId: string, id: string): Promise<SaleRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM sales WHERE branch_id=$1 AND id=$2', [branchId, id]);
    return (await this.hydrate(rows))[0];
  }

  async findSaleForUpdate(branchId: string, id: string): Promise<SaleRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM sales WHERE branch_id=$1 AND id=$2 FOR UPDATE', [branchId, id]);
    return (await this.hydrate(rows))[0];
  }

  async insertReturn(r: SaleReturnRecord): Promise<void> {
    await run(
      this.q,
      `INSERT INTO sale_returns (id, branch_id, sale_id, return_no, client_id, user_id, created_at, reason, refund_total, credit_reversed, cash_refund, refund_method,
         points_restored, loyalty_adjustment, cost_returned)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [r.id, r.branchId, r.saleId, r.returnNo, r.clientId, r.userId, r.createdAt, r.reason ?? null, r.refundTotal, r.creditReversed, r.cashRefund, r.refundMethod,
        r.pointsRestored, r.loyaltyAdjustment, r.costReturned],
    );
    for (const l of r.lines) {
      await run(
        this.q,
        'INSERT INTO sale_return_lines (return_id, line_no, product_id, name, quantity, refund_base, cost, restocked) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [r.id, l.lineNo, l.productId, l.name, l.quantity, l.refundBase, l.cost, l.restocked],
      );
    }
  }

  private async hydrateReturns(rows: Row[]): Promise<SaleReturnRecord[]> {
    if (rows.length === 0) return [];
    const lines = (await run(this.q, 'SELECT * FROM sale_return_lines WHERE return_id = ANY($1) ORDER BY return_id, line_no', [rows.map((r) => r.id)])).rows;
    return rows.map((r) => ({
      id: r.id,
      branchId: r.branch_id,
      saleId: r.sale_id,
      returnNo: r.return_no,
      clientId: r.client_id,
      userId: r.user_id,
      createdAt: iso(r.created_at),
      ...(r.reason !== null && { reason: r.reason }),
      lines: lines.filter((l) => l.return_id === r.id).map((l) => ({
        lineNo: l.line_no, productId: l.product_id, name: l.name, quantity: l.quantity, refundBase: l.refund_base, cost: l.cost, restocked: l.restocked,
      })),
      refundTotal: r.refund_total,
      creditReversed: r.credit_reversed,
      cashRefund: r.cash_refund,
      refundMethod: r.refund_method,
      pointsRestored: r.points_restored,
      loyaltyAdjustment: r.loyalty_adjustment,
      costReturned: r.cost_returned,
    }));
  }

  async findReturnByClientId(branchId: string, clientId: string): Promise<SaleReturnRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM sale_returns WHERE branch_id=$1 AND client_id=$2', [branchId, clientId]);
    return (await this.hydrateReturns(rows))[0];
  }

  async listReturns(branchId: string, saleId: string): Promise<SaleReturnRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM sale_returns WHERE branch_id=$1 AND sale_id=$2 ORDER BY seq', [branchId, saleId]);
    return this.hydrateReturns(rows);
  }

  async listCustomerReturns(branchId: string, customerId: string): Promise<SaleReturnRecord[]> {
    const { rows } = await run(
      this.q,
      `SELECT r.* FROM sale_returns r JOIN sales s ON s.id = r.sale_id WHERE r.branch_id=$1 AND s.customer_id=$2 ORDER BY r.seq`,
      [branchId, customerId],
    );
    return this.hydrateReturns(rows);
  }

  async findByClientId(branchId: string, clientId: string): Promise<SaleRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM sales WHERE branch_id=$1 AND client_id=$2', [branchId, clientId]);
    return (await this.hydrate(rows))[0];
  }

  async listSales(branchId: string, opts: { limit?: number; search?: string; customerIds?: string[] } = {}): Promise<SaleRecord[]> {
    const needle = opts.search?.trim();
    // % and _ in what the cashier typed are plain characters, not wildcards.
    const pattern = needle ? `%${needle.replace(/[\\%_]/g, '\\$&')}%` : null;
    const customerIds = opts.customerIds && opts.customerIds.length > 0 ? opts.customerIds : null;
    const { rows } = await run(
      this.q,
      `SELECT * FROM sales WHERE branch_id=$1 AND (
         $2::text IS NULL OR receipt_no ILIKE $2 OR customer_id = ANY($4::uuid[])
       ) AND ($4::uuid[] IS NULL OR $2::text IS NOT NULL OR customer_id = ANY($4::uuid[]))
       ORDER BY sold_at DESC, receipt_no DESC LIMIT $3`,
      [branchId, pattern, opts.limit ?? 100000, customerIds],
    );
    return this.hydrate(rows);
  }

  async listSalesBetween(branchId: string, from: string, to: string): Promise<SaleRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM sales WHERE branch_id=$1 AND sold_at >= $2 AND sold_at < $3 ORDER BY sold_at, receipt_no', [branchId, from, to]);
    return this.hydrate(rows);
  }

  async listReturnsBetween(branchId: string, from: string, to: string): Promise<SaleReturnRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM sale_returns WHERE branch_id=$1 AND created_at >= $2 AND created_at < $3 ORDER BY seq', [branchId, from, to]);
    return this.hydrateReturns(rows);
  }

  async listCustomerSales(branchId: string, customerId: string): Promise<SaleRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM sales WHERE branch_id=$1 AND customer_id=$2 ORDER BY sold_at, receipt_no', [branchId, customerId]);
    return this.hydrate(rows);
  }

  async nextReceiptNo(branchId: string): Promise<number> {
    const { rows } = await run<{ last_no: number }>(
      this.q,
      `INSERT INTO receipt_counters (branch_id, last_no) VALUES ($1, 1)
       ON CONFLICT (branch_id) DO UPDATE SET last_no = receipt_counters.last_no + 1
       RETURNING last_no`,
      [branchId],
    );
    return rows[0]!.last_no;
  }
}

// ---------------------------------------------------------------- purchasing
const supplierOf = (r: Row): SupplierRecord => ({
  id: r.id,
  branchId: r.branch_id,
  name: r.name,
  ...(r.phone !== null && { phone: r.phone }),
  ...(r.address !== null && { address: r.address }),
  createdAt: iso(r.created_at),
});

export class PgPurchasingRepository implements PurchasingRepository {
  constructor(private readonly q: Queryable) {}

  async insertSupplier(s: SupplierRecord): Promise<void> {
    await run(this.q, 'INSERT INTO suppliers (id, branch_id, name, phone, address, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [s.id, s.branchId, s.name, s.phone ?? null, s.address ?? null, s.createdAt]);
  }

  async findSupplier(branchId: string, id: string): Promise<SupplierRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM suppliers WHERE branch_id=$1 AND id=$2', [branchId, id]);
    return rows[0] && supplierOf(rows[0]);
  }

  async findSupplierForUpdate(branchId: string, id: string): Promise<SupplierRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM suppliers WHERE branch_id=$1 AND id=$2 FOR UPDATE', [branchId, id]);
    return rows[0] && supplierOf(rows[0]);
  }

  async findSupplierByName(branchId: string, name: string): Promise<SupplierRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM suppliers WHERE branch_id=$1 AND lower(name)=lower($2)', [branchId, name]);
    return rows[0] && supplierOf(rows[0]);
  }

  async listSuppliers(branchId: string): Promise<SupplierRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM suppliers WHERE branch_id=$1 ORDER BY name', [branchId]);
    return rows.map(supplierOf);
  }

  async insertSupplierLedger(e: SupplierLedgerRecord): Promise<void> {
    await run(
      this.q,
      'INSERT INTO supplier_ledger (id, branch_id, supplier_id, type, amount, purchase_id, method, note, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [e.id, e.branchId, e.supplierId, e.type, e.amount, e.purchaseId ?? null, e.method ?? null, e.note ?? null, e.createdAt],
    );
  }

  async listPayables(branchId: string): Promise<Array<{ supplierId: string; balance: number }>> {
    const { rows } = await run(this.q, 'SELECT supplier_id, SUM(amount) AS balance FROM supplier_ledger WHERE branch_id=$1 GROUP BY supplier_id', [branchId]);
    return rows.map((r) => ({ supplierId: r.supplier_id, balance: Number(r.balance) }));
  }

  async listSupplierMoneyBetween(branchId: string, from: string, to: string): Promise<SupplierLedgerRecord[]> {
    const { rows } = await run(
      this.q,
      "SELECT * FROM supplier_ledger WHERE branch_id=$1 AND type IN ('PAYMENT','REFUND') AND created_at >= $2 AND created_at < $3 ORDER BY seq",
      [branchId, from, to],
    );
    return rows.map((r): SupplierLedgerRecord => ({
      id: r.id,
      branchId: r.branch_id,
      supplierId: r.supplier_id,
      type: r.type,
      amount: r.amount,
      ...(r.purchase_id !== null && { purchaseId: r.purchase_id }),
      ...(r.method !== null && { method: r.method }),
      ...(r.note !== null && { note: r.note }),
      createdAt: iso(r.created_at),
    }));
  }

  async listSupplierLedger(branchId: string, supplierId: string): Promise<SupplierLedgerRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM supplier_ledger WHERE branch_id=$1 AND supplier_id=$2 ORDER BY seq', [branchId, supplierId]);
    return rows.map((r): SupplierLedgerRecord => ({
      id: r.id,
      branchId: r.branch_id,
      supplierId: r.supplier_id,
      type: r.type,
      amount: r.amount,
      ...(r.purchase_id !== null && { purchaseId: r.purchase_id }),
      ...(r.method !== null && { method: r.method }),
      ...(r.note !== null && { note: r.note }),
      createdAt: iso(r.created_at),
    }));
  }

  async insertPurchase(p: PurchaseRecord): Promise<void> {
    await run(
      this.q,
      `INSERT INTO purchases (id, branch_id, purchase_no, client_id, supplier_id, supplier_invoice_no, user_id, created_at, subtotal, discount, total, paid, credit, payment_method, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [p.id, p.branchId, p.purchaseNo, p.clientId, p.supplierId, p.supplierInvoiceNo ?? null, p.userId, p.createdAt, p.subtotal, p.discount, p.total, p.paid, p.credit, p.paymentMethod ?? null, p.note ?? null],
    );
    for (const [i, l] of p.lines.entries()) {
      await run(
        this.q,
        'INSERT INTO purchase_lines (purchase_id, line_no, product_id, name, quantity, unit_cost, gross, discount_share, net) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [p.id, i + 1, l.productId, l.name, l.quantity, l.unitCost, l.gross, l.discountShare, l.net],
      );
    }
  }

  private async hydrate(rows: Row[]): Promise<PurchaseRecord[]> {
    if (rows.length === 0) return [];
    const lines = (await run(this.q, 'SELECT * FROM purchase_lines WHERE purchase_id = ANY($1) ORDER BY purchase_id, line_no', [rows.map((r) => r.id)])).rows;
    return rows.map((r): PurchaseRecord => ({
      id: r.id,
      branchId: r.branch_id,
      purchaseNo: r.purchase_no,
      clientId: r.client_id,
      supplierId: r.supplier_id,
      ...(r.supplier_invoice_no !== null && { supplierInvoiceNo: r.supplier_invoice_no }),
      userId: r.user_id,
      createdAt: iso(r.created_at),
      lines: lines.filter((l) => l.purchase_id === r.id).map((l): PurchaseLineRecord => ({
        productId: l.product_id, name: l.name, quantity: l.quantity, unitCost: l.unit_cost, gross: l.gross, discountShare: l.discount_share, net: l.net,
      })),
      subtotal: r.subtotal,
      discount: r.discount,
      total: r.total,
      paid: r.paid,
      credit: r.credit,
      ...(r.payment_method !== null && { paymentMethod: r.payment_method }),
      ...(r.note !== null && { note: r.note }),
    }));
  }

  async findPurchase(branchId: string, id: string): Promise<PurchaseRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM purchases WHERE branch_id=$1 AND id=$2', [branchId, id]);
    return (await this.hydrate(rows))[0];
  }

  async findPurchaseForUpdate(branchId: string, id: string): Promise<PurchaseRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM purchases WHERE branch_id=$1 AND id=$2 FOR UPDATE', [branchId, id]);
    return (await this.hydrate(rows))[0];
  }

  async findPurchaseByClientId(branchId: string, clientId: string): Promise<PurchaseRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM purchases WHERE branch_id=$1 AND client_id=$2', [branchId, clientId]);
    return (await this.hydrate(rows))[0];
  }

  async listPurchases(branchId: string, supplierId?: string): Promise<PurchaseRecord[]> {
    const { rows } = supplierId === undefined
      ? await run(this.q, 'SELECT * FROM purchases WHERE branch_id=$1 ORDER BY seq DESC', [branchId])
      : await run(this.q, 'SELECT * FROM purchases WHERE branch_id=$1 AND supplier_id=$2 ORDER BY seq DESC', [branchId, supplierId]);
    return this.hydrate(rows);
  }

  async nextPurchaseNo(branchId: string): Promise<number> {
    const { rows } = await run<{ last_no: number }>(
      this.q,
      `INSERT INTO purchase_counters (branch_id, last_no) VALUES ($1, 1)
       ON CONFLICT (branch_id) DO UPDATE SET last_no = purchase_counters.last_no + 1
       RETURNING last_no`,
      [branchId],
    );
    return rows[0]!.last_no;
  }

  async insertPurchaseReturn(r: PurchaseReturnRecord): Promise<void> {
    await run(
      this.q,
      `INSERT INTO purchase_returns (id, branch_id, purchase_id, return_no, client_id, user_id, created_at, reason, credit_total, refund_received, refund_method)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [r.id, r.branchId, r.purchaseId, r.returnNo, r.clientId, r.userId, r.createdAt, r.reason ?? null, r.creditTotal, r.refundReceived, r.refundMethod ?? null],
    );
    for (const l of r.lines) {
      await run(
        this.q,
        'INSERT INTO purchase_return_lines (return_id, line_no, product_id, name, quantity, credit) VALUES ($1,$2,$3,$4,$5,$6)',
        [r.id, l.lineNo, l.productId, l.name, l.quantity, l.credit],
      );
    }
  }

  private async hydrateReturns(rows: Row[]): Promise<PurchaseReturnRecord[]> {
    if (rows.length === 0) return [];
    const lines = (await run(this.q, 'SELECT * FROM purchase_return_lines WHERE return_id = ANY($1) ORDER BY return_id, line_no', [rows.map((r) => r.id)])).rows;
    return rows.map((r): PurchaseReturnRecord => ({
      id: r.id,
      branchId: r.branch_id,
      purchaseId: r.purchase_id,
      returnNo: r.return_no,
      clientId: r.client_id,
      userId: r.user_id,
      createdAt: iso(r.created_at),
      ...(r.reason !== null && { reason: r.reason }),
      lines: lines.filter((l) => l.return_id === r.id).map((l) => ({ lineNo: l.line_no, productId: l.product_id, name: l.name, quantity: l.quantity, credit: l.credit })),
      creditTotal: r.credit_total,
      refundReceived: r.refund_received,
      ...(r.refund_method !== null && { refundMethod: r.refund_method }),
    }));
  }

  async findPurchaseReturnByClientId(branchId: string, clientId: string): Promise<PurchaseReturnRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM purchase_returns WHERE branch_id=$1 AND client_id=$2', [branchId, clientId]);
    return (await this.hydrateReturns(rows))[0];
  }

  async listPurchaseReturns(branchId: string, purchaseId: string): Promise<PurchaseReturnRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM purchase_returns WHERE branch_id=$1 AND purchase_id=$2 ORDER BY seq', [branchId, purchaseId]);
    return this.hydrateReturns(rows);
  }
}

// ---------------------------------------------------------------- settings
export class PgSettingsRepository implements SettingsRepository {
  constructor(private readonly q: Queryable) {}

  async getLoyalty(branchId: string): Promise<LoyaltyConfig | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM loyalty_settings WHERE branch_id=$1', [branchId]);
    const r = rows[0];
    return (
      r && {
        enabled: r.enabled,
        mode: r.mode,
        minBillAmount: r.min_bill_amount,
        unitAmount: r.unit_amount,
        pointsPerUnit: r.points_per_unit,
        redeemValuePerPoint: r.redeem_value_per_point,
      }
    );
  }

  async saveLoyalty(branchId: string, c: LoyaltyConfig): Promise<void> {
    await run(
      this.q,
      `INSERT INTO loyalty_settings (branch_id, enabled, mode, min_bill_amount, unit_amount, points_per_unit, redeem_value_per_point)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (branch_id) DO UPDATE SET enabled=$2, mode=$3, min_bill_amount=$4, unit_amount=$5, points_per_unit=$6, redeem_value_per_point=$7`,
      [branchId, c.enabled, c.mode, c.minBillAmount, c.unitAmount, c.pointsPerUnit, c.redeemValuePerPoint],
    );
  }
}

// ---------------------------------------------------------------- cash book
const entryOf = (r: Row): CashEntryRecord => ({
  id: r.id,
  branchId: r.branch_id,
  clientId: r.client_id,
  kind: r.kind,
  amount: r.amount,
  method: r.method,
  ...(r.category !== null && { category: r.category }),
  ...(r.note !== null && { note: r.note }),
  userId: r.user_id,
  createdAt: iso(r.created_at),
});

const closingOf = (r: Row): CashClosingRecord => ({
  id: r.id,
  branchId: r.branch_id,
  clientId: r.client_id,
  // `date` columns are read as text (see pg-store), so no timezone shifting happens.
  businessDate: r.business_date,
  openingCash: r.opening_cash,
  expectedCash: r.expected_cash,
  countedCash: r.counted_cash,
  variance: r.variance,
  status: r.status,
  ...(r.note !== null && { note: r.note }),
  userId: r.user_id,
  closedAt: iso(r.closed_at),
  summary: r.summary,
});

export class PgCashbookRepository implements CashbookRepository {
  constructor(private readonly q: Queryable) {}

  async insertEntry(e: CashEntryRecord): Promise<void> {
    await run(
      this.q,
      'INSERT INTO cash_entries (id, branch_id, client_id, kind, amount, method, category, note, user_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [e.id, e.branchId, e.clientId, e.kind, e.amount, e.method, e.category ?? null, e.note ?? null, e.userId, e.createdAt],
    );
  }

  async findEntryByClientId(branchId: string, clientId: string): Promise<CashEntryRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM cash_entries WHERE branch_id=$1 AND client_id=$2', [branchId, clientId]);
    return rows[0] && entryOf(rows[0]);
  }

  async listEntriesBetween(branchId: string, from: string, to: string): Promise<CashEntryRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM cash_entries WHERE branch_id=$1 AND created_at >= $2 AND created_at < $3 ORDER BY seq', [branchId, from, to]);
    return rows.map(entryOf);
  }

  async insertClosing(c: CashClosingRecord): Promise<void> {
    await run(
      this.q,
      `INSERT INTO cash_closings (id, branch_id, client_id, business_date, opening_cash, expected_cash, counted_cash, variance, status, note, user_id, closed_at, summary)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [c.id, c.branchId, c.clientId, c.businessDate, c.openingCash, c.expectedCash, c.countedCash, c.variance, c.status, c.note ?? null, c.userId, c.closedAt, JSON.stringify(c.summary)],
    );
  }

  async findClosingByClientId(branchId: string, clientId: string): Promise<CashClosingRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM cash_closings WHERE branch_id=$1 AND client_id=$2', [branchId, clientId]);
    return rows[0] && closingOf(rows[0]);
  }

  async findClosingByDate(branchId: string, businessDate: string): Promise<CashClosingRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM cash_closings WHERE branch_id=$1 AND business_date=$2', [branchId, businessDate]);
    return rows[0] && closingOf(rows[0]);
  }

  async findClosingFromDate(branchId: string, date: string): Promise<CashClosingRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM cash_closings WHERE branch_id=$1 AND business_date >= $2 ORDER BY business_date DESC LIMIT 1', [branchId, date]);
    return rows[0] && closingOf(rows[0]);
  }

  async findLastClosingBefore(branchId: string, date: string): Promise<CashClosingRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM cash_closings WHERE branch_id=$1 AND business_date < $2 ORDER BY business_date DESC LIMIT 1', [branchId, date]);
    return rows[0] && closingOf(rows[0]);
  }

  async listClosings(branchId: string): Promise<CashClosingRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM cash_closings WHERE branch_id=$1 ORDER BY business_date DESC', [branchId]);
    return rows.map(closingOf);
  }
}

// ---------------------------------------------------------------- change journal
export class PgJournalRepository implements JournalRepository {
  constructor(private readonly q: Queryable) {}

  async record(branchId: string, entity: JournalEntity, entityId: string): Promise<void> {
    await run(this.q, 'INSERT INTO change_journal (branch_id, entity, entity_id) VALUES ($1,$2,$3)', [branchId, entity, entityId]);
  }

  async maxSeq(branchId: string): Promise<number> {
    const { rows } = await run(this.q, 'SELECT COALESCE(MAX(seq), 0) AS m FROM change_journal WHERE branch_id=$1', [branchId]);
    return Number(rows[0]?.m ?? 0);
  }

  async freshSeqs(branchId: string, since: number, settleMs: number): Promise<number[]> {
    const { rows } = await run(
      this.q,
      "SELECT seq FROM change_journal WHERE branch_id=$1 AND seq > $2 AND at > clock_timestamp() - $3::int * interval '1 millisecond' ORDER BY seq",
      [branchId, since, settleMs],
    );
    return rows.map((r) => Number(r.seq));
  }

  async changedSince(branchId: string, since: number): Promise<JournalChange[]> {
    const { rows } = await run(
      this.q,
      'SELECT entity, entity_id FROM change_journal WHERE branch_id=$1 AND seq > $2 GROUP BY entity, entity_id ORDER BY MIN(seq)',
      [branchId, since],
    );
    return rows.map((r) => ({ entity: r.entity, entityId: r.entity_id }));
  }
}

// ---------------------------------------------------------------- orders (customer app)
export class PgOrderRepository implements OrderRepository {
  constructor(private readonly q: Queryable) {}

  async insertOrder(o: OrderRecord): Promise<void> {
    await run(
      this.q,
      `INSERT INTO orders (id, branch_id, order_no, client_id, customer_id, status, item_count, subtotal, note, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [o.id, o.branchId, o.orderNo, o.clientId, o.customerId, o.status, o.itemCount, o.subtotal, o.note ?? null, o.createdAt, o.updatedAt],
    );
    for (const [i, l] of o.lines.entries()) {
      await run(
        this.q,
        'INSERT INTO order_lines (order_id, line_no, product_id, name, quantity, unit_price, line_total) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [o.id, i + 1, l.productId, l.name, l.quantity, l.unitPrice, l.lineTotal],
      );
    }
  }

  private async hydrate(rows: Row[]): Promise<OrderRecord[]> {
    if (rows.length === 0) return [];
    const lines = (await run(this.q, 'SELECT * FROM order_lines WHERE order_id = ANY($1) ORDER BY order_id, line_no', [rows.map((r) => r.id)])).rows;
    return rows.map((r): OrderRecord => ({
      id: r.id,
      branchId: r.branch_id,
      orderNo: r.order_no,
      clientId: r.client_id,
      customerId: r.customer_id,
      status: r.status as OrderStatus,
      lines: lines.filter((l) => l.order_id === r.id).map((l): OrderLineRecord => ({
        productId: l.product_id, name: l.name, quantity: l.quantity, unitPrice: l.unit_price, lineTotal: l.line_total,
      })),
      itemCount: r.item_count,
      subtotal: r.subtotal,
      ...(r.note !== null && { note: r.note }),
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    }));
  }

  async findOrder(branchId: string, id: string): Promise<OrderRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM orders WHERE branch_id=$1 AND id=$2', [branchId, id]);
    return (await this.hydrate(rows))[0];
  }

  async findOrderByClientId(branchId: string, clientId: string): Promise<OrderRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM orders WHERE branch_id=$1 AND client_id=$2', [branchId, clientId]);
    return (await this.hydrate(rows))[0];
  }

  async listOrdersByCustomer(branchId: string, customerId: string): Promise<OrderRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM orders WHERE branch_id=$1 AND customer_id=$2 ORDER BY seq DESC', [branchId, customerId]);
    return this.hydrate(rows);
  }

  async listOrders(branchId: string, status?: OrderStatus): Promise<OrderRecord[]> {
    const { rows } = status === undefined
      ? await run(this.q, 'SELECT * FROM orders WHERE branch_id=$1 ORDER BY seq DESC', [branchId])
      : await run(this.q, 'SELECT * FROM orders WHERE branch_id=$1 AND status=$2 ORDER BY seq DESC', [branchId, status]);
    return this.hydrate(rows);
  }

  async updateOrder(o: OrderRecord): Promise<void> {
    await run(this.q, 'UPDATE orders SET status=$3, updated_at=$4 WHERE branch_id=$1 AND id=$2', [o.branchId, o.id, o.status, o.updatedAt]);
  }

  async nextOrderNo(branchId: string): Promise<number> {
    const { rows } = await run<{ last_no: number }>(
      this.q,
      `INSERT INTO order_counters (branch_id, last_no) VALUES ($1, 1)
       ON CONFLICT (branch_id) DO UPDATE SET last_no = order_counters.last_no + 1
       RETURNING last_no`,
      [branchId],
    );
    return rows[0]!.last_no;
  }
}

// ---------------------------------------------------------------- customer accounts (customer app login)
const customerAccountOf = (r: Row): CustomerAccountRecord => ({
  id: r.id,
  branchId: r.branch_id,
  customerId: r.customer_id,
  phone: r.phone,
  passwordHash: r.password_hash,
  createdAt: iso(r.created_at),
  failedAttempts: r.failed_attempts,
  lockedUntil: r.locked_until === null ? null : iso(r.locked_until),
});

export class PgCustomerAccountRepository implements CustomerAccountRepository {
  constructor(private readonly q: Queryable) {}

  async insert(a: CustomerAccountRecord): Promise<void> {
    await run(
      this.q,
      'INSERT INTO customer_accounts (id, branch_id, customer_id, phone, password_hash, created_at, failed_attempts, locked_until) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [a.id, a.branchId, a.customerId, a.phone, a.passwordHash, a.createdAt, a.failedAttempts, a.lockedUntil],
    );
  }

  async findByPhone(phone: string): Promise<CustomerAccountRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM customer_accounts WHERE phone=$1', [phone]);
    return rows[0] && customerAccountOf(rows[0]);
  }

  async findById(id: string): Promise<CustomerAccountRecord | undefined> {
    const { rows } = await run(this.q, 'SELECT * FROM customer_accounts WHERE id=$1', [id]);
    return rows[0] && customerAccountOf(rows[0]);
  }

  async save(a: CustomerAccountRecord): Promise<void> {
    await run(this.q, 'UPDATE customer_accounts SET failed_attempts=$2, locked_until=$3 WHERE id=$1', [a.id, a.failedAttempts, a.lockedUntil]);
  }
}

// ---------------------------------------------------------------- push tokens (customer app device registrations)
export class PgPushTokenRepository implements PushTokenRepository {
  constructor(private readonly q: Queryable) {}

  async upsert(rec: PushTokenRecord): Promise<void> {
    await run(
      this.q,
      `INSERT INTO push_tokens (id, branch_id, customer_id, token, platform, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (token) DO UPDATE SET customer_id = $3, platform = $5, updated_at = $7`,
      [rec.id, rec.branchId, rec.customerId, rec.token, rec.platform, rec.createdAt, rec.updatedAt],
    );
  }

  async listByCustomer(branchId: string, customerId: string): Promise<PushTokenRecord[]> {
    const { rows } = await run(this.q, 'SELECT * FROM push_tokens WHERE branch_id=$1 AND customer_id=$2', [branchId, customerId]);
    return rows.map((r): PushTokenRecord => ({
      id: r.id,
      branchId: r.branch_id,
      customerId: r.customer_id,
      token: r.token,
      platform: r.platform,
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    }));
  }
}
