import type { Requester } from './catalog';
import { TransportError, type PaymentMethod } from './types';

export interface CustomerLedgerEntry {
  id: string;
  type: 'SALE' | 'PAYMENT' | 'RETURN';
  /** Paisa. Positive adds to what the customer owes (a sale), negative reduces it (a payment or a return). */
  amount: number;
  saleId?: string;
  method?: PaymentMethod;
  createdAt: string;
  /** Running balance (what the customer owes) right after this entry. */
  balance: number;
}

export type CustomersErrorCode = 'NOT_FOUND' | 'NEEDS_INTERNET' | 'NOT_ALLOWED' | 'UNKNOWN';

export class CustomersError extends Error {
  constructor(readonly code: CustomersErrorCode) {
    super(code);
    this.name = 'CustomersError';
  }
}

/**
 * The customer's full statement from the server (every sale on credit, payment and return, oldest first, with the
 * running balance after each one). Udhaar itself is recorded offline through LocalShop; this is the read-only
 * history view, which — like the supplier ledger — needs the internet, since the phone never keeps the full
 * transaction list locally.
 */
export class Customers {
  constructor(private readonly api: Requester) {}

  /** The customer's statement, oldest first, with the running balance after each row. */
  async ledger(id: string): Promise<CustomerLedgerEntry[]> {
    return this.call('GET', `/customers/${encodeURIComponent(id)}/ledger`);
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    try {
      return (await this.api.request(method, path, body)) as T;
    } catch (e) {
      if (e instanceof TransportError) {
        if (e.kind === 'NETWORK') throw new CustomersError('NEEDS_INTERNET');
        if (e.kind === 'AUTH' && e.status === 403) throw new CustomersError('NOT_ALLOWED');
        if (e.kind === 'BAD_REQUEST') throw new CustomersError(e.message === 'NOT_FOUND' ? 'NOT_FOUND' : 'UNKNOWN');
        if (e.kind === 'SERVER') throw new CustomersError('UNKNOWN');
      }
      throw e;
    }
  }
}
