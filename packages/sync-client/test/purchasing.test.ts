import { beforeEach, describe, expect, it } from 'vitest';
import { Purchasing, PurchasingError, TransportError, type PurchaseForReturn, type Requester } from '../src';

interface Sent {
  method: string;
  path: string;
  body?: unknown;
}

let sent: Sent[];
let reply: (s: Sent) => unknown;
let purchasing: Purchasing;

const requester: Requester = {
  async request(method, path, body) {
    const s = { method, path, body };
    sent.push(s);
    return reply(s);
  },
};

const supplierView = { id: 's1', name: 'Haji Traders', phone: '03001234567', createdAt: '2026-11-01T00:00:00.000Z', payable: 0 };

beforeEach(() => {
  sent = [];
  reply = () => undefined;
  purchasing = new Purchasing(requester);
});

describe('Purchasing.listSuppliers', () => {
  it('asks the server, with a search when given', async () => {
    reply = () => [supplierView];
    expect(await purchasing.listSuppliers()).toEqual([supplierView]);
    expect(sent).toEqual([{ method: 'GET', path: '/suppliers', body: undefined }]);

    await purchasing.listSuppliers('haji');
    expect(sent[1]).toEqual({ method: 'GET', path: '/suppliers?search=haji', body: undefined });
  });
});

describe('Purchasing.createSupplier', () => {
  it('trims the name and sends only what was given', async () => {
    reply = () => supplierView;
    const made = await purchasing.createSupplier({ name: '  Haji Traders  ', phone: '0300-1234567' });
    expect(made).toEqual(supplierView);
    expect(sent).toEqual([{ method: 'POST', path: '/suppliers', body: { name: 'Haji Traders', phone: '0300-1234567' } }]);
  });

  it('refuses an empty name without asking the server', async () => {
    await expect(purchasing.createSupplier({ name: '   ' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(sent).toEqual([]);
  });

  it('passes on NAME_TAKEN from the server', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'NAME_TAKEN', 409);
    };
    await expect(purchasing.createSupplier({ name: 'Haji Traders' })).rejects.toMatchObject({ code: 'NAME_TAKEN' });
  });
});

describe('Purchasing.supplier and ledger', () => {
  it('gets one supplier and its running-balance ledger', async () => {
    reply = (s) => (s.path === '/suppliers/s1' ? supplierView : [{ id: 'e1', type: 'PURCHASE', amount: 50000, createdAt: '2026-11-01T00:00:00.000Z', balance: 50000 }]);
    expect(await purchasing.supplier('s1')).toEqual(supplierView);
    expect(await purchasing.ledger('s1')).toEqual([{ id: 'e1', type: 'PURCHASE', amount: 50000, createdAt: '2026-11-01T00:00:00.000Z', balance: 50000 }]);
    expect(sent.map((s) => s.path)).toEqual(['/suppliers/s1', '/suppliers/s1/ledger']);
  });

  it('is NOT_FOUND for an unknown supplier', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'NOT_FOUND', 404);
    };
    await expect(purchasing.supplier('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('Purchasing.pay', () => {
  it('sends the payment and hands back the updated supplier', async () => {
    reply = () => ({ ...supplierView, payable: 20000 });
    const updated = await purchasing.pay('s1', { amount: 30000, method: 'CASH', note: 'advance' });
    expect(updated.payable).toBe(20000);
    expect(sent).toEqual([{ method: 'POST', path: '/suppliers/s1/payments', body: { amount: 30000, method: 'CASH', note: 'advance' } }]);
  });

  it('refuses a non-positive amount without asking the server', async () => {
    await expect(purchasing.pay('s1', { amount: 0, method: 'CASH' })).rejects.toMatchObject({ code: 'PAYMENT_INVALID' });
    expect(sent).toEqual([]);
  });

  it('passes on PAYMENT_EXCEEDS_BALANCE from the server', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'PAYMENT_EXCEEDS_BALANCE', 400);
    };
    await expect(purchasing.pay('s1', { amount: 1000, method: 'CASH' })).rejects.toMatchObject({ code: 'PAYMENT_EXCEEDS_BALANCE' });
  });
});

