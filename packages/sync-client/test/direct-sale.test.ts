import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOYALTY_CONFIG } from '@retail-pos/core';
import { DirectSale, DirectSaleError, LocalCache, MemoryStore, TransportError, type PushResponse, type Transport, type WireOp } from '../src';

class FakeTransport implements Transport {
  pushes: WireOp[][] = [];
  pushImpl: (ops: WireOp[]) => Promise<PushResponse> = async (ops) => ({ results: ops.map((o) => ({ clientId: o.clientId, type: o.type, status: 'CREATED' as const, saleId: 'srv-1', receiptNo: 'R-1' })), serverTime: '' });
  push(ops: WireOp[]) {
    this.pushes.push(ops);
    return this.pushImpl(ops);
  }
  pull() {
    return Promise.reject(new Error('not used'));
  }
}

let cache: LocalCache;
let tr: FakeTransport;
let sale: DirectSale;
let n = 0;
const clock = { now: new Date('2026-11-11T10:00:00Z') };

async function code(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return e instanceof DirectSaleError ? [e.code, ...e.details].join(':') : String(e);
  }
  return undefined;
}

beforeEach(async () => {
  n = 0;
  const store = new MemoryStore();
  cache = await LocalCache.load(store);
  await cache.applyPull({
    cursor: '1',
    full: true,
    serverTime: '',
    loyalty: DEFAULT_LOYALTY_CONFIG,
    products: [{ id: 'a', name: 'Atta 10kg', unit: 'bag', costPrice: 1800, salePrice: 2000, onHand: 10 }],
    customers: [{ id: 'c1', name: 'Ali', phone: '0300', udhaarBalance: 0, points: 50, creditLimit: 3000 }],
  });
  tr = new FakeTransport();
  sale = new DirectSale(tr, cache, { newId: () => `id-${++n}`, now: () => clock.now });
});

const basicInput = { items: [{ productId: 'a', quantity: 1 }], payments: [{ method: 'CASH' as const, amount: 2000 }], customerId: 'c1', redeemPoints: 10 };

describe('sell', () => {
  it('pushes one SALE op straight to the server, not through a queue', async () => {
    const r = await sale.sell(basicInput);
    expect(tr.pushes).toHaveLength(1);
    expect(tr.pushes[0]).toHaveLength(1);
    expect(tr.pushes[0]?.[0]).toMatchObject({
      type: 'SALE',
      clientId: 'id-1',
      payload: { items: [{ productId: 'a', quantity: 1 }], customerId: 'c1', redeemPoints: 10, payments: [{ method: 'CASH', amount: 2000 }], creditAmount: 0, soldAt: clock.now.toISOString() },
    });
    expect(r).toEqual({ clientId: 'id-1', saleId: 'srv-1', receiptNo: 'R-1', udhaarBalance: undefined });
  });

  it('a lower unit price becomes the same fixed-discount payload LocalShop would send', async () => {
    await sale.sell({ ...basicInput, items: [{ productId: 'a', quantity: 2, unitPrice: 1800 }] });
    expect(tr.pushes[0]?.[0]?.payload.items).toEqual([{ productId: 'a', quantity: 2, discount: { type: 'fixed', value: 400 } }]);
  });

  it('treats DUPLICATE the same as CREATED (a retried request after a dropped answer)', async () => {
    tr.pushImpl = async (ops) => ({ results: ops.map((o) => ({ clientId: o.clientId, type: o.type, status: 'DUPLICATE' as const, saleId: 'srv-1' })), serverTime: '' });
    const r = await sale.sell(basicInput);
    expect(r.saleId).toBe('srv-1');
  });

  it('carries the customer udhaar balance back when the server gives one', async () => {
    tr.pushImpl = async (ops) => ({ results: ops.map((o) => ({ clientId: o.clientId, type: o.type, status: 'CREATED' as const, udhaarBalance: 500 })), serverTime: '' });
    const r = await sale.sell(basicInput);
    expect(r.udhaarBalance).toBe(500);
  });

  it('carries back what the server actually redeemed/earned (the authority, since the phone balance can be stale)', async () => {
    tr.pushImpl = async (ops) => ({ results: ops.map((o) => ({ clientId: o.clientId, type: o.type, status: 'CREATED' as const, loyaltyRedeemed: 10, loyaltyRedeemedAmount: 1000, loyaltyEarned: 5 })), serverTime: '' });
    const r = await sale.sell(basicInput);
    expect(r).toMatchObject({ loyaltyRedeemed: 10, loyaltyRedeemedAmount: 1000, loyaltyEarned: 5 });
  });

  it('rejects an empty cart before ever reaching the network', async () => {
    expect(await code(sale.sell({ ...basicInput, items: [] }))).toBe('EMPTY_CART');
    expect(tr.pushes).toHaveLength(0);
  });

  it('rejects a bad payment amount before the network', async () => {
    expect(await code(sale.sell({ ...basicInput, payments: [{ method: 'CASH', amount: 0 }] }))).toBe('PAYMENT_INVALID');
    expect(await code(sale.sell({ ...basicInput, creditAmount: -1 }))).toBe('PAYMENT_INVALID');
    expect(tr.pushes).toHaveLength(0);
  });

  it('rejects a negative redeemPoints before the network', async () => {
    expect(await code(sale.sell({ ...basicInput, redeemPoints: -5 }))).toBe('VALIDATION_FAILED');
    expect(tr.pushes).toHaveLength(0);
  });

  it('turns a server REJECTED into the matching typed error', async () => {
    tr.pushImpl = async (ops) => ({ results: ops.map((o) => ({ clientId: o.clientId, type: o.type, status: 'REJECTED' as const, error: { code: 'CREDIT_LIMIT_EXCEEDED', details: [] } })), serverTime: '' });
    expect(await code(sale.sell(basicInput))).toBe('CREDIT_LIMIT_EXCEEDED');
  });

  it('turns RETRY into SERVER, so the cashier is told to try again rather than silently queued', async () => {
    tr.pushImpl = async (ops) => ({ results: ops.map((o) => ({ clientId: o.clientId, type: o.type, status: 'RETRY' as const })), serverTime: '' });
    expect(await code(sale.sell(basicInput))).toBe('SERVER');
  });

  it('maps a network failure to NETWORK', async () => {
    tr.pushImpl = async () => {
      throw new TransportError('NETWORK');
    };
    expect(await code(sale.sell(basicInput))).toBe('NETWORK');
  });

  it('maps an auth failure to NOT_ALLOWED', async () => {
    tr.pushImpl = async () => {
      throw new TransportError('AUTH');
    };
    expect(await code(sale.sell(basicInput))).toBe('NOT_ALLOWED');
  });

  it('maps any other transport failure to SERVER', async () => {
    tr.pushImpl = async () => {
      throw new TransportError('BAD_REQUEST');
    };
    expect(await code(sale.sell(basicInput))).toBe('SERVER');
  });
});
