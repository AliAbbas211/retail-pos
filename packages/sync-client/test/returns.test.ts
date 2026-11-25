import { beforeEach, describe, expect, it } from 'vitest';
import { Returns, ReturnsError, TransportError, type BillForReturn, type Requester } from '../src';

interface Sent {
  method: string;
  path: string;
  body: unknown;
}

let sent: Sent[];
let reply: (s: Sent) => unknown;
let returns: Returns;

const requester: Requester = {
  async request(method, path, body) {
    const s = { method, path, body };
    sent.push(s);
    return reply(s);
  },
};

/** A bill of 4 Tapal at Rs 150 and 2 kg Daal at Rs 320, Rs 100 bill discount, Rs 300 of it on udhaar. */
const sale = {
  id: 'sale-1',
  receiptNo: '000012',
  soldAt: '2026-11-13T10:00:00.000Z',
  customerId: 'cus-1',
  lines: [
    { productId: 'tapal', name: 'Tapal', quantity: 4, unitPrice: 15000, gross: 60000, discountAmount: 0, net: 60000, cost: 55200 },
    { productId: 'daal', name: 'Daal', quantity: 2, unitPrice: 32000, gross: 64000, discountAmount: 0, net: 64000, cost: 58000 },
  ],
  subtotal: 124000,
  netTotal: 114000,
  loyaltyRedeemed: 0,
  loyaltyRedeemedAmount: 0,
  loyaltyEarned: 0,
  creditAmount: 30000,
  payments: [{ method: 'CASH', amount: 84000 }],
};

beforeEach(() => {
  sent = [];
  reply = (s) => {
    if (s.method === 'GET' && s.path.startsWith('/sales/sale-1/returns')) return [];
    if (s.method === 'GET' && s.path === '/sales/sale-1') return sale;
    if (s.method === 'GET' && s.path.startsWith('/sales')) return [sale];
    return { id: 'ret-1', returnNo: '000012-R1', saleId: 'sale-1', refundTotal: 15000, creditReversed: 0, cashRefund: 15000, lines: [] };
  };
  returns = new Returns(requester);
});

describe('Returns.recentBills', () => {
  it('asks the server for the newest bills, 30 by default', async () => {
    const bills = await returns.recentBills();
    expect(sent).toEqual([{ method: 'GET', path: '/sales?limit=30', body: undefined }]);
    expect(bills).toHaveLength(1);
    expect(bills[0]?.receiptNo).toBe('000012');
  });

  it('passes the receipt number being searched for, safely encoded, and a limit', async () => {
    await returns.recentBills({ search: ' 12&x=1 ', limit: 10 });
    expect(sent[0]?.path).toBe('/sales?limit=10&search=12%26x%3D1');
  });

  it('leaves out an empty search', async () => {
    await returns.recentBills({ search: '   ' });
    expect(sent[0]?.path).toBe('/sales?limit=30');
  });

  it('says it needs the internet when offline', async () => {
    reply = () => {
      throw new TransportError('NETWORK', 'NETWORK');
    };
    await expect(returns.recentBills()).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
  });

  it('says not allowed on 403', async () => {
    reply = () => {
      throw new TransportError('AUTH', 'AUTH', 403);
    };
    await expect(returns.recentBills()).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });
});