describe('Purchasing.preview', () => {
  it('splits a bill discount across lines the same way the server will', () => {
    const r = purchasing.preview([{ productId: 'p1', quantity: 10, unitCost: 100 }, { productId: 'p2', quantity: 10, unitCost: 300 }], 40);
    expect(r).toMatchObject({ subtotal: 4000, discount: 40, total: 3960, paid: 0, credit: 3960 });
    expect(r.lines[0]!.net + r.lines[1]!.net).toBe(3960);
  });

  it('rejects an empty line list or bad numbers without asking the server', () => {
    expect(() => purchasing.preview([])).toThrow(PurchasingError);
    expect(() => purchasing.preview([{ productId: 'p1', quantity: 0, unitCost: 100 }])).toThrow(PurchasingError);
    expect(() => purchasing.preview([{ productId: 'p1', quantity: 1, unitCost: 100 }], 0, 200)).toThrow(PurchasingError);
  });
});

describe('Purchasing.createPurchase', () => {
  const input = { clientId: 'pur-1', supplierId: 's1', items: [{ productId: 'p1', quantity: 5, unitCost: 100 }] };
  const receipt = { id: 'pu1', purchaseNo: 'PUR-000001', clientId: 'pur-1', supplierId: 's1', createdAt: '2026-11-01T00:00:00.000Z', lines: [], subtotal: 500, discount: 0, total: 500, paid: 0, credit: 500 };

  it('sends the purchase and hands back the server\'s receipt', async () => {
    reply = () => receipt;
    expect(await purchasing.createPurchase(input)).toEqual(receipt);
    expect(sent).toEqual([{ method: 'POST', path: '/purchases', body: { clientId: 'pur-1', supplierId: 's1', items: input.items } }]);
  });

  it('rejects an empty purchase without asking the server', async () => {
    await expect(purchasing.createPurchase({ ...input, items: [] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(sent).toEqual([]);
  });

  it('passes on SUPPLIER_NOT_FOUND and PRODUCT_NOT_FOUND from the server', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'SUPPLIER_NOT_FOUND', 400);
    };
    await expect(purchasing.createPurchase(input)).rejects.toMatchObject({ code: 'SUPPLIER_NOT_FOUND' });
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'PRODUCT_NOT_FOUND', 400);
    };
    await expect(purchasing.createPurchase(input)).rejects.toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
  });

  it('is not allowed for a cashier, and says it needs the internet offline', async () => {
    reply = () => {
      throw new TransportError('AUTH', 'AUTH', 403);
    };
    await expect(purchasing.createPurchase(input)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    reply = () => {
      throw new TransportError('NETWORK', 'NETWORK');
    };
    await expect(purchasing.createPurchase(input)).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
  });
});

describe('Purchasing.listPurchases and purchase', () => {
  it('lists this supplier\'s purchases, and gets one by id', async () => {
    reply = (s) => (s.path.startsWith('/purchases?')) ? [{ id: 'pu1' }] : { id: 'pu1' };
    expect(await purchasing.listPurchases('s1')).toEqual([{ id: 'pu1' }]);
    expect(sent[0]).toEqual({ method: 'GET', path: '/purchases?supplierId=s1', body: undefined });
    expect(await purchasing.purchase('pu1')).toEqual({ id: 'pu1' });
  });
});

