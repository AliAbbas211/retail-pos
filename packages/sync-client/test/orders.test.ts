import { beforeEach, describe, expect, it } from 'vitest';
import { Orders, OrdersError, TransportError, type Requester } from '../src';

interface Sent {
  method: string;
  path: string;
  body?: unknown;
}

let sent: Sent[];
let reply: (s: Sent) => unknown;
let orders: Orders;

const requester: Requester = {
  async request(method, path, body) {
    const s = { method, path, body };
    sent.push(s);
    return reply(s);
  },
};

const order1 = {
  id: 'o1',
  branchId: 'b1',
  orderNo: 'ORD-000001',
  clientId: 'c-1',
  customerId: 'cust-1',
  status: 'PENDING',
  lines: [{ productId: 'p1', name: 'Nestle Milk Pack 1L', unitPrice: 32000, quantity: 1, lineTotal: 32000 }],
  itemCount: 1,
  subtotal: 32000,
  createdAt: '2026-12-17T10:00:00.000Z',
  updatedAt: '2026-12-17T10:00:00.000Z',
};

beforeEach(() => {
  sent = [];
  reply = (s) => {
    if (s.path.startsWith('/staff/orders/') && s.path.endsWith('/status')) return { ...order1, status: (s.body as { status: string }).status };
    if (s.path.startsWith('/staff/orders/')) return order1;
    if (s.path.startsWith('/staff/orders')) return [order1];
    return undefined;
  };
  orders = new Orders(requester);
});

describe('Orders.listQueue', () => {
  it('asks the staff order queue with no filter by default', async () => {
    await orders.listQueue();
    expect(sent).toEqual([{ method: 'GET', path: '/staff/orders', body: undefined }]);
  });

  it('filters by status when asked', async () => {
    await orders.listQueue('PENDING');
    expect(sent).toEqual([{ method: 'GET', path: '/staff/orders?status=PENDING', body: undefined }]);
  });

  it('hands back exactly what the server said', async () => {
    const list = await orders.listQueue();
    expect(list).toEqual([order1]);
  });
});

describe('Orders.get', () => {
  it('asks for one order by id', async () => {
    await orders.get('o1');
    expect(sent).toEqual([{ method: 'GET', path: '/staff/orders/o1', body: undefined }]);
  });
});

describe('Orders.setStatus', () => {
  it('PATCHes the new status', async () => {
    await orders.setStatus('o1', 'ACCEPTED');
    expect(sent).toEqual([{ method: 'PATCH', path: '/staff/orders/o1/status', body: { status: 'ACCEPTED' } }]);
  });

  it('returns the updated order', async () => {
    const updated = await orders.setStatus('o1', 'ACCEPTED');
    expect(updated.status).toBe('ACCEPTED');
  });
});

describe('Orders.complete', () => {
  beforeEach(() => {
    reply = (s) => ({ order: { ...order1, status: 'COMPLETED' }, sale: { id: 's1', receiptNo: '000042', netTotal: 32000, creditAmount: 0 } });
  });

  it('POSTs the payment and gets back the completed order plus the new sale', async () => {
    const result = await orders.complete('o1', { payments: [{ method: 'CASH', amount: 32000 }] });
    expect(sent).toEqual([{ method: 'POST', path: '/staff/orders/o1/complete', body: { payments: [{ method: 'CASH', amount: 32000 }] } }]);
    expect(result.order.status).toBe('COMPLETED');
    expect(result.sale).toEqual({ id: 's1', receiptNo: '000042', netTotal: 32000, creditAmount: 0 });
  });

  it('passes a part-credit (udhaar) completion through untouched', async () => {
    await orders.complete('o1', { payments: [{ method: 'CASH', amount: 20000 }], creditAmount: 12000 });
    expect(sent[0]?.body).toEqual({ payments: [{ method: 'CASH', amount: 20000 }], creditAmount: 12000 });
  });
});

describe('Orders error translation', () => {
  it('turns a network failure into NEEDS_INTERNET', async () => {
    reply = () => {
      throw new TransportError('NETWORK', 'NETWORK');
    };
    await expect(orders.listQueue()).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
  });

  it('turns a 403 into NOT_ALLOWED (a cashier has no orders.manage)', async () => {
    reply = () => {
      throw new TransportError('AUTH', 'AUTH', 403);
    };
    await expect(orders.listQueue()).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });

  it('turns an invalid transition (e.g. REJECTED -> READY) into TRANSITION_INVALID', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'TRANSITION_INVALID', 400);
    };
    const err = await orders.setStatus('o1', 'READY').catch((e) => e);
    expect(err).toBeInstanceOf(OrdersError);
    expect(err).toMatchObject({ code: 'TRANSITION_INVALID' });
  });

  it('turns a short payment at completion into PAYMENT_MISMATCH, same as an in-store sale', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'PAYMENT_MISMATCH', 400);
    };
    await expect(orders.complete('o1', { payments: [{ method: 'CASH', amount: 1 }] })).rejects.toMatchObject({ code: 'PAYMENT_MISMATCH' });
  });

  it('turns a server failure into UNKNOWN', async () => {
    reply = () => {
      throw new TransportError('SERVER', 'SERVER', 500);
    };
    await expect(orders.listQueue()).rejects.toMatchObject({ code: 'UNKNOWN' });
  });
});
