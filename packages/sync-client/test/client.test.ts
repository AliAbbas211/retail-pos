import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOYALTY_CONFIG } from '@retail-pos/core';
import {
  LocalCache,
  MemoryStore,
  Outbox,
  SyncClient,
  TransportError,
  type PullResponse,
  type PushResponse,
  type PushResult,
  type Transport,
  type WireOp,
} from '../src';

class FakeTransport implements Transport {
  pushes: WireOp[][] = [];
  pulls: Array<string | undefined> = [];
  pushImpl: (ops: WireOp[]) => Promise<PushResponse> = async (ops) => ({ results: ops.map((o) => ({ clientId: o.clientId, type: o.type, status: 'CREATED' as const, id: `srv-${o.clientId}` })), serverTime: '' });
  pullImpl: (since?: string) => Promise<PullResponse> = async () => ({ cursor: '7', full: true, serverTime: '2026-11-11T10:00:00Z', products: [], customers: [], loyalty: DEFAULT_LOYALTY_CONFIG });
  push(ops: WireOp[]) {
    this.pushes.push(ops);
    return this.pushImpl(ops);
  }
  pull(since?: string) {
    this.pulls.push(since);
    return this.pullImpl(since);
  }
}

const clock = { now: new Date('2026-11-11T10:00:00Z') };
let box: Outbox;
let cache: LocalCache;
let tr: FakeTransport;
let client: SyncClient;
const sale = (clientId: string): WireOp => ({ type: 'SALE', clientId, payload: { items: [], payments: [] } });
const answer = (ops: WireOp[], status: PushResult['status'], extra: Partial<PushResult> = {}): PushResponse => ({ results: ops.map((o) => ({ clientId: o.clientId, type: o.type, status, ...extra })), serverTime: '' });

beforeEach(async () => {
  const store = new MemoryStore();
  box = await Outbox.load(store, () => clock.now);
  cache = await LocalCache.load(store);
  tr = new FakeTransport();
  client = new SyncClient(tr, box, cache);
});

describe('a good sync', () => {
  it('sends what is waiting, then pulls, and reports', async () => {
    await box.enqueue(sale('b1'));
    await box.enqueue(sale('b2'));
    const r = await client.sync();
    expect(r).toMatchObject({ status: 'OK', sent: 2, rejected: [], retry: 0, pulled: true });
    expect(tr.pushes).toHaveLength(1);
    expect(tr.pushes[0]?.map((o) => o.clientId)).toEqual(['b1', 'b2']);
    expect(box.pending()).toEqual([]);
    expect(cache.cursor()).toBe('7');
  });

  it('sends only the wire fields (no phone bookkeeping)', async () => {
    await box.enqueue(sale('b1'));
    await client.sync();
    expect(Object.keys(tr.pushes[0]![0]!).sort()).toEqual(['clientId', 'payload', 'type']);
  });

  it('with an empty queue it only pulls (no empty push, the server would refuse it)', async () => {
    await client.sync();
    expect(tr.pushes).toEqual([]);
    expect(tr.pulls).toEqual([undefined]);
  });

  it('asks only for what changed since the last pull', async () => {
    await client.sync();
    await client.sync();
    expect(tr.pulls).toEqual([undefined, '7']);
  });

  it('sends a long queue in batches of 100', async () => {
    for (let i = 1; i <= 230; i++) await box.enqueue(sale(`b${i}`));
    const r = await client.sync();
    expect(tr.pushes.map((p) => p.length)).toEqual([100, 100, 30]);
    expect(r.sent).toBe(230);
    expect(box.pending()).toEqual([]);
  });
});

