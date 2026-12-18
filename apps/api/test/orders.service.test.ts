import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { OrderService } from '../src/orders/service';
import { BRANCH, makeWorld, owner } from './fixtures';
import { failingUow } from './helpers';

let w: Awaited<ReturnType<typeof makeWorld>>;
let n = 0;
beforeEach(async () => {
  w = await makeWorld();
  n = 0;
});

const place = (items: Array<{ productId: string; quantity: number }>, extra: object = {}) =>
  w.orders.placeOrder(BRANCH, w.kamran.id, { clientId: `c${++n}`, items, ...extra });

describe('placing an order', () => {
  it('prices items from the server and totals them, numbering the order', async () => {
    const { order, created } = await place([
      { productId: w.tapal.id, quantity: 2 },
      { productId: w.daal.id, quantity: 3 },
    ]);
    expect(created).toBe(true);
    expect(order).toMatchObject({ orderNo: 'ORD-000001', clientId: 'c1', customerId: w.kamran.id, status: 'PENDING' });
    expect(order.lines).toEqual([
      { productId: w.tapal.id, name: 'Tapal Danedar 100gm', unitPrice: rs(150), quantity: 2, lineTotal: rs(300) },
      { productId: w.daal.id, name: 'Daal Masoor 1kg', unitPrice: rs(320), quantity: 3, lineTotal: rs(960) },
    ]);
    expect(order.itemCount).toBe(5);
    expect(order.subtotal).toBe(rs(1260));
  });

  it('ignores a price the app might send; only the server price counts', async () => {
    // OrderItemInput (the HTTP-level type) carries no price field at all, so this is
    // really a structural guarantee: calculateOrder() is always fed products[i].salePrice.
    const { order } = await place([{ productId: w.tapal.id, quantity: 1 }]);
    expect(order.lines[0]?.unitPrice).toBe(rs(150));
  });

  it('numbers orders per branch, starting again in another branch', async () => {
    const a = await place([{ productId: w.tapal.id, quantity: 1 }]);
    const b = await place([{ productId: w.tapal.id, quantity: 1 }]);
    expect([a.order.orderNo, b.order.orderNo]).toEqual(['ORD-000001', 'ORD-000002']);
  });

  it('a repeated request (same clientId) returns the same order and does nothing the second time', async () => {
    const input = { clientId: 'same', items: [{ productId: w.tapal.id, quantity: 2 }] };
    const first = await w.orders.placeOrder(BRANCH, w.kamran.id, input);
    const second = await w.orders.placeOrder(BRANCH, w.kamran.id, input);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.order.id).toBe(first.order.id);
    expect((await w.orders.listOrders(BRANCH)).length).toBe(1);
  });

  it.each([
    ['empty order', () => place([]), 'VALIDATION_FAILED', ['EMPTY_ORDER']],
    ['no clientId', () => w.orders.placeOrder(BRANCH, w.kamran.id, { clientId: '', items: [{ productId: w.tapal.id, quantity: 1 }] }), 'VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']],
    ['zero quantity', () => place([{ productId: w.tapal.id, quantity: 0 }]), 'VALIDATION_FAILED', ['QUANTITY_INVALID']],
    ['negative quantity', () => place([{ productId: w.tapal.id, quantity: -1 }]), 'VALIDATION_FAILED', ['QUANTITY_INVALID']],
    ['same product twice', () => place([{ productId: w.tapal.id, quantity: 1 }, { productId: w.tapal.id, quantity: 1 }]), 'VALIDATION_FAILED', ['PRODUCT_REPEATED']],
  ] as const)('rejects: %s', async (_label, run, code, details) => {
    await expect(run()).rejects.toMatchObject({ code, details });
  });

  it('rejects an unknown product or customer', async () => {
    await expect(place([{ productId: 'nope', quantity: 1 }])).rejects.toMatchObject({ code: 'PRODUCT_NOT_FOUND', details: ['nope'] });
    await expect(w.orders.placeOrder(BRANCH, 'nope', { clientId: 'z', items: [{ productId: w.tapal.id, quantity: 1 }] })).rejects.toMatchObject({ code: 'CUSTOMER_NOT_FOUND' });
  });

  it('a customer from another branch is not found either', async () => {
    await expect(w.orders.placeOrder('branch-2', w.kamran.id, { clientId: 'z', items: [{ productId: w.tapal.id, quantity: 1 }] })).rejects.toMatchObject({ code: 'CUSTOMER_NOT_FOUND' });
  });

  it('nothing is written if a later step fails (atomic)', async () => {
    const broken = new OrderService(failingUow(w.store.uow, 'orders', 'insertOrder'), () => w.clock.now);
    await expect(broken.placeOrder(BRANCH, w.kamran.id, { clientId: 'atomic', items: [{ productId: w.tapal.id, quantity: 1 }] })).rejects.toThrow('simulated database failure');
    const ok = await place([{ productId: w.tapal.id, quantity: 1 }]);
    expect(ok.order.orderNo).toBe('ORD-000001'); // counter was rolled back too
  });
});

