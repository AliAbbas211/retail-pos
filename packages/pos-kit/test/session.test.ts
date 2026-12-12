import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore } from '@retail-pos/sync-client';
import { Session, SessionError } from '../src';

const user = { id: 'u1', branchId: 'b1', name: 'Ali', identifier: 'ali@shop.pk', role: 'CASHIER', isActive: true, createdAt: '' };
interface Call {
  url: string;
  init: { method: string; headers: Record<string, string>; body?: string };
}
let calls: Call[];
let reply: (c: Call) => { status: number; body?: unknown } | Error;
const fetchFake = (async (url: string, init: Call['init']) => {
  const c = { url, init };
  calls.push(c);
  const r = reply(c);
  if (r instanceof Error) throw r;
  return { status: r.status, ok: r.status < 300, json: async () => r.body ?? {} };
}) as never;

let store: MemoryStore;
const make = () => Session.load(store, { baseUrl: 'https://shop.test/api/', fetch: fetchFake, timeoutMs: 50 });
const fail = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof SessionError ? e.code : String(e);
  }
  return 'none';
};

beforeEach(() => {
  store = new MemoryStore();
  calls = [];
  reply = () => ({ status: 200, body: { token: 'tok-1', user } });
});

describe('Session', () => {
  it('starts signed out', async () => {
    const s = await make();
    expect(s.user()).toBeUndefined();
    expect(s.token()).toBeUndefined();
  });

  it('login sends the identifier and password and keeps the token and the person', async () => {
    const s = await make();
    await s.login('  ALI@shop.pk ', 'secret');
    expect(calls[0]).toMatchObject({ url: 'https://shop.test/api/auth/login', init: { method: 'POST' } });
    expect(JSON.parse(calls[0]!.init.body!)).toEqual({ identifier: 'ALI@shop.pk', password: 'secret' });
    expect(s.token()).toBe('tok-1');
    expect(s.user()?.name).toBe('Ali');
  });

  it('stays signed in after the app is closed and opened again, even with no internet', async () => {
    await (await make()).login('ali@shop.pk', 'secret');
    reply = () => new TypeError('Network request failed');
    const again = await make();
    expect(again.token()).toBe('tok-1');
    expect(again.user()?.role).toBe('CASHIER');
  });

  it('knows the reason when the login is refused', async () => {
    const s = await make();
    reply = () => ({ status: 401, body: { error: 'INVALID_CREDENTIALS' } });
    expect(await fail(s.login('a', 'b'))).toBe('INVALID_CREDENTIALS');
    reply = () => ({ status: 423, body: { error: 'ACCOUNT_LOCKED' } });
    expect(await fail(s.login('a', 'b'))).toBe('ACCOUNT_LOCKED');
    expect(s.token()).toBeUndefined();
  });

  it('knows when the IP has been throttled for too many attempts, instead of calling it a server problem', async () => {
    const s = await make();
    reply = () => ({ status: 429, body: { error: 'TOO_MANY_ATTEMPTS' } });
    expect(await fail(s.login('a', 'b'))).toBe('TOO_MANY_ATTEMPTS');
  });

  it('says NETWORK when there is no internet and SERVER when the server is broken', async () => {
    const s = await make();
    reply = () => new TypeError('Network request failed');
    expect(await fail(s.login('a', 'b'))).toBe('NETWORK');
    reply = () => ({ status: 500 });
    expect(await fail(s.login('a', 'b'))).toBe('SERVER');
    reply = () => ({ status: 200, body: { nothing: 1 } });
    expect(await fail(s.login('a', 'b'))).toBe('SERVER');
  });

  it('empty fields are refused without calling the server', async () => {
    const s = await make();
    expect(await fail(s.login('  ', 'x'))).toBe('VALIDATION_FAILED');
    expect(await fail(s.login('a', ''))).toBe('VALIDATION_FAILED');
    expect(calls).toEqual([]);
  });

  it('a failed login does not sign out someone who is already in', async () => {
    const s = await make();
    await s.login('ali@shop.pk', 'secret');
    reply = () => ({ status: 401, body: { error: 'INVALID_CREDENTIALS' } });
    await fail(s.login('ali@shop.pk', 'wrong'));
    expect(s.token()).toBe('tok-1');
  });

  it('logout forgets the person for good', async () => {
    const s = await make();
    await s.login('ali@shop.pk', 'secret');
    await s.logout();
    expect(s.token()).toBeUndefined();
    expect((await make()).token()).toBeUndefined();
  });

  it('expired() signs out when the server said the token is no good (like logout)', async () => {
    const s = await make();
    await s.login('ali@shop.pk', 'secret');
    await s.expired();
    expect(s.token()).toBeUndefined();
    expect(s.user()).toBeUndefined();
  });

  it('can tell what the person is allowed to do', async () => {
    const s = await make();
    await s.login('ali@shop.pk', 'secret');
    expect(s.can('sales.create')).toBe(true);
    expect(s.can('sales.refund')).toBe(false);
    expect(s.can('cashbook.manage')).toBe(false);
    await s.logout();
    expect(s.can('sales.create')).toBe(false);
  });

  it('survives damaged saved data', async () => {
    await store.set('session', '{{{');
    expect((await make()).token()).toBeUndefined();
  });

  it('a store.get that never resolves fails Session.load after a timeout instead of hanging app startup forever', async () => {
    // Session.load runs inside createCore()'s Promise.all alongside Outbox/LocalCache/shop-profile
    // loading -- a hung read here, most likely on a brand new device's very first read of this key, used
    // to block the whole app's startup forever with nothing in the logs (looking exactly like a crash).
    vi.useFakeTimers();
    try {
      vi.spyOn(store, 'get').mockImplementation(() => new Promise(() => {}));
      const settled = make().then(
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
