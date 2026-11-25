import type { CashClosing, CashDaySummary } from '@retail-pos/core';
import type { PaymentMethod } from '../customers/types';

export type CashEntryKind = 'EXPENSE' | 'CASH_IN' | 'CASH_OUT';
export const CASH_ENTRY_KINDS: readonly CashEntryKind[] = ['EXPENSE', 'CASH_IN', 'CASH_OUT'];

/** One kharcha, or one time the owner put cash into / took cash out of the drawer. */
export interface CashEntryRecord {
  id: string;
  branchId: string;
  /** Id generated on the device; makes retries safe. */
  clientId: string;
  kind: CashEntryKind;
  amount: number;
  method: PaymentMethod;
  /** Expenses only: Tea, Electricity, Salary ... */
  category?: string;
  note?: string;
  userId: string;
  createdAt: string;
}

export interface CashEntryInput {
  clientId: string;
  kind: CashEntryKind;
  amount: number;
  method?: PaymentMethod;
  category?: string;
  note?: string;
}

export interface CashClosingRecord {
  id: string;
  branchId: string;
  clientId: string;
  /** Shop day that was closed, YYYY-MM-DD. */
  businessDate: string;
  openingCash: number;
  expectedCash: number;
  countedCash: number;
  variance: number;
  status: CashClosing['status'];
  note?: string;
  userId: string;
  closedAt: string;
  /** The day's figures at the moment of closing. */
  summary: CashDaySummary;
}

export interface CashClosingInput {
  clientId: string;
  /** Shop day to close, YYYY-MM-DD. Today when absent. */
  date?: string;
  countedCash: number;
  note?: string;
}

export interface CashbookRepository {
  insertEntry(e: CashEntryRecord): Promise<void>;
  findEntryByClientId(branchId: string, clientId: string): Promise<CashEntryRecord | undefined>;
  /** Entries made from `from` (inclusive) up to `to` (exclusive), oldest first. */
  listEntriesBetween(branchId: string, from: string, to: string): Promise<CashEntryRecord[]>;
  insertClosing(c: CashClosingRecord): Promise<void>;
  findClosingByClientId(branchId: string, clientId: string): Promise<CashClosingRecord | undefined>;
  findClosingByDate(branchId: string, businessDate: string): Promise<CashClosingRecord | undefined>;
  /** The latest closing whose day is on or after `date`. */
  findClosingFromDate(branchId: string, date: string): Promise<CashClosingRecord | undefined>;
  /** The latest closing of a day strictly before `date`. */
  findLastClosingBefore(branchId: string, date: string): Promise<CashClosingRecord | undefined>;
  /** Newest day first. */
  listClosings(branchId: string): Promise<CashClosingRecord[]>;
}