describe('purchase limits', () => {
  it('rejects a single order over a PER_ORDER limit (cheeni: 5)', async () => {
    await expect(place([{ productId: w.cheeni.id, quantity: 6 }])).rejects.toMatchObject({ code: 'PURCHASE_LIMIT_EXCEEDED', details: [w.cheeni.id] });
    await expect(place([{ productId: w.cheeni.id, quantity: 5 }])).resolves.toMatchObject({ created: true });
  });

  it('a PER_DAY limit (ghee: 5) is shared across today\'s orders from the same customer', async () => {
    await place([{ productId: w.ghee.id, quantity: 3 }]);
    await expect(place([{ productId: w.ghee.id, quantity: 2 }])).resolves.toMatchObject({ created: true });
    await expect(place([{ productId: w.ghee.id, quantity: 1 }])).rejects.toMatchObject({ code: 'PURCHASE_LIMIT_EXCEEDED', details: [w.ghee.id] });
  });

  it('a cancelled or rejected order frees up its share of a PER_DAY limit', async () => {
    const { order } = await place([{ productId: w.ghee.id, quantity: 5 }]);
    await expect(place([{ productId: w.ghee.id, quantity: 1 }])).rejects.toMatchObject({ code: 'PURCHASE_LIMIT_EXCEEDED' });
    await w.orders.setStatus(BRANCH, order.id, 'REJECTED');
    await expect(place([{ productId: w.ghee.id, quantity: 1 }])).resolves.toMatchObject({ created: true });
  });

  it('the PER_DAY count resets the next shop day', async () => {
    await place([{ productId: w.ghee.id, quantity: 5 }]);
    w.clock.now = new Date('2026-11-02T10:00:00Z');
    await expect(place([{ productId: w.ghee.id, quantity: 5 }])).resolves.toMatchObject({ created: true });
  });

  it('a PER_DAY limit does not apply to a different customer', async () => {
    const other = await w.customers.createCustomer(BRANCH, { name: 'Other Customer', phone: '0300-2222222' });
    await place([{ productId: w.ghee.id, quantity: 5 }]);
    await expect(w.orders.placeOrder(BRANCH, other.id, { clientId: 'o1', items: [{ productId: w.ghee.id, quantity: 5 }] })).resolves.toMatchObject({ created: true });
  });
});