describe('a bad day', () => {
  it('no internet: everything stays, nothing is lost', async () => {
    await box.enqueue(sale('b1'));
    tr.pushImpl = async () => {
      throw new TransportError('NETWORK');
    };
    const r = await client.sync();
    expect(r).toMatchObject({ status: 'OFFLINE', sent: 0, pulled: false });
    expect(box.pending()).toHaveLength(1);
    expect(box.pending()[0]?.attempts).toBe(0);
    expect(tr.pulls).toEqual([]);
  });

  it('internet drops after the push: the bills are saved as sent, the pull is tried next time', async () => {
    await box.enqueue(sale('b1'));
    tr.pullImpl = async () => {
      throw new TransportError('NETWORK');
    };
    const r = await client.sync();
    expect(r).toMatchObject({ status: 'OFFLINE', sent: 1, pulled: false });
    expect(box.pending()).toEqual([]);
  });

  it('the login ran out: stops and says so', async () => {
    await box.enqueue(sale('b1'));
    tr.pushImpl = async () => {
      throw new TransportError('AUTH', 'AUTH', 401);
    };
    expect((await client.sync()).status).toBe('AUTH_REQUIRED');
    expect(box.pending()).toHaveLength(1);
    expect(tr.pulls).toEqual([]);
  });

  it('server error: stops, keeps the queue, tries again later (with a wait)', async () => {
    await box.enqueue(sale('b1'));
    tr.pushImpl = async () => {
      throw new TransportError('SERVER', 'SERVER', 500);
    };
    const r = await client.sync();
    expect(r.status).toBe('SERVER_ERROR');
    expect(box.pending()).toHaveLength(1);
    expect(box.pending()[0]?.attempts).toBe(1);
    expect(tr.pushes).toHaveLength(1);
  });

  it('an answer that does not match what was sent counts as a server error and changes nothing', async () => {
    await box.enqueue(sale('b1'));
    await box.enqueue(sale('b2'));
    tr.pushImpl = async (ops) => answer(ops.slice(0, 1), 'CREATED');
    expect((await client.sync()).status).toBe('SERVER_ERROR');
    expect(box.pending()).toHaveLength(2);
  });

  it('a refused bill goes to review and the rest carry on', async () => {
    await box.enqueue(sale('b1'));
    await box.enqueue(sale('b2'));
    tr.pushImpl = async (ops) => ({
      results: [
        { clientId: ops[0]!.clientId, type: 'SALE', status: 'REJECTED', error: { code: 'PAYMENT_MISMATCH', details: [] } },
        { clientId: ops[1]!.clientId, type: 'SALE', status: 'CREATED', id: 's2' },
      ],
      serverTime: '',
    });
    const r = await client.sync();
    expect(r).toMatchObject({ status: 'OK', sent: 1 });
    expect(r.rejected.map((o) => o.clientId)).toEqual(['b1']);
    expect(box.review()).toHaveLength(1);
    expect(box.pending()).toEqual([]);
  });

  it('RETRY waits and is not sent again in the same sync', async () => {
    await box.enqueue(sale('b1'));
    tr.pushImpl = async (ops) => answer(ops, 'RETRY', { error: { code: 'INTERNAL_ERROR', details: [] } });
    const r = await client.sync();
    expect(r).toMatchObject({ status: 'OK', sent: 0, retry: 1 });
    expect(tr.pushes).toHaveLength(1);
    expect(box.pending()).toHaveLength(1);
  });

  it('a cursor the server does not know: starts over with a full pull', async () => {
    await client.sync();
    tr.pullImpl = async (since) => {
      if (since !== undefined) throw new TransportError('CURSOR_INVALID', 'CURSOR_INVALID', 400);
      return { cursor: '3', full: true, serverTime: '', products: [], customers: [], loyalty: DEFAULT_LOYALTY_CONFIG };
    };
    const r = await client.sync();
    expect(r.status).toBe('OK');
    expect(tr.pulls).toEqual([undefined, '7', undefined]);
    expect(cache.cursor()).toBe('3');
  });

  it('gives up if even a full pull is refused as a bad cursor (no endless loop)', async () => {
    tr.pullImpl = async () => {
      throw new TransportError('CURSOR_INVALID');
    };
    expect((await client.sync()).status).toBe('SERVER_ERROR');
    expect(tr.pulls).toHaveLength(1);
  });

  it('a whole-request refusal (bad request) is reported and the queue is kept', async () => {
    await box.enqueue(sale('b1'));
    tr.pushImpl = async () => {
      throw new TransportError('BAD_REQUEST', 'BAD_REQUEST', 400);
    };
    expect((await client.sync()).status).toBe('SERVER_ERROR');
    expect(box.pending()).toHaveLength(1);
  });
});

describe('sync now', () => {
  it('tries what is waiting for its backoff when a person asks for it', async () => {
    await box.enqueue(sale('b1'));
    tr.pushImpl = async () => {
      throw new TransportError('SERVER', 'SERVER', 503);
    };
    await client.sync();
    expect(box.due()).toEqual([]);
    tr.pushImpl = async (ops) => answer(ops, 'CREATED');
    expect((await client.sync()).sent).toBe(0);
    expect(await client.sync({ force: true })).toMatchObject({ status: 'OK', sent: 1 });
    expect(box.pending()).toEqual([]);
  });
});

describe('only one sync at a time', () => {
  it('two taps at once make one trip', async () => {
    await box.enqueue(sale('b1'));
    const [a, b] = await Promise.all([client.sync(), client.sync()]);
    expect(a).toBe(b);
    expect(tr.pushes).toHaveLength(1);
  });

  it('after it finishes a new one can run', async () => {
    await client.sync();
    await client.sync();
    expect(tr.pulls).toHaveLength(2);
  });

  it('a sync that fails does not block the next one', async () => {
    tr.pullImpl = async () => {
      throw new Error('boom');
    };
    await expect(client.sync()).resolves.toMatchObject({ status: 'SERVER_ERROR' });
    tr.pullImpl = async () => ({ cursor: '1', full: true, serverTime: '', products: [], customers: [], loyalty: DEFAULT_LOYALTY_CONFIG });
    await expect(client.sync()).resolves.toMatchObject({ status: 'OK' });
  });
});
