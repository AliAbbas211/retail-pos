import { can, type Permission, type Role } from '@retail-pos/core';
import { timedGet, timedSet, type KeyValueStore } from '@retail-pos/sync-client';

const KEY = 'session';

export interface SessionUser {
  id: string;
  branchId: string;
  name: string;
  identifier: string;
  role: Role;
  maxDiscountPercent?: number;
  [more: string]: unknown;
}

export type SessionErrorCode = 'VALIDATION_FAILED' | 'INVALID_CREDENTIALS' | 'ACCOUNT_LOCKED' | 'TOO_MANY_ATTEMPTS' | 'NETWORK' | 'SERVER';

export class SessionError extends Error {
  constructor(public readonly code: SessionErrorCode) {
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
 * Who is signed in on this phone. Kept on the phone so the cashier stays signed in when the app is closed and when there is
 * no internet; it ends at logout or when the server says the token is no longer good.
 */
export class Session {
  private saved: { token: string; user: SessionUser } | undefined;

  private constructor(
    private readonly store: KeyValueStore,
    private readonly o: SessionOptions,
  ) {}

  static async load(store: KeyValueStore, options: SessionOptions): Promise<Session> {
    const s = new Session(store, options);
    // A hung native storage read here (store-timeout.ts) used to block app startup forever -- this runs
    // inside createCore()'s Promise.all alongside Outbox/LocalCache/shop-profile loading, so one stuck
    // read on any of them, most likely on a brand new device's very first read of a key, froze the whole
    // app with nothing in the logs, looking exactly like a crash.
    const raw = await timedGet(store, KEY);
    if (raw) {
      try {
        const p = JSON.parse(raw) as { token?: unknown; user?: unknown };
        if (typeof p.token === 'string' && p.token && p.user && typeof p.user === 'object') s.saved = { token: p.token, user: p.user as SessionUser };
      } catch {
        // damaged: start signed out
      }
    }
    return s;
  }

  token(): string | undefined {
    return this.saved?.token;
  }
  user(): SessionUser | undefined {
    return this.saved?.user;
  }
  can(permission: Permission): boolean {
    return this.saved ? can(this.saved.user.role, permission) : false;
  }

  async login(identifier: string, password: string): Promise<SessionUser> {
    const id = identifier.trim();
    if (!id || !password) throw new SessionError('VALIDATION_FAILED');
    const doFetch = this.o.fetch ?? (globalThis.fetch as unknown as FetchLike);
    let res: Awaited<ReturnType<FetchLike>>;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      res = await Promise.race([
        doFetch(`${this.o.baseUrl.replace(/\/+$/, '')}/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ identifier: id, password }),
        }),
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
    let body: { token?: unknown; user?: unknown; error?: unknown } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      // not JSON
    }
    if (!res.ok) {
      if (body.error === 'ACCOUNT_LOCKED') throw new SessionError('ACCOUNT_LOCKED');
      if (body.error === 'INVALID_CREDENTIALS') throw new SessionError('INVALID_CREDENTIALS');
      if (body.error === 'VALIDATION_FAILED') throw new SessionError('VALIDATION_FAILED');
      if (body.error === 'TOO_MANY_ATTEMPTS') throw new SessionError('TOO_MANY_ATTEMPTS');
      throw new SessionError('SERVER');
    }
    if (typeof body.token !== 'string' || !body.user || typeof body.user !== 'object') throw new SessionError('SERVER');
    this.saved = { token: body.token, user: body.user as SessionUser };
    await timedSet(this.store, KEY, JSON.stringify(this.saved));
    return this.saved.user;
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
