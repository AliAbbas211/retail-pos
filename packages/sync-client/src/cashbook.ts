import type { CashClosing, CashDaySummary } from '@retail-pos/core';
import type { Requester } from './catalog';
import { TransportError } from './types';

export type CashEntryKind = 'EXPENSE' | 'CASH_IN' | 'CASH_OUT';

/** One kharcha, or one time the owner put cash into / took cash out of the drawer. */
export interface CashEntry {
  id: string;
  clientId: string;
  kind: CashEntryKind;
  amount: number;
  method: string;
  category?: string;
  note?: string;
  userId: string;
  createdAt: string;
}

export interface CashClosingRecord extends CashClosing {
  id: string;
  clientId: string;
  /** Shop day that was closed, YYYY-MM-DD. */
  businessDate: string;
  openingCash: number;
  note?: string;
  userId: string;
  closedAt: string;
  /** The day's figures at the moment of closing. */
  summary: CashDaySummary;
}

export interface CashDaySummaryView extends CashDaySummary {
  /** Shop day this summary is for, YYYY-MM-DD. */
  date: string;
  closing?: CashClosingRecord;
  /** Present only on a closed day: has money moved on that day since it was closed? */
  changedSinceClose?: boolean;
}

export type CashbookErrorCode = 'VALIDATION_FAILED' | 'DAY_ALREADY_CLOSED' | 'NEEDS_INTERNET' | 'NOT_ALLOWED' | 'UNKNOWN';

export class CashbookError extends Error {
  constructor(readonly code: CashbookErrorCode) {
    super(code);
    this.name = 'CashbookError';
  }
}

const SERVER_REASONS: ReadonlySet<string> = new Set(['VALIDATION_FAILED', 'DAY_ALREADY_CLOSED']);
const isPaisa = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

function dateQuery(date?: string): string {
  return date ? `?date=${encodeURIComponent(date)}` : '';
}

/**
 * The owner/manager's view of the drawer (rozana ka hisaab): entries already recorded, the day's numbers, and
 * closing the day. Kharcha is recorded offline through `LocalShop.recordExpense`; this is the online side —
 * owner cash in/out, the summary, and closings — which, like Reports, needs the internet (the day's figures
 * come from every branch device, not just this one).
 */
export class Cashbook {
  constructor(private readonly api: Requester) {}

  /** Entries of a shop day (today when not given). */
  async entries(date?: string): Promise<CashEntry[]> {
    return this.call('GET', `/cashbook/entries${dateQuery(date)}`);
  }

  /** The day in numbers: per-method in/out/net, totals, opening cash, expected cash, and the closing if the day was closed already. */
  async summary(date?: string): Promise<CashDaySummaryView> {
    return this.call('GET', `/cashbook/summary${dateQuery(date)}`);
  }

  /**
   * The owner putting cash into, or taking cash out of, the drawer (always cash). `clientId` is made once by
   * the screen and kept until it works, so pressing the button again after a lost answer never records it twice.
   */
  async addEntry(input: { clientId: string; kind: 'CASH_IN' | 'CASH_OUT'; amount: number; note?: string }): Promise<CashEntry> {
    if (!input.clientId) throw new CashbookError('VALIDATION_FAILED');
    if (!isPaisa(input.amount) || input.amount <= 0) throw new CashbookError('VALIDATION_FAILED');
    const note = input.note?.trim();
    return this.call('POST', '/cashbook/entries', { clientId: input.clientId, kind: input.kind, amount: input.amount, ...(note && { note }) });
  }

  /** Close the day: counted cash vs expected, with the variance and status. Same `clientId` rule as `addEntry`. */
  async close(input: { clientId: string; date?: string; countedCash: number; note?: string }): Promise<CashClosingRecord> {
    if (!input.clientId) throw new CashbookError('VALIDATION_FAILED');
    if (!isPaisa(input.countedCash)) throw new CashbookError('VALIDATION_FAILED');
    const note = input.note?.trim();
    return this.call('POST', '/cashbook/closings', { clientId: input.clientId, ...(input.date && { date: input.date }), countedCash: input.countedCash, ...(note && { note }) });
  }

  /** All closings, newest day first. */
  async closings(): Promise<CashClosingRecord[]> {
    return this.call('GET', '/cashbook/closings');
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    try {
      return (await this.api.request(method, path, body)) as T;
    } catch (e) {
      if (e instanceof TransportError) {
        if (e.kind === 'NETWORK') throw new CashbookError('NEEDS_INTERNET');
        if (e.kind === 'AUTH' && e.status === 403) throw new CashbookError('NOT_ALLOWED');
        if (e.kind === 'BAD_REQUEST') throw new CashbookError(SERVER_REASONS.has(e.message) ? (e.message as CashbookErrorCode) : 'UNKNOWN');
        if (e.kind === 'SERVER') throw new CashbookError('UNKNOWN');
      }
      throw e;
    }
  }
}
