import {
  buildActivityLog,
  salesByDay,
  stockOnHand,
  stockValue,
  topProducts,
  type ActivityEntry,
  type ProductSales,
  type SalesReport,
  type StockValue,
  type TopBy,
} from '@retail-pos/core';
import { addShopDays, nextShopDate, shopDateOf, startOfShopDay } from '../shop-date';
import type { UnitOfWork } from '../store';

export class ReportError extends Error {
  constructor(
    public readonly code: 'VALIDATION_FAILED',
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'ReportError';
  }
}

const MAX_DAYS = 366;
const DEFAULT_DAYS = 7;
const TOP_BY: readonly TopBy[] = ['quantity', 'revenue', 'profit'];
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;

export interface RangeInput {
  from?: string;
  to?: string;
}

export interface Range {
  from: string;
  to: string;
}

export interface BalanceRow {
  name: string;
  phone?: string;
  balance: number;
}

export class ReportsService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly now: () => Date,
  ) {}

  /** Sales, discounts, cost and profit per shop day, with totals. Days without bills are included as zeros. */
  async salesReport(branchId: string, input: RangeInput): Promise<Range & SalesReport> {
    const range = this.range(input);
    const { from, to } = this.window(range);
    return this.uow.run(async (r) => {
      const [sales, returns] = await Promise.all([r.sales.listSalesBetween(branchId, from, to), r.sales.listReturnsBetween(branchId, from, to)]);
      const report = salesByDay(
        range.from,
        range.to,
        sales.map((s) => ({ soldAt: s.soldAt, netTotal: s.netTotal, costTotal: s.costTotal, discounts: s.itemDiscountTotal + s.billDiscount })),
        returns.map((x) => ({
          createdAt: x.createdAt,
          refundTotal: x.refundTotal,
          restockedCost: x.lines.filter((l) => l.restocked).reduce((a, l) => a + l.cost, 0),
        })),
      );
      return { ...range, ...report };
    });
  }

  /** Best sellers of the period. Only returns of bills sold in the same period are counted. */
  async topProducts(branchId: string, input: RangeInput & { by?: unknown; limit?: unknown }): Promise<Range & { by: TopBy; limit: number; items: ProductSales[] }> {
    const range = this.range(input);
    const errors: string[] = [];
    const by = input.by ?? 'revenue';
    if (typeof by !== 'string' || !TOP_BY.includes(by as TopBy)) errors.push('BY_INVALID');
    const limit = input.limit ?? DEFAULT_LIMIT;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) errors.push('LIMIT_INVALID');
    if (errors.length > 0) throw new ReportError('VALIDATION_FAILED', errors);

    const { from, to } = this.window(range);
    return this.uow.run(async (r) => {
      const [sales, returns] = await Promise.all([r.sales.listSalesBetween(branchId, from, to), r.sales.listReturnsBetween(branchId, from, to)]);
      const soldIds = new Set(sales.map((s) => s.id));
      const items = topProducts(
        sales.flatMap((s) => s.lines.map((l) => ({ productId: l.productId, name: l.name, quantity: l.quantity, net: l.net, cost: l.cost }))),
        returns.filter((x) => soldIds.has(x.saleId)).flatMap((x) => x.lines.map((l) => ({ productId: l.productId, quantity: l.quantity }))),
        by as TopBy,
        limit as number,
      );
      return { ...range, by: by as TopBy, limit: limit as number, items };
    });
  }

  /** What the stock on the shelf is worth, at cost and at the selling price. */
  async stockValue(branchId: string): Promise<StockValue> {
    return this.uow.run(async (r) => {
      const [products, movements] = await Promise.all([r.products.listProducts(branchId), r.products.listAllMovements(branchId)]);
      return stockValue(
        products.map((p) => ({
          onHand: stockOnHand(movements.filter((m) => m.productId === p.id)),
          costPrice: p.costPrice,
          salePrice: p.salePrice,
        })),
      );
    });
  }

  /** Customers who owe money, biggest first. */
  async udhaar(branchId: string): Promise<{ count: number; total: number; items: Array<BalanceRow & { customerId: string }> }> {
    return this.uow.run(async (r) => {
      const [customers, balances] = await Promise.all([r.customers.listCustomers(branchId), r.customers.listBalances(branchId)]);
      const owed = new Map(balances.filter((b) => b.balance > 0).map((b) => [b.customerId, b.balance]));
      const items = customers
        .filter((c) => owed.has(c.id))
        .map((c) => ({ customerId: c.id, name: c.name, phone: c.phone, balance: owed.get(c.id)! }))
        .sort((a, b) => b.balance - a.balance || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      return { count: items.length, total: items.reduce((a, c) => a + c.balance, 0), items };
    });
  }

  /** Suppliers we owe money, biggest first. */
  async payables(branchId: string): Promise<{ count: number; total: number; items: Array<BalanceRow & { supplierId: string }> }> {
    return this.uow.run(async (r) => {
      const [suppliers, balances] = await Promise.all([r.purchasing.listSuppliers(branchId), r.purchasing.listPayables(branchId)]);
      const owed = new Map(balances.filter((b) => b.balance > 0).map((b) => [b.supplierId, b.balance]));
      const items = suppliers
        .filter((s) => owed.has(s.id))
        .map((s) => ({ supplierId: s.id, name: s.name, ...(s.phone && { phone: s.phone }), balance: owed.get(s.id)! }))
        .sort((a, b) => b.balance - a.balance || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      return { count: items.length, total: items.reduce((a, s) => a + s.balance, 0), items };
    });
  }

  /**
   * Who did what, newest first: every bill (with its discount) and every return in the range, with
   * the staff member's name resolved. Not a separate audit log -- it's a view over the sales/returns
   * already stored, so there is nothing extra to write or to fall out of sync.
   */
  async activityLog(branchId: string, input: RangeInput): Promise<Range & { items: ActivityEntry[] }> {
    const range = this.range(input);
    const { from, to } = this.window(range);
    return this.uow.run(async (r) => {
      const [sales, returns, users] = await Promise.all([
        r.sales.listSalesBetween(branchId, from, to),
        r.sales.listReturnsBetween(branchId, from, to),
        r.users.listByBranch(branchId),
      ]);
      const names = new Map(users.map((u) => [u.id, u.name]));
      const items = buildActivityLog(
        sales.map((s) => ({
          soldAt: s.soldAt,
          cashierId: s.cashierId,
          receiptNo: s.receiptNo,
          netTotal: s.netTotal,
          itemDiscountTotal: s.itemDiscountTotal,
          billDiscount: s.billDiscount,
        })),
        returns.map((x) => ({ createdAt: x.createdAt, userId: x.userId, returnNo: x.returnNo, refundTotal: x.refundTotal })),
        names,
      );
      return { ...range, items };
    });
  }

  // -------------------------------------------------------------- helpers
  private range(input: RangeInput): Range {
    const today = shopDateOf(this.now());
    const errors: string[] = [];
    for (const v of [input.from, input.to]) if (v !== undefined && !startOfShopDay(v)) errors.push('DATE_INVALID');
    if (errors.length > 0) throw new ReportError('VALIDATION_FAILED', ['DATE_INVALID']);

    const to = input.to ?? today;
    const from = input.from ?? addShopDays(to, -(DEFAULT_DAYS - 1));
    if (from > to) throw new ReportError('VALIDATION_FAILED', ['RANGE_INVALID']);
    const days = (startOfShopDay(to)!.getTime() - startOfShopDay(from)!.getTime()) / 86_400_000 + 1;
    if (days > MAX_DAYS) throw new ReportError('VALIDATION_FAILED', ['RANGE_TOO_LARGE']);
    return { from, to };
  }

  /** The instants a range of shop days covers: from its first moment up to the start of the day after. */
  private window(range: Range): { from: string; to: string } {
    return { from: startOfShopDay(range.from)!.toISOString(), to: startOfShopDay(nextShopDate(range.to))!.toISOString() };
  }
}