// ---------------------------------------------------------------------------------------------
// Sending goods back to the supplier (maal wapsi). A purchase of 10 Tapal @ Rs 1 and 5 Daal @ Rs 2,
// no bill discount, so each line's net equals its gross: Tapal net 1000, Daal net 1000.
const purchase = {
  id: 'pu1',
  purchaseNo: 'PUR-000001',
  clientId: 'pur-1',
  supplierId: 's1',
  createdAt: '2026-11-01T00:00:00.000Z',
  lines: [
    { productId: 'tapal', name: 'Tapal', quantity: 10, unitCost: 100, gross: 1000, discountShare: 0, net: 1000 },
    { productId: 'daal', name: 'Daal', quantity: 5, unitCost: 200, gross: 1000, discountShare: 0, net: 1000 },
  ],
  subtotal: 2000,
  discount: 0,
  total: 2000,
  paid: 0,
  credit: 2000,
};

/** One earlier return: 2 Tapal already sent back, credited Rs 2 (1/5 of that line's Rs 10 net). */
const earlierReturn = {
  id: 'r0',
  returnNo: 'PUR-000001-R1',
  purchaseId: 'pu1',
  clientId: 'c0',
  createdAt: '2026-11-02T00:00:00.000Z',
  lines: [{ lineNo: 1, productId: 'tapal', name: 'Tapal', quantity: 2, credit: 200 }],
  creditTotal: 200,
  refundReceived: 0,
};

