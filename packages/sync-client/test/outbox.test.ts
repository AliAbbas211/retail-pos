import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore, Outbox, backoffMs, type PushResult, type WireOp } from '../src';

let store: MemoryStore;
let clock: { now: Date };
let box: Outbox;
const now = () => clock.now;
const at = (s: number) => new Date(clock.now.getTime() + s * 1000);

const sale = (clientId: string): WireOp => ({ type: 'SALE', clientId, payload: { items: [], payments: [] } });
const ret = (clientId: string, saleClientId: string): WireOp => ({ type: 'SALE_RETURN', clientId, payload: { saleClientId, items: [{ lineNo: 1, quantity: 1 }] } });
const res = (clientId: string, status: PushResult['status'], extra: Partial<PushResult> = {}): PushResult => ({ clientId, type: 'SALE', status, ...extra });

beforeEach(async () => {
  store = new MemoryStore();
  clock = { now: new Date('2026-11-11T10:00:00Z') };
  box = await Outbox.load(store, now);
});

describe('enqueue', () => {
  it('keeps operations in the order they were made and remembers them across restarts', async () => {
    await box.enqueue(sale('b1'));
    await box.enqueue(sale('b2'));
    expect(box.pending().map((o) => o.clientId)).toEqual(['b1', 'b2']);
    const again = await Outbox.load(store, now);
    expect(again.pending().map((o) => o.clientId)).toEqual(['b1', 'b2']);
    expect(again.pending()[0]).toMatchObject({ type: 'SALE', state: 'PENDING', attempts: 0, createdAt: '2026-11-11T10:00:00.000Z' });
  });

  it('refuses a clientId that is already waiting (a double tap must not make two bills)', async () => {
    await box.enqueue(sale('b1'));
    await expect(box.enqueue(sale('b1'))).rejects.toThrow('DUPLICATE_CLIENT_ID');
    expect(box.pending()).toHaveLength(1);
  });

  it('survives a store that holds nothing or garbage', async () => {
    const bad = new MemoryStore();
    await bad.set('outbox', 'not json');
    expect((await Outbox.load(bad, now)).pending()).toEqual([]);
  });

  it('a store.get that never resolves fails the load after a timeout instead of hanging app startup forever', async () => {
    // Outbox.load runs inside createCore()'s Promise.all alongside Session/LocalCache/shop-profile
    // loading -- a hung read here, most likely on a brand new device's very first read of this key, used
    // to block the whole app's startup forever with nothing in the logs.
    vi.useFakeTimers();
    try {
      const hanging = new MemoryStore();
      vi.spyOn(hanging, 'get').mockImplementation(() => new Promise(() => {}));
      const settled = Outbox.load(hanging, now).then(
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

describe('due', () => {
  it('gives pending operations in order, at most 100 at a time', async () => {
    for (let i = 1; i <= 120; i++) await box.enqueue(sale(`b${i}`));
    const batch = box.due();
    expect(batch).toHaveLength(100);
    expect(batch[0]?.clientId).toBe('b1');
    expect(batch[99]?.clientId).toBe('b100');
  });

  it('waits for the backoff time after a RETRY', async () => {
    await box.enqueue(sale('b1'));
    await box.applyResults(box.due(), [res('b1', 'RETRY', { error: { code: 'INTERNAL_ERROR', details: [] } })]);
    expect(box.due()).toEqual([]);
    expect(box.pending()[0]).toMatchObject({ attempts: 1, nextAttemptAt: at(backoffMs(1) / 1000).toISOString() });
    clock.now = at(backoffMs(1) / 1000 + 1);
    expect(box.due().map((o) => o.clientId)).toEqual(['b1']);
  });

  it('a person pressing "sync now" does not wait for the backoff', async () => {
    await box.enqueue(sale('b1'));
    await box.applyResults(box.due(), [res('b1', 'RETRY')]);
    expect(box.due()).toEqual([]);
    expect(box.due({ force: true }).map((o) => o.clientId)).toEqual(['b1']);
  });

  it('the backoff grows and stops at five minutes', () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([5_000, 10_000, 20_000, 40_000]);
    expect(backoffMs(10)).toBe(300_000);
    expect(backoffMs(100)).toBe(300_000);
  });

  it('holds back a return while its bill is still waiting but not due', async () => {
    await box.enqueue(sale('b1'));
    await box.enqueue(ret('r1', 'b1'));
    await box.applyResults(box.due(), [res('b1', 'RETRY'), res('r1', 'REJECTED', { type: 'SALE_RETURN', error: { code: 'SALE_NOT_SYNCED', details: ['b1'] } })]);
    expect(box.due()).toEqual([]);
    clock.now = at(60);
    expect(box.due().map((o) => o.clientId)).toEqual(['b1', 'r1']);
  });

  it('a return goes along with its bill in the same batch', async () => {
    await box.enqueue(sale('b1'));
    await box.enqueue(ret('r1', 'b1'));
    expect(box.due().map((o) => o.clientId)).toEqual(['b1', 'r1']);
  });
});

describe('applyResults', () => {
  it('CREATED and DUPLICATE leave the queue; they are reported back', async () => {
    await box.enqueue(sale('b1'));
    await box.enqueue(sale('b2'));
    const done = await box.applyResults(box.due(), [res('b1', 'CREATED', { id: 's1', receiptNo: '000001' }), res('b2', 'DUPLICATE', { id: 's2' })]);
    expect(box.pending()).toEqual([]);
    expect(done.finished.map((r) => [r.clientId, r.status, r.id])).toEqual([['b1', 'CREATED', 's1'], ['b2', 'DUPLICATE', 's2']]);
    expect((await Outbox.load(store, now)).pending()).toEqual([]);
  });

  it('REJECTED goes to the review list with the reason, and does not block the rest', async () => {
    await box.enqueue(sale('b1'));
    await box.enqueue(sale('b2'));
    const done = await box.applyResults(box.due(), [
      res('b1', 'REJECTED', { error: { code: 'PURCHASE_LIMIT_EXCEEDED', details: ['p1'] } }),
      res('b2', 'CREATED', { id: 's2' }),
    ]);
    expect(box.pending()).toEqual([]);
    expect(box.review()).toMatchObject([{ clientId: 'b1', state: 'REVIEW', error: { code: 'PURCHASE_LIMIT_EXCEEDED', details: ['p1'] } }]);
    expect(done.rejected.map((o) => o.clientId)).toEqual(['b1']);
    expect((await Outbox.load(store, now)).review()).toHaveLength(1);
  });

  it('RETRY keeps it waiting with a later time', async () => {
    await box.enqueue(sale('b1'));
    const done = await box.applyResults(box.due(), [res('b1', 'RETRY')]);
    expect(done.retry).toBe(1);
    expect(box.pending()).toHaveLength(1);
    await box.applyResults(box.pending(), [res('b1', 'RETRY')]);
    expect(box.pending()[0]?.attempts).toBe(2);
  });

  it('a return refused as SALE_NOT_SYNCED while its bill is still waiting just waits too', async () => {
    await box.enqueue(sale('b1'));
    await box.enqueue(ret('r1', 'b1'));
    const done = await box.applyResults(box.due(), [res('b1', 'RETRY'), res('r1', 'REJECTED', { type: 'SALE_RETURN', error: { code: 'SALE_NOT_SYNCED', details: ['b1'] } })]);
    expect(box.review()).toEqual([]);
    expect(box.pending().map((o) => o.clientId)).toEqual(['b1', 'r1']);
    expect(done.rejected).toEqual([]);
  });

  it('SALE_NOT_SYNCED for a bill that is NOT waiting any more (it was refused) is a real refusal', async () => {
    await box.enqueue(ret('r1', 'b1'));
    await box.applyResults(box.due(), [res('r1', 'REJECTED', { type: 'SALE_RETURN', error: { code: 'SALE_NOT_SYNCED', details: ['b1'] } })]);
    expect(box.review().map((o) => o.clientId)).toEqual(['r1']);
  });

  it('refuses an answer that does not match what was sent, and changes nothing', async () => {
    await box.enqueue(sale('b1'));
    await box.enqueue(sale('b2'));
    await expect(box.applyResults(box.due(), [res('b1', 'CREATED')])).rejects.toThrow('RESULT_MISMATCH');
    await expect(box.applyResults(box.due(), [res('b1', 'CREATED'), res('zzz', 'CREATED')])).rejects.toThrow('RESULT_MISMATCH');
    expect(box.pending()).toHaveLength(2);
  });

  it('ignores an operation that was dismissed while the request was on its way', async () => {
    await box.enqueue(sale('b1'));
    const sent = box.due();
    await box.discard('b1');
    const done = await box.applyResults(sent, [res('b1', 'CREATED', { id: 's1' })]);
    expect(done.finished).toHaveLength(1);
    expect(box.pending()).toEqual([]);
  });
});

describe('the review list', () => {
  beforeEach(async () => {
    await box.enqueue(sale('b1'));
    await box.applyResults(box.due(), [res('b1', 'REJECTED', { error: { code: 'CREDIT_LIMIT_EXCEEDED', details: [] } })]);
  });

  it('a person can send it again (back to pending, errors cleared)', async () => {
    await box.retryReview('b1');
    expect(box.review()).toEqual([]);
    expect(box.pending()[0]).toMatchObject({ clientId: 'b1', state: 'PENDING', attempts: 0 });
    expect(box.pending()[0]?.error).toBeUndefined();
  });

  it('or throw it away', async () => {
    await box.discard('b1');
    expect(box.review()).toEqual([]);
    expect((await Outbox.load(store, now)).review()).toEqual([]);
  });

  it('retrying something that is not in review does nothing', async () => {
    await box.retryReview('nope');
    expect(box.pending()).toEqual([]);
  });
});
