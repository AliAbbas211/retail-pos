import { beforeEach, describe, expect, it } from 'vitest';
import { PushService, type PushMessage } from '../src/push/service';
import { createMemoryStore } from '../src/store';
import { BRANCH, makeWorld } from './fixtures';

describe('PushService.registerToken', () => {
  let push: PushService;
  let now: () => Date;
  let sent: Array<{ tokens: string[] } & PushMessage>;

  beforeEach(() => {
    const clock = { now: new Date('2026-12-18T09:00:00Z') };
    now = () => clock.now;
    const store = createMemoryStore({ now });
    sent = [];
    push = new PushService(store.uow, { send: async (tokens, message) => void sent.push({ tokens, ...message }) });
  });

  it('ignores a blank or whitespace-only token -- the app not yet having permission is routine, not an error', async () => {
    await push.registerToken(BRANCH, 'cust-1', '', 'android', now);
    await push.registerToken(BRANCH, 'cust-1', '   ', 'android', now);
    await push.notifyOrderStatus(BRANCH, {
      id: 'o1', branchId: BRANCH, orderNo: 'ORD-000001', clientId: 'c1', customerId: 'cust-1',
      status: 'ACCEPTED', lines: [], itemCount: 0, subtotal: 0, createdAt: now().toISOString(), updatedAt: now().toISOString(),
    });
    expect(sent).toHaveLength(0);
  });

  it('trims surrounding whitespace before storing the token', async () => {
    await push.registerToken(BRANCH, 'cust-1', '  tok-1  ', 'ios', now);
    await push.notifyOrderStatus(BRANCH, {
      id: 'o1', branchId: BRANCH, orderNo: 'ORD-000001', clientId: 'c1', customerId: 'cust-1',
      status: 'ACCEPTED', lines: [], itemCount: 0, subtotal: 0, createdAt: now().toISOString(), updatedAt: now().toISOString(),
    });
    expect(sent[0]?.tokens).toEqual(['tok-1']);
  });

  it('never throws even if the sender itself fails -- a push problem must not surface to the caller', async () => {
    const store = createMemoryStore({ now });
    const failing = new PushService(store.uow, { send: async () => { throw new Error('network down'); } });
    await failing.registerToken(BRANCH, 'cust-1', 'tok-1', 'android', now);
    await expect(
      failing.notifyOrderStatus(BRANCH, {
        id: 'o1', branchId: BRANCH, orderNo: 'ORD-000001', clientId: 'c1', customerId: 'cust-1',
        status: 'ACCEPTED', lines: [], itemCount: 0, subtotal: 0, createdAt: now().toISOString(), updatedAt: now().toISOString(),
      }),
    ).resolves.toBeUndefined();
  });

  it('sends no message for a status with nothing customer-facing to say (PENDING, CANCELLED)', async () => {
    await push.registerToken(BRANCH, 'cust-1', 'tok-1', 'android', now);
    for (const status of ['PENDING', 'CANCELLED'] as const) {
      await push.notifyOrderStatus(BRANCH, {
        id: 'o1', branchId: BRANCH, orderNo: 'ORD-000001', clientId: 'c1', customerId: 'cust-1',
        status, lines: [], itemCount: 0, subtotal: 0, createdAt: now().toISOString(), updatedAt: now().toISOString(),
      });
    }
    expect(sent).toHaveLength(0);
  });
});

describe('PushService wired through OrderService (integration via fixtures)', () => {
  let w: Awaited<ReturnType<typeof makeWorld>>;
  beforeEach(async () => {
    w = await makeWorld();
  });

  it('the order number appears in the push body so the customer knows which order', async () => {
    await w.push.registerToken(BRANCH, w.kamran.id, 'tok', 'android', () => w.clock.now);
    const { order } = await w.orders.placeOrder(BRANCH, w.kamran.id, { clientId: 'c1', items: [{ productId: w.tapal.id, quantity: 1 }] });
    await w.orders.setStatus(BRANCH, order.id, 'ACCEPTED');
    expect(w.sentPushes[0]?.body).toContain(order.orderNo);
  });
});