describe('Returns.open', () => {
  it('loads the bill and its earlier returns, and says how much of each line can still go back', async () => {
    reply = (s) => (s.path.endsWith('/returns') ? [{ id: 'r0', refundTotal: 15000, creditReversed: 0, pointsRestored: 0, loyaltyAdjustment: 0, lines: [{ lineNo: 1, quantity: 1, refundBase: 13400, cost: 13800 }] }] : sale);
    const bill = await returns.open('sale-1');
    expect(sent.map((s) => s.path).sort()).toEqual(['/sales/sale-1', '/sales/sale-1/returns']);
    expect(bill.remaining).toEqual([3, 2]);
    expect(bill.sale.receiptNo).toBe('000012');
  });

  it('a bill nothing has been returned from can return everything', async () => {
    const bill = await returns.open('sale-1');
    expect(bill.remaining).toEqual([4, 2]);
  });

  it('maps a bill that is not there to NOT_FOUND', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'NOT_FOUND', 404);
    };
    await expect(returns.open('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('Returns.preview', () => {
  let bill: BillForReturn;
  beforeEach(async () => {
    bill = await returns.open('sale-1');
  });

  it('works out what goes back to the customer, taking the bill discount share out', () => {
    const p = returns.preview(bill, [{ lineNo: 1, quantity: 1 }]);
    // line 1 carried 60000 of 124000 -> bill 114000 -> 55161 for the 4, so 13790 for one
    expect(p.refundTotal).toBe(13790);
    expect(p.creditReversed).toBe(13790);
    expect(p.cashRefund).toBe(0);
  });

  it('udhaar is cancelled first and only the rest is paid back', () => {
    const p = returns.preview(bill, [{ lineNo: 2, quantity: 2 }]);
    expect(p.refundTotal).toBe(58839);
    expect(p.creditReversed).toBe(30000);
    expect(p.cashRefund).toBe(28839);
  });

  it('adds up several part-returns to exactly the bill', () => {
    const first = returns.preview(bill, [{ lineNo: 1, quantity: 2 }, { lineNo: 2, quantity: 1 }]);
    const all = returns.preview(bill, [{ lineNo: 1, quantity: 4 }, { lineNo: 2, quantity: 2 }]);
    expect(all.refundTotal).toBe(114000);
    expect(first.refundTotal).toBeLessThan(all.refundTotal);
  });

  it('refuses more than is left, or nothing at all', () => {
    expect(() => returns.preview(bill, [{ lineNo: 1, quantity: 5 }])).toThrowError(expect.objectContaining({ code: 'RETURN_EXCEEDS_SOLD' }));
    expect(() => returns.preview(bill, [])).toThrowError(expect.objectContaining({ code: 'NOTHING_TO_RETURN' }));
    expect(() => returns.preview(bill, [{ lineNo: 1, quantity: 0 }])).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
    expect(() => returns.preview(bill, [{ lineNo: 9, quantity: 1 }])).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
  });

  it('counts what earlier returns already took', async () => {
    reply = (s) => (s.path.endsWith('/returns') ? [{ id: 'r0', refundTotal: 13790, creditReversed: 13790, pointsRestored: 0, loyaltyAdjustment: 0, lines: [{ lineNo: 1, quantity: 1, refundBase: 13790, cost: 13800 }] }] : sale);
    const later = await returns.open('sale-1');
    expect(() => returns.preview(later, [{ lineNo: 1, quantity: 4 }])).toThrowError(expect.objectContaining({ code: 'RETURN_EXCEEDS_SOLD' }));
    const p = returns.preview(later, [{ lineNo: 1, quantity: 3 }]);
    // the 4 Tapal carried 55161 in all; 13790 went already, so 41371 is left. Udhaar left to cancel: 30000 - 13790 = 16210.
    expect([p.refundTotal, p.creditReversed, p.cashRefund]).toEqual([41371, 16210, 25161]);
  });

  it('works for a cashier-style bill that hides the cost price', async () => {
    reply = (s) => (s.path.endsWith('/returns') ? [] : { ...sale, lines: sale.lines.map(({ cost: _c, ...l }) => l) });
    const hidden = await returns.open('sale-1');
    expect(returns.preview(hidden, [{ lineNo: 1, quantity: 1 }]).refundTotal).toBe(13790);
  });
});

describe('Returns.submit', () => {
  let bill: BillForReturn;
  beforeEach(async () => {
    bill = await returns.open('sale-1');
    sent = [];
  });

  it('posts the return to the bill with the id given, so a retry never returns twice', async () => {
    const made = await returns.submit(bill, { clientId: 'ret-abc', items: [{ lineNo: 1, quantity: 1, restock: false }], refundMethod: 'EASYPAISA', reason: ' phata hua ' });
    expect(sent).toEqual([
      { method: 'POST', path: '/sales/sale-1/returns', body: { clientId: 'ret-abc', items: [{ lineNo: 1, quantity: 1, restock: false }], refundMethod: 'EASYPAISA', reason: 'phata hua' } },
    ]);
    expect(made.returnNo).toBe('000012-R1');
  });

  it('leaves out what was not given', async () => {
    await returns.submit(bill, { clientId: 'ret-abc', items: [{ lineNo: 2, quantity: 1 }] });
    expect(sent[0]?.body).toEqual({ clientId: 'ret-abc', items: [{ lineNo: 2, quantity: 1 }] });
  });

  it('refuses a wrong return before asking the server', async () => {
    await expect(returns.submit(bill, { clientId: 'x', items: [{ lineNo: 1, quantity: 9 }] })).rejects.toMatchObject({ code: 'RETURN_EXCEEDS_SOLD' });
    await expect(returns.submit(bill, { clientId: 'x', items: [] })).rejects.toMatchObject({ code: 'NOTHING_TO_RETURN' });
    await expect(returns.submit(bill, { clientId: '', items: [{ lineNo: 1, quantity: 1 }] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(sent).toHaveLength(0);
  });

  it('passes on the server’s reasons and says it needs the internet offline', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'RETURN_EXCEEDS_SOLD', 409);
    };
    const err = await returns.submit(bill, { clientId: 'x', items: [{ lineNo: 1, quantity: 1 }] }).catch((e) => e);
    expect(err).toBeInstanceOf(ReturnsError);
    expect(err.code).toBe('RETURN_EXCEEDS_SOLD');
    reply = () => {
      throw new TransportError('NETWORK', 'NETWORK');
    };
    await expect(returns.submit(bill, { clientId: 'x', items: [{ lineNo: 1, quantity: 1 }] })).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
    reply = () => ({ nothing: true });
    await expect(returns.submit(bill, { clientId: 'x', items: [{ lineNo: 1, quantity: 1 }] })).rejects.toMatchObject({ code: 'UNKNOWN' });
  });
});
