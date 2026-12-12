import { describe, expect, it, vi } from 'vitest';
import type { KeyValueStore } from '@retail-pos/sync-client';
import { CustomerSession, SessionError } from '../src/lib/customer/session';

function memoryStore(): KeyValueStore {
  const m = new Map<string, string>();
  return {
    async get(key) {
      return m.get(key);
    },
    async set(key, value) {
      m.set(key, value);
    },
  };
}

const ACCOUNT = { id: 'acc1', branchId: 'b1', customerId: 'c1', phone: '0300', createdAt: '2026-01-01' };

function okResponse(body: unknown, status = 200) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

describe('CustomerSession.load', () => {
  it('starts signed out when nothing was saved', async () => {
    const s = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test' });
    expect(s.token()).toBeUndefined();
    expect(s.account()).toBeUndefined();
  });

  it('restores a previously saved session', async () => {
    const store = memoryStore();
    await store.set('customer-session', JSON.stringify({ token: 't1', account: ACCOUNT }));
    const s = await CustomerSession.load(store, { baseUrl: 'https://api.test' });
    expect(s.token()).toBe('t1');
    expect(s.account()).toEqual(ACCOUNT);
  });

  it('starts signed out instead of crashing when the saved data is damaged', async () => {
    const store = memoryStore();
    await store.set('customer-session', '{not json');
    const s = await CustomerSession.load(store, { baseUrl: 'https://api.test' });
    expect(s.token()).toBeUndefined();
  });

  it('starts signed out when the saved data is missing a token or account', async () => {
    const store = memoryStore();
    await store.set('customer-session', JSON.stringify({ token: '', account: ACCOUNT }));
    const s = await CustomerSession.load(store, { baseUrl: 'https://api.test' });
    expect(s.token()).toBeUndefined();
  });

  it('a store.get that never resolves fails CustomerSession.load after a timeout instead of hanging the whole app forever', async () => {
    // CustomerAppProvider wraps the ENTIRE app, staff screens included, and only renders its children
    // once this resolves. A hung native storage read here -- most likely on a brand new device's very
    // first read of this key -- used to leave every screen stuck on the loading fallback forever, with
    // nothing in the logs: indistinguishable from a crash.
    vi.useFakeTimers();
    try {
      const hangingStore: KeyValueStore = { get: () => new Promise(() => {}), set: async () => {} };
      const settled = CustomerSession.load(hangingStore, { baseUrl: 'https://api.test' }).then(
        () => 'resolved' as const,
        () => 'rejected' as const,
      );
      await vi.advanceTimersByTimeAsync(8000);
      await expect(settled).resolves.toBe('rejected');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('CustomerSession.register', () => {
  it('rejects locally, without calling fetch, when a field is blank', async () => {
    const fetch = vi.fn();
    const s = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test', fetch });
    await expect(s.register('b1', '  ', '0300', 'pw')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('saves the token and account on success, persisting to the store', async () => {
    const store = memoryStore();
    const fetch = vi.fn().mockResolvedValue(okResponse({ token: 't1', account: ACCOUNT }));
    const s = await CustomerSession.load(store, { baseUrl: 'https://api.test/', fetch });
    const account = await s.register('b1', 'Ali', '0300', 'pw');
    expect(account).toEqual(ACCOUNT);
    expect(s.token()).toBe('t1');
    expect(fetch).toHaveBeenCalledWith('https://api.test/customer-auth/register', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse((await store.get('customer-session'))!)).toEqual({ token: 't1', account: ACCOUNT });
  });

  it('maps a known error code from a non-2xx response (e.g. PHONE_TAKEN)', async () => {
    const fetch = vi.fn().mockResolvedValue(okResponse({ error: 'PHONE_TAKEN' }, 409));
    const s = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test', fetch });
    await expect(s.register('b1', 'Ali', '0300', 'pw')).rejects.toMatchObject({ code: 'PHONE_TAKEN' });
  });

  it('maps BRANCH_NOT_FOUND from the server (a wrong/mistyped shop code), instead of a generic SERVER error', async () => {
    const fetch = vi.fn().mockResolvedValue(okResponse({ error: 'BRANCH_NOT_FOUND' }, 404));
    const s = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test', fetch });
    await expect(s.register('wrong-code', 'Ali', '0300', 'pw')).rejects.toMatchObject({ code: 'BRANCH_NOT_FOUND' });
  });
});

describe('CustomerSession.login', () => {
  it('rejects locally when phone or password is blank', async () => {
    const fetch = vi.fn();
    const s = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test', fetch });
    await expect(s.login('', 'pw')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('maps INVALID_CREDENTIALS from the server', async () => {
    const fetch = vi.fn().mockResolvedValue(okResponse({ error: 'INVALID_CREDENTIALS' }, 401));
    const s = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test', fetch });
    await expect(s.login('0300', 'wrong')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('maps ACCOUNT_LOCKED and TOO_MANY_ATTEMPTS from the server, instead of a generic SERVER error', async () => {
    const fetch = vi.fn().mockResolvedValue(okResponse({ error: 'ACCOUNT_LOCKED' }, 423));
    const s = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test', fetch });
    await expect(s.login('0300', 'pw')).rejects.toMatchObject({ code: 'ACCOUNT_LOCKED' });

    fetch.mockResolvedValue(okResponse({ error: 'TOO_MANY_ATTEMPTS' }, 429));
    const s2 = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test', fetch });
    await expect(s2.login('0300', 'pw')).rejects.toMatchObject({ code: 'TOO_MANY_ATTEMPTS' });
  });

  it('still maps a genuinely unrecognized error code to SERVER', async () => {
    const fetch = vi.fn().mockResolvedValue(okResponse({ error: 'SOMETHING_WEIRD' }, 418));
    const s = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test', fetch });
    await expect(s.login('0300', 'pw')).rejects.toMatchObject({ code: 'SERVER' });
  });

  it('maps any 5xx response to SERVER even with no parseable body', async () => {
    const fetch = vi.fn().mockResolvedValue({ status: 500, ok: false, json: async () => { throw new Error('not json'); } });
    const s = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test', fetch });
    await expect(s.login('0300', 'pw')).rejects.toMatchObject({ code: 'SERVER' });
  });

  it('maps an ok response with an unparseable/missing body to SERVER', async () => {
    const fetch = vi.fn().mockResolvedValue({ status: 200, ok: true, json: async () => { throw new Error('not json'); } });
    const s = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test', fetch });
    await expect(s.login('0300', 'pw')).rejects.toMatchObject({ code: 'SERVER' });
  });

  it('maps a thrown/rejected fetch (network failure) to NETWORK', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('offline'));
    const s = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test', fetch });
    await expect(s.login('0300', 'pw')).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('maps a fetch that never resolves to NETWORK once the timeout elapses', async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn().mockReturnValue(new Promise(() => {}));
      const s = await CustomerSession.load(memoryStore(), { baseUrl: 'https://api.test', fetch, timeoutMs: 1000 });
      const pending = s.login('0300', 'pw');
      const assertion = expect(pending).rejects.toMatchObject({ code: 'NETWORK' });
      await vi.advanceTimersByTimeAsync(1000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('CustomerSession.logout / expired', () => {
  it('clears the in-memory session and the store', async () => {
    const store = memoryStore();
    const fetch = vi.fn().mockResolvedValue(okResponse({ token: 't1', account: ACCOUNT }));
    const s = await CustomerSession.load(store, { baseUrl: 'https://api.test', fetch });
    await s.login('0300', 'pw');
    expect(s.token()).toBe('t1');

    await s.logout();
    expect(s.token()).toBeUndefined();
    expect(s.account()).toBeUndefined();
    expect(await store.get('customer-session')).toBe('');
  });

  it('expired() behaves the same as logout()', async () => {
    const store = memoryStore();
    const fetch = vi.fn().mockResolvedValue(okResponse({ token: 't1', account: ACCOUNT }));
    const s = await CustomerSession.load(store, { baseUrl: 'https://api.test', fetch });
    await s.login('0300', 'pw');
    await s.expired();
    expect(s.token()).toBeUndefined();
  });
});

describe('SessionError', () => {
  it('carries its code and any details', () => {
    const e = new SessionError('VALIDATION_FAILED', ['name required']);
    expect(e.code).toBe('VALIDATION_FAILED');
    expect(e.details).toEqual(['name required']);
    expect(e.name).toBe('SessionError');
  });
});