describe('Purchasing.openForReturn', () => {
  it('loads the purchase and its earlier returns, says how much of each line can still go back', async () => {
    reply = (s) => (s.path.endsWith('/returns') ? [earlierReturn] : purchase);
    const bill = await purchasing.openForReturn('pu1');
    expect(sent.map((s) => s.path).sort()).toEqual(['/purchases/pu1', '/purchases/pu1/returns']);
    expect(bill.remaining).toEqual([8, 5]);
    expect(bill.purchase.purchaseNo).toBe('PUR-000001');
  });

  it('a purchase nothing has been returned from can return everything', async () => {
    reply = (s) => (s.path.endsWith('/returns') ? [] : purchase);
    const bill = await purchasing.openForReturn('pu1');
    expect(bill.remaining).toEqual([10, 5]);
  });

  it('maps a purchase that is not there to NOT_FOUND', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'NOT_FOUND', 404);
    };
    await expect(purchasing.openForReturn('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('Purchasing.previewReturn', () => {
  let bill: PurchaseForReturn;
  beforeEach(async () => {
    reply = (s) => (s.path.endsWith('/returns') ? [] : purchase);
    bill = await purchasing.openForReturn('pu1');
  });

  it('works out what the supplier credits, mirroring the server\'s math', () => {
    const p = purchasing.previewReturn(bill, [{ lineNo: 1, quantity: 1 }]);
    expect(p.creditTotal).toBe(100);
    expect(p.fullyReturned).toBe(false);
  });

  it('adds up several part-returns to exactly the line\'s net', () => {
    const first = purchasing.previewReturn(bill, [{ lineNo: 1, quantity: 2 }, { lineNo: 2, quantity: 1 }]);
    expect(first.creditTotal).toBe(400);
    const all = purchasing.previewReturn(bill, [{ lineNo: 1, quantity: 10 }, { lineNo: 2, quantity: 5 }]);
    expect(all.creditTotal).toBe(2000);
    expect(all.fullyReturned).toBe(true);
  });

  it('refuses more than is left, or nothing at all', () => {
    expect(() => purchasing.previewReturn(bill, [{ lineNo: 1, quantity: 11 }])).toThrowError(expect.objectContaining({ code: 'RETURN_EXCEEDS_BOUGHT' }));
    expect(() => purchasing.previewReturn(bill, [])).toThrowError(expect.objectContaining({ code: 'NOTHING_TO_RETURN' }));
    expect(() => purchasing.previewReturn(bill, [{ lineNo: 1, quantity: 0 }])).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
    expect(() => purchasing.previewReturn(bill, [{ lineNo: 9, quantity: 1 }])).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
  });

  it('counts what earlier returns already took', async () => {
    reply = (s) => (s.path.endsWith('/returns') ? [earlierReturn] : purchase);
    const later = await purchasing.openForReturn('pu1');
    expect(() => purchasing.previewReturn(later, [{ lineNo: 1, quantity: 9 }])).toThrowError(expect.objectContaining({ code: 'RETURN_EXCEEDS_BOUGHT' }));
    const p = purchasing.previewReturn(later, [{ lineNo: 1, quantity: 8 }]);
    expect(p.creditTotal).toBe(800);
    expect(p.fullyReturned).toBe(false);
  });
});

describe('Purchasing.submitReturn', () => {
  let bill: PurchaseForReturn;
  beforeEach(async () => {
    reply = (s) => (s.path.endsWith('/returns') ? [] : purchase);
    bill = await purchasing.openForReturn('pu1');
    sent = [];
    reply = (s) =>
      s.method === 'GET'
        ? (s.path.endsWith('/returns') ? [] : purchase)
        : { id: 'ret-x', returnNo: 'PUR-000001-R1', purchaseId: 'pu1', clientId: 'c', createdAt: '2026-11-02T00:00:00.000Z', lines: [], creditTotal: 0, refundReceived: 0 };
  });

  it('posts the return with the id given, so a retry never returns twice', async () => {
    reply = () => ({ id: 'ret-1', returnNo: 'PUR-000001-R1', purchaseId: 'pu1', clientId: 'ret-abc', createdAt: '2026-11-02T00:00:00.000Z', lines: [], creditTotal: 100, refundReceived: 50, refundMethod: 'EASYPAISA' });
    const made = await purchasing.submitReturn('pu1', bill, { clientId: 'ret-abc', items: [{ lineNo: 1, quantity: 1 }], refundReceived: 50, refundMethod: 'EASYPAISA', reason: ' phata hua ' });
    expect(sent).toEqual([
      { method: 'POST', path: '/purchases/pu1/returns', body: { clientId: 'ret-abc', items: [{ lineNo: 1, quantity: 1 }], refundReceived: 50, refundMethod: 'EASYPAISA', reason: 'phata hua' } },
    ]);
    expect(made.returnNo).toBe('PUR-000001-R1');
  });

  it('leaves out what was not given', async () => {
    await purchasing.submitReturn('pu1', bill, { clientId: 'ret-abc', items: [{ lineNo: 2, quantity: 1 }] });
    expect(sent[0]?.body).toEqual({ clientId: 'ret-abc', items: [{ lineNo: 2, quantity: 1 }] });
  });

  it('refuses a wrong return before asking the server', async () => {
    await expect(purchasing.submitReturn('pu1', bill, { clientId: 'x', items: [{ lineNo: 1, quantity: 99 }] })).rejects.toMatchObject({ code: 'RETURN_EXCEEDS_BOUGHT' });
    await expect(purchasing.submitReturn('pu1', bill, { clientId: 'x', items: [] })).rejects.toMatchObject({ code: 'NOTHING_TO_RETURN' });
    await expect(purchasing.submitReturn('pu1', bill, { clientId: '', items: [{ lineNo: 1, quantity: 1 }] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(sent).toHaveLength(0);
  });

  it('passes on the server\'s reasons and says it needs the internet offline', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'INSUFFICIENT_STOCK', 400);
    };
    await expect(purchasing.submitReturn('pu1', bill, { clientId: 'x', items: [{ lineNo: 1, quantity: 1 }] })).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    reply = () => {
      throw new TransportError('NETWORK', 'NETWORK');
    };
    await expect(purchasing.submitReturn('pu1', bill, { clientId: 'x', items: [{ lineNo: 1, quantity: 1 }] })).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
  });
});

describe('Purchasing.purchaseReturns', () => {
  it('lists the returns already made on a purchase', async () => {
    const list = [earlierReturn];
    reply = () => list;
    expect(await purchasing.purchaseReturns('pu1')).toEqual(list);
    expect(sent).toEqual([{ method: 'GET', path: '/purchases/pu1/returns', body: undefined }]);
  });
});