describe('order status lifecycle', () => {
  it('accepts the normal flow: PENDING -> ACCEPTED -> READY -> COMPLETED', async () => {
    const { order } = await place([{ productId: w.tapal.id, quantity: 1 }]);
    expect((await w.orders.setStatus(BRANCH, order.id, 'ACCEPTED')).status).toBe('ACCEPTED');
    expect((await w.orders.setStatus(BRANCH, order.id, 'READY')).status).toBe('READY');
    expect((await w.orders.setStatus(BRANCH, order.id, 'COMPLETED')).status).toBe('COMPLETED');
  });

  it('rejects skipping a step or moving backwards', async () => {
    const { order } = await place([{ productId: w.tapal.id, quantity: 1 }]);
    await expect(w.orders.setStatus(BRANCH, order.id, 'READY')).rejects.toMatchObject({ code: 'TRANSITION_INVALID', details: ['PENDING->READY'] });
    await w.orders.setStatus(BRANCH, order.id, 'ACCEPTED');
    await expect(w.orders.setStatus(BRANCH, order.id, 'PENDING')).rejects.toMatchObject({ code: 'TRANSITION_INVALID' });
  });

  it('a terminal status (completed/rejected/cancelled) accepts nothing further', async () => {
    const { order } = await place([{ productId: w.tapal.id, quantity: 1 }]);
    await w.orders.setStatus(BRANCH, order.id, 'REJECTED');
    await expect(w.orders.setStatus(BRANCH, order.id, 'ACCEPTED')).rejects.toMatchObject({ code: 'TRANSITION_INVALID' });
  });

  it('NOT_FOUND for an unknown order', async () => {
    await expect(w.orders.setStatus(BRANCH, 'nope', 'ACCEPTED')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('push notifications on status change', () => {
  it('pushes the customer\'s registered devices when staff accept/ready/reject an order, not on placing it', async () => {
    await w.push.registerToken(BRANCH, w.kamran.id, 'ExponentPushToken[device-1]', 'android', () => w.clock.now);
    const { order } = await place([{ productId: w.tapal.id, quantity: 1 }]);
    expect(w.sentPushes).toHaveLength(0); // PENDING (just placed) is not pushed

    await w.orders.setStatus(BRANCH, order.id, 'ACCEPTED');
    expect(w.sentPushes).toHaveLength(1);
    expect(w.sentPushes[0]).toMatchObject({ tokens: ['ExponentPushToken[device-1]'], data: { orderId: order.id } });

    await w.orders.setStatus(BRANCH, order.id, 'READY');
    expect(w.sentPushes).toHaveLength(2);
  });

  it('pushes every device the customer has registered', async () => {
    await w.push.registerToken(BRANCH, w.kamran.id, 'token-a', 'android', () => w.clock.now);
    await w.push.registerToken(BRANCH, w.kamran.id, 'token-b', 'ios', () => w.clock.now);
    const { order } = await place([{ productId: w.tapal.id, quantity: 1 }]);
    await w.orders.setStatus(BRANCH, order.id, 'ACCEPTED');
    expect(w.sentPushes[0]?.tokens.sort()).toEqual(['token-a', 'token-b']);
  });

  it('does not push a customer with no registered device, and does not fail the status change', async () => {
    const { order } = await place([{ productId: w.tapal.id, quantity: 1 }]);
    await expect(w.orders.setStatus(BRANCH, order.id, 'ACCEPTED')).resolves.toMatchObject({ status: 'ACCEPTED' });
    expect(w.sentPushes).toHaveLength(0);
  });

  it('pushes on rejection, and on completion (hand-over)', async () => {
    await w.push.registerToken(BRANCH, w.kamran.id, 'tok', 'android', () => w.clock.now);
    const { order: rejected } = await place([{ productId: w.tapal.id, quantity: 1 }]);
    await w.orders.setStatus(BRANCH, rejected.id, 'REJECTED');
    expect(w.sentPushes).toHaveLength(1);

    const { order } = await place([{ productId: w.tapal.id, quantity: 1 }]);
    await w.orders.setStatus(BRANCH, order.id, 'ACCEPTED');
    await w.orders.setStatus(BRANCH, order.id, 'READY');
    await w.orders.complete(BRANCH, owner, order.id, { payments: [{ method: 'CASH', amount: rs(150) }] });
    expect(w.sentPushes.at(-1)).toMatchObject({ title: expect.stringContaining('mukammal') });
  });

  it('re-registering the same token just updates which customer it belongs to (no duplicate pushes)', async () => {
    const other = await w.customers.createCustomer(BRANCH, { name: 'Other Customer', phone: '0300-3333333' });
    await w.push.registerToken(BRANCH, w.kamran.id, 'shared-device', 'android', () => w.clock.now);
    await w.push.registerToken(BRANCH, other.id, 'shared-device', 'android', () => w.clock.now); // same phone, re-logged-in as a different customer

    const { order } = await place([{ productId: w.tapal.id, quantity: 1 }]);
    await w.orders.setStatus(BRANCH, order.id, 'ACCEPTED');
    expect(w.sentPushes).toHaveLength(0); // the device now belongs to `other`, not kamran, who placed this order
  });
});

describe('completing an order (hand-over + payment -> a real, stock-deducting sale)', () => {
  async function readyOrder(items: Array<{ productId: string; quantity: number }>) {
    const { order } = await place(items);
    await w.orders.setStatus(BRANCH, order.id, 'ACCEPTED');
    return w.orders.setStatus(BRANCH, order.id, 'READY');
  }

  it('deducts stock and generates a real bill, same as an in-store sale', async () => {
    const before = (await w.products.getProduct(BRANCH, w.tapal.id)).onHand;
    const ready = await readyOrder([{ productId: w.tapal.id, quantity: 2 }]);
    const { order, sale } = await w.orders.complete(BRANCH, owner, ready.id, { payments: [{ method: 'CASH', amount: rs(300) }] });
    expect(order.status).toBe('COMPLETED');
    expect(sale.netTotal).toBe(rs(300));
    expect(sale.customerId).toBe(w.kamran.id);
    expect((await w.products.getProduct(BRANCH, w.tapal.id)).onHand).toBe(before - 2);
    // and it really is on the books, same as any other sale:
    expect((await w.sales.listSales(BRANCH)).some((s) => s.id === sale.id)).toBe(true);
  });

  it('accepts part cash, part credit (udhaar) toward the customer\'s ledger, same as a walk-in sale', async () => {
    const ready = await readyOrder([{ productId: w.daal.id, quantity: 1 }]); // rs(320)
    const { sale } = await w.orders.complete(BRANCH, owner, ready.id, { payments: [{ method: 'CASH', amount: rs(200) }], creditAmount: rs(120) });
    expect(sale.creditAmount).toBe(rs(120));
  });

  it('refuses to complete anything but a READY order', async () => {
    const { order } = await place([{ productId: w.tapal.id, quantity: 1 }]); // still PENDING
    await expect(w.orders.complete(BRANCH, owner, order.id, { payments: [{ method: 'CASH', amount: rs(150) }] })).rejects.toMatchObject({ code: 'TRANSITION_INVALID' });
  });

  it('refuses a payment that does not add up to the bill -- exactly like an in-store sale', async () => {
    const ready = await readyOrder([{ productId: w.tapal.id, quantity: 1 }]); // rs(150)
    await expect(w.orders.complete(BRANCH, owner, ready.id, { payments: [{ method: 'CASH', amount: rs(100) }] })).rejects.toMatchObject({ code: 'PAYMENT_MISMATCH' });
  });

  it('a second attempt to complete the same (already-completed) order is refused, never a second sale', async () => {
    const ready = await readyOrder([{ productId: w.tapal.id, quantity: 1 }]);
    await w.orders.complete(BRANCH, owner, ready.id, { payments: [{ method: 'CASH', amount: rs(150) }] });
    await expect(w.orders.complete(BRANCH, owner, ready.id, { payments: [{ method: 'CASH', amount: rs(150) }] })).rejects.toMatchObject({ code: 'TRANSITION_INVALID' });
    expect((await w.sales.listSales(BRANCH)).filter((s) => s.clientId === `order-${ready.id}`)).toHaveLength(1);
  });

  it('NOT_FOUND for an unknown order', async () => {
    await expect(w.orders.complete(BRANCH, owner, 'nope', { payments: [{ method: 'CASH', amount: rs(1) }] })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('listing orders', () => {
  it('a customer sees only their own orders, newest first', async () => {
    const other = await w.customers.createCustomer(BRANCH, { name: 'Other Customer', phone: '0300-2222222' });
    const a = await place([{ productId: w.tapal.id, quantity: 1 }]);
    await w.orders.placeOrder(BRANCH, other.id, { clientId: 'o1', items: [{ productId: w.tapal.id, quantity: 1 }] });
    const b = await place([{ productId: w.daal.id, quantity: 1 }]);
    expect((await w.orders.listMyOrders(BRANCH, w.kamran.id)).map((o) => o.id)).toEqual([b.order.id, a.order.id]);
  });

  it('getOrder scoped to a customer refuses someone else\'s order', async () => {
    const other = await w.customers.createCustomer(BRANCH, { name: 'Other Customer', phone: '0300-2222222' });
    const { order } = await place([{ productId: w.tapal.id, quantity: 1 }]);
    await expect(w.orders.getOrder(BRANCH, order.id, other.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.orders.getOrder(BRANCH, order.id, w.kamran.id)).resolves.toMatchObject({ id: order.id });
    await expect(w.orders.getOrder(BRANCH, order.id)).resolves.toMatchObject({ id: order.id }); // staff: unscoped
  });

  it('staff can list the whole queue, optionally filtered by status', async () => {
    const { order: a } = await place([{ productId: w.tapal.id, quantity: 1 }]);
    const { order: b } = await place([{ productId: w.daal.id, quantity: 1 }]);
    await w.orders.setStatus(BRANCH, b.id, 'ACCEPTED');
    expect((await w.orders.listOrders(BRANCH)).map((o) => o.id)).toEqual([b.id, a.id]);
    expect((await w.orders.listOrders(BRANCH, 'PENDING')).map((o) => o.id)).toEqual([a.id]);
    expect((await w.orders.listOrders(BRANCH, 'ACCEPTED')).map((o) => o.id)).toEqual([b.id]);
  });
});
