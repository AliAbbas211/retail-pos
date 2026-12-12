import { timedGet, timedSet, type KeyValueStore } from '@retail-pos/sync-client';

const KEY = 'customer-session';

export interface CustomerAccount {
  id: string;
  branchId: string;
  customerId: string;
  phone: string;
  createdAt: string;
  [more: string]: unknown;
}

export type SessionErrorCode =
  | 'VALIDATION_FAILED'
  | 'PHONE_TAKEN'
  | 'BRANCH_NOT_FOUND'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_LOCKED'
  | 'TOO_MANY_ATTEMPTS'
  | 'NETWORK'
  | 'SERVER';

export class SessionError extends Error {
  constructor(
    public readonly code: SessionErrorCode,
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'SessionError';
  }
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>;

export interface SessionOptions {
  baseUrl: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

/**
 * Who is signed in on this phone — a customer, not staff (see @retail-pos/pos-kit's `Session` for that).
 * Kept on the phone so the customer stays signed in between visits to the app.
 */
export class CustomerSession {
  private saved: { token: string; account: CustomerAccount } | undefined;

  private constructor(
    private readonly store: KeyValueStore,
    private readonly o: SessionOptions,
  ) {}

  static async load(store: KeyValueStore, options: SessionOptions): Promise<CustomerSession> {
    const s = new CustomerSession(store, options);
    // A hung native storage read here (see packages/sync-client/src/store-timeout.ts) used to block
    // CustomerAppProvider's core forever: it wraps the whole app, including the staff screens, so this
    // one stuck call on a first-ever ("brand new device") read of this key left EVERYONE stuck on its
    // loading fallback -- looking exactly like the app had crashed, with nothing in the logs. Timing it
    // out lets the provider's existing error handling (fall back to an in-memory, signed-out session)
    // actually run instead of waiting forever for a promise that was never going to settle.
    const raw = await timedGet(store, KEY);
    if (raw) {
      try {
        const p = JSON.parse(raw) as { token?: unknown; account?: unknown };
        if (typeof p.token === 'string' && p.token && p.account && typeof p.account === 'object') s.saved = { token: p.token, account: p.account as CustomerAccount };
      } catch {
        // damaged: start signed out
      }
    }
    return s;
  }

  token(): string | undefined {
    return this.saved?.token;
  }
  account(): CustomerAccount | undefined {
    return this.saved?.account;
  }

  private async post(path: string, body: Record<string, unknown>): Promise<{ token: string; account: CustomerAccount }> {
    const doFetch = this.o.fetch ?? (globalThis.fetch as unknown as FetchLike);
    let res: Awaited<ReturnType<FetchLike>>;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      res = await Promise.race([
        doFetch(`${this.o.baseUrl.replace(/\/+$/, '')}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), this.o.timeoutMs ?? 30_000);
        }),
      ]);
    } catch {
      throw new SessionError('NETWORK');
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (res.status >= 500) throw new SessionError('SERVER');
    let parsed: { token?: unknown; account?: unknown; error?: unknown; details?: unknown } = {};
    try {
      parsed = (await res.json()) as typeof parsed;
    } catch {
      // not JSON
    }
    if (!res.ok) {
      const code = typeof parsed.error === 'string' ? parsed.error : 'SERVER';
      const details = Array.isArray(parsed.details) ? (parsed.details as string[]) : [];
      if (
        code === 'PHONE_TAKEN' ||
        code === 'BRANCH_NOT_FOUND' ||
        code === 'INVALID_CREDENTIALS' ||
        code === 'ACCOUNT_LOCKED' ||
        code === 'VALIDATION_FAILED' ||
        code === 'TOO_MANY_ATTEMPTS'
      )
        throw new SessionError(code, details);
      throw new SessionError('SERVER');
    }
    if (typeof parsed.token !== 'string' || !parsed.account || typeof parsed.account !== 'object') throw new SessionError('SERVER');
    return { token: parsed.token, account: parsed.account as CustomerAccount };
  }

  async register(branchId: string, name: string, phone: string, password: string): Promise<CustomerAccount> {
    if (!name.trim() || !phone.trim() || !password) throw new SessionError('VALIDATION_FAILED');
    this.saved = await this.post('/customer-auth/register', { branchId, name: name.trim(), phone: phone.trim(), password });
    await timedSet(this.store, KEY, JSON.stringify(this.saved));
    return this.saved.account;
  }

  async login(phone: string, password: string): Promise<CustomerAccount> {
    if (!phone.trim() || !password) throw new SessionError('VALIDATION_FAILED');
    this.saved = await this.post('/customer-auth/login', { phone: phone.trim(), password });
    await timedSet(this.store, KEY, JSON.stringify(this.saved));
    return this.saved.account;
  }

  async logout(): Promise<void> {
    this.saved = undefined;
    await timedSet(this.store, KEY, '');
  }

  /** The server refused our token: same as signing out. */
  expired(): Promise<void> {
    return this.logout();
  }
}
