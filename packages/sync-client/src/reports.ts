import type { ProductSales, SalesReport, StockValue } from '@retail-pos/core';
import type { Requester } from './catalog';
import { TransportError } from './types';

export interface Range {
  from?: string;
  to?: string;
}

export interface SalesReportView extends Range, SalesReport {}

export interface BalanceRow {
  name: string;
  phone?: string;
  balance: number;
}

export type ReportsErrorCode = 'VALIDATION_FAILED' | 'NEEDS_INTERNET' | 'NOT_ALLOWED' | 'UNKNOWN';

export class ReportsError extends Error {
  constructor(readonly code: ReportsErrorCode) {
    super(code);
    this.name = 'ReportsError';
  }
}

const SERVER_REASONS: ReadonlySet<string> = new Set(['VALIDATION_FAILED']);

function query(params: Record<string, string | number | undefined>): string {
  const parts = Object.entries(params)
    .filter((e): e is [string, string | number] => e[1] !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

/**
 * The shop's reports: sales by day, best sellers, what the stock is worth, who owes us and who we owe.
 * Owner and manager only; needs the internet (the numbers come from every branch device, not just this one).
 */
export class Reports {
  constructor(private readonly api: Requester) {}

  /** One shop day's sales report. */
  async today(shopDate: string): Promise<SalesReportView> {
    return this.salesReport({ from: shopDate, to: shopDate });
  }

  async salesReport(range: Range = {}): Promise<SalesReportView> {
    return this.call('GET', `/reports/sales${query({ from: range.from, to: range.to })}`);
  }

  async topProducts(opts: Range & { by?: 'quantity' | 'revenue' | 'profit'; limit?: number } = {}): Promise<{ items: ProductSales[]; by: string; limit: number }> {
    return this.call('GET', `/reports/top-products${query({ from: opts.from, to: opts.to, by: opts.by, limit: opts.limit })}`);
  }

  async stockValue(): Promise<StockValue> {
    return this.call('GET', '/reports/stock-value');
  }

  async udhaar(): Promise<{ count: number; total: number; items: Array<BalanceRow & { customerId: string }> }> {
    return this.call('GET', '/reports/udhaar');
  }

  async payables(): Promise<{ count: number; total: number; items: Array<BalanceRow & { supplierId: string }> }> {
    return this.call('GET', '/reports/payables');
  }

  private async call<T>(method: 'GET', path: string): Promise<T> {
    try {
      return (await this.api.request(method, path)) as T;
    } catch (e) {
      if (e instanceof TransportError) {
        if (e.kind === 'NETWORK') throw new ReportsError('NEEDS_INTERNET');
        if (e.kind === 'AUTH' && e.status === 403) throw new ReportsError('NOT_ALLOWED');
        if (e.kind === 'BAD_REQUEST') throw new ReportsError(SERVER_REASONS.has(e.message) ? (e.message as ReportsErrorCode) : 'UNKNOWN');
        if (e.kind === 'SERVER') throw new ReportsError('UNKNOWN');
      }
      throw e;
    }
  }
}
