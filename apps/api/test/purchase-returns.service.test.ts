import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { PurchasingService } from '../src/purchasing/service';
import { BRANCH, manager, makeWorld } from './fixtures';
import { failingUow } from './helpers';

let w: Awaited<ReturnType<typeof makeWorld>>;
let supplier: Awaited<ReturnType<typeof w.purchasing.createSupplier>>;
let purchase: Awaited<ReturnType<typeof w.purchasing.createPurchase>>['purchase'];
let n = 0;

beforeEach(async () => {
  w = await makeWorld();
  n = 0;
  supplier = await w.purchasing.createSupplier(BRANCH, { name: 'Lucky Traders' });
  // 24 tapal at Rs 140 (net Rs 3360) and 5 kg daal at Rs 300 (net Rs 1500); Rs 1000 paid, so Rs 3860 owed.
  ({ purchase } = await w.purchasing.createPurchase(manager, {
    clientId: 'buy-1',
    supplierId: supplier.id,
    items: [
      { productId: w.tapal.id, quantity: 24, unitCost: rs(140) },
      { productId: w.daal.id, quantity: 5, unitCost: rs(300) },
    ],
    paid: rs(1000),
  }));
});

const sendBack = (items: Array<{ lineNo: number; quantity: number }>, extra: object = {}) =>
  w.purchasing.createPurchaseReturn(manager, purchase.id, { clientId: `r${++n}`, items, ...extra });
const onHand = async (id: string) => (await w.products.getProduct(BRANCH, id)).onHand;
const payable = async () => (await w.purchasing.getSupplier(BRANCH, supplier.id)).payable;

describe('sending goods back to the supplier', () => {
  it('takes the stock off the shelf, numbers the return and lowers what we owe', async () => {
    expect(await payable()).toBe(rs(3860));
    const { ret, created } = await sendBack([{ lineNo: 1, quantity: 4 }], { reason: 'Expired' });
    expect(created).toBe(true);
    expect(ret).toMatchObject({ returnNo: 'PUR-000001-R1', purchaseId: purchase.id, creditTotal: rs(560), refundReceived: 0, reason: 'Expired', userId: manager.id });
    expect(ret.lines).toEqual([{ lineNo: 1, productId: w.tapal.id, name: 'Tapal Danedar 100gm', quantity: 4, credit: rs(560) }]);
    expect(await onHand(w.tapal.id)).toBe(48 + 24 - 4);
    expect(await payable()).toBe(rs(3860 - 560));
  });

  it('the supplier statement shows the return as a credit', async () => {
    await sendBack([{ lineNo: 1, quantity: 4 }]);
    const ledger = await w.purchasing.ledger(BRANCH, supplier.id);
    expect(ledger.map((e) => [e.type, e.amount, e.balance])).toEqual([
      ['PURCHASE', rs(4860), rs(4860)],
      ['PAYMENT', -rs(1000), rs(3860)],
      ['RETURN', -rs(560), rs(3300)],
    ]);
  });

  it('the credit follows what was really paid per line, including the bill discount', async () => {
    const { purchase: p2 } = await w.purchasing.createPurchase(manager, {
      clientId: 'buy-2',
      supplierId: supplier.id,
      items: [{ productId: w.tapal.id, quantity: 4, unitCost: rs(100) }],
      discount: 1, // Rs 0.01 off a Rs 400 bill: the line nets 39999 paisa
    });
    const { ret } = await w.purchasing.createPurchaseReturn(manager, p2.id, { clientId: 'r-d', items: [{ lineNo: 1, quantity: 1 }] });
    expect(ret.creditTotal).toBe(10000); // 39999 / 4 = 9999.75 -> 10000
  });

  it('several part-returns add up to exactly what the line cost', async () => {
    const { purchase: p3 } = await w.purchasing.createPurchase(manager, {
      clientId: 'buy-3',
      supplierId: supplier.id,
      items: [{ productId: w.tapal.id, quantity: 3, unitCost: 33333 }], // net 99999 paisa
    });
    let total = 0;
    for (const i of [1, 2, 3]) {
      const { ret } = await w.purchasing.createPurchaseReturn(manager, p3.id, { clientId: `p3-${i}`, items: [{ lineNo: 1, quantity: 1 }] });
      total += ret.creditTotal;
      expect(ret.returnNo).toBe(`PUR-000002-R${i}`);
    }
    expect(total).toBe(99999);
  });

  it('cannot send back more than was bought, even over several returns, and a refused one changes nothing', async () => {
    await sendBack([{ lineNo: 2, quantity: 3 }]);
    await expect(sendBack([{ lineNo: 2, quantity: 2.001 }])).rejects.toMatchObject({ code: 'RETURN_EXCEEDS_BOUGHT', details: ['2'] });
    expect(await onHand(w.daal.id)).toBe(20 + 5 - 3);
    await expect(sendBack([{ lineNo: 2, quantity: 2 }])).resolves.toMatchObject({ created: true });
    await expect(sendBack([{ lineNo: 2, quantity: 0.001 }])).rejects.toMatchObject({ code: 'RETURN_EXCEEDS_BOUGHT' });
  });

  it('sending the same return again (a retry) does not take the goods twice', async () => {
    const first = await w.purchasing.createPurchaseReturn(manager, purchase.id, { clientId: 'same', items: [{ lineNo: 1, quantity: 4 }] });
    const again = await w.purchasing.createPurchaseReturn(manager, purchase.id, { clientId: 'same', items: [{ lineNo: 1, quantity: 4 }] });
    expect(again.created).toBe(false);
    expect(again.ret.id).toBe(first.ret.id);
    expect(await onHand(w.tapal.id)).toBe(48 + 24 - 4);
    expect(await payable()).toBe(rs(3860 - 560));
  });

  it('refuses to send back goods that are no longer on the shelf and changes nothing', async () => {
    // 24 bought + 48 opening = 72; sell most of it so only 2 are left.
    await w.sales.createSale(manager, {
      clientId: 'sold-most',
      items: [{ productId: w.tapal.id, quantity: 70 }],
      payments: [{ method: 'CASH', amount: rs(70 * 150) }],
    } as never);
    expect(await onHand(w.tapal.id)).toBe(2);
    await expect(sendBack([{ lineNo: 1, quantity: 4 }])).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK', details: ['Tapal Danedar 100gm'] });
    expect(await onHand(w.tapal.id)).toBe(2);
    expect(await payable()).toBe(rs(3860));
    await expect(sendBack([{ lineNo: 1, quantity: 2 }])).resolves.toMatchObject({ created: true });
  });

  it('whole pieces only for items sold by the piece; loose goods may be fractions', async () => {
    await expect(sendBack([{ lineNo: 1, quantity: 1.5 }])).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['QUANTITY_INVALID'] });
    const { ret } = await sendBack([{ lineNo: 2, quantity: 0.5 }]);
    expect(ret.creditTotal).toBe(rs(150));
  });

  it('the cost price of the item is left alone', async () => {
    const before = (await w.products.getProduct(BRANCH, w.tapal.id)).costPrice;
    await sendBack([{ lineNo: 1, quantity: 4 }]);
    expect((await w.products.getProduct(BRANCH, w.tapal.id)).costPrice).toBe(before);
  });
});

describe('when the supplier gives money back', () => {
  it('records the cash received, so only the rest lowers what we owe', async () => {
    const { ret } = await sendBack([{ lineNo: 1, quantity: 4 }], { refundReceived: rs(200), refundMethod: 'EASYPAISA' });
    expect(ret).toMatchObject({ creditTotal: rs(560), refundReceived: rs(200), refundMethod: 'EASYPAISA' });
    expect(await payable()).toBe(rs(3860 - 560 + 200));
    const ledger = await w.purchasing.ledger(BRANCH, supplier.id);
    expect(ledger.slice(-2).map((e) => [e.type, e.amount, e.method])).toEqual([
      ['RETURN', -rs(560), undefined],
      ['REFUND', rs(200), 'EASYPAISA'],
    ]);
  });

  it('cash received defaults to CASH and cannot be more than the credit', async () => {
    const { ret } = await sendBack([{ lineNo: 1, quantity: 4 }], { refundReceived: rs(560) });
    expect(ret.refundMethod).toBe('CASH');
    await expect(sendBack([{ lineNo: 1, quantity: 1 }], { refundReceived: rs(141) })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['REFUND_TOO_BIG'] });
  });

  it('what we owe may go below zero (the supplier owes us); paying him more is then refused', async () => {
    await w.purchasing.paySupplier(BRANCH, supplier.id, { amount: rs(3860), method: 'CASH' });
    expect(await payable()).toBe(0);
    await sendBack([{ lineNo: 1, quantity: 4 }]);
    expect(await payable()).toBe(-rs(560));
    await expect(w.purchasing.paySupplier(BRANCH, supplier.id, { amount: 1, method: 'CASH' })).rejects.toMatchObject({ code: 'PAYMENT_EXCEEDS_BALANCE' });
  });
});

describe('checking the request', () => {
  const bad = (items: unknown, extra: object = {}) =>
    w.purchasing.createPurchaseReturn(manager, purchase.id, { clientId: 'bad', items: items as never, ...extra } as never);

  it('needs a client id and at least one item', async () => {
    await expect(w.purchasing.createPurchaseReturn(manager, purchase.id, { clientId: '', items: [{ lineNo: 1, quantity: 1 }] })).rejects.toMatchObject({ details: ['CLIENT_ID_REQUIRED'] });
    await expect(bad([])).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['EMPTY_RETURN'] });
  });

  it('refuses nonsense quantities, lines and repeated lines', async () => {
    await expect(bad([{ lineNo: 1, quantity: 0 }])).rejects.toMatchObject({ details: ['QUANTITY_INVALID'] });
    await expect(bad([{ lineNo: 1, quantity: -1 }])).rejects.toMatchObject({ details: ['QUANTITY_INVALID'] });
    await expect(bad([{ lineNo: 0, quantity: 1 }])).rejects.toMatchObject({ details: ['LINE_INVALID'] });
    await expect(bad([{ lineNo: 3, quantity: 1 }])).rejects.toMatchObject({ details: ['LINE_INVALID'] });
    await expect(bad([{ lineNo: 1, quantity: 1 }, { lineNo: 1, quantity: 1 }])).rejects.toMatchObject({ details: ['LINE_REPEATED'] });
  });

  it('refuses a bad refund amount, method and reason', async () => {
    const one = [{ lineNo: 1, quantity: 1 }];
    await expect(bad(one, { refundReceived: -1 })).rejects.toMatchObject({ details: ['REFUND_INVALID'] });
    await expect(bad(one, { refundReceived: 10.5 })).rejects.toMatchObject({ details: ['REFUND_INVALID'] });
    await expect(bad(one, { refundMethod: 'GOLD' })).rejects.toMatchObject({ details: ['REFUND_METHOD_INVALID'] });
    await expect(bad(one, { reason: 'x'.repeat(501) })).rejects.toMatchObject({ details: ['REASON_INVALID'] });
  });

  it('NOT_FOUND for an unknown purchase or one from another branch', async () => {
    const input = { clientId: 'nf', items: [{ lineNo: 1, quantity: 1 }] };
    await expect(w.purchasing.createPurchaseReturn(manager, 'nope', input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.purchasing.createPurchaseReturn({ ...manager, branchId: 'branch-2' }, purchase.id, input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('listing the returns of a purchase', () => {
  it('shows them oldest first, and is empty before any return', async () => {
    expect(await w.purchasing.listPurchaseReturns(BRANCH, purchase.id)).toEqual([]);
    await sendBack([{ lineNo: 1, quantity: 1 }]);
    await sendBack([{ lineNo: 2, quantity: 1 }]);
    expect((await w.purchasing.listPurchaseReturns(BRANCH, purchase.id)).map((r) => r.returnNo)).toEqual(['PUR-000001-R1', 'PUR-000001-R2']);
  });

  it('NOT_FOUND for an unknown purchase', async () => {
    await expect(w.purchasing.listPurchaseReturns(BRANCH, 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('a failure half-way', () => {
  it('undoes stock, ledger and number together, and a retry then works', async () => {
    const broken = new PurchasingService(failingUow(w.store.uow, 'purchasing', 'insertPurchaseReturn'), () => w.clock.now);
    const input = { clientId: 'atomic', items: [{ lineNo: 1, quantity: 4 }], refundReceived: rs(100) };
    await expect(broken.createPurchaseReturn(manager, purchase.id, input)).rejects.toThrow('simulated database failure');
    expect(await onHand(w.tapal.id)).toBe(72);
    expect(await payable()).toBe(rs(3860));
    const ok = await w.purchasing.createPurchaseReturn(manager, purchase.id, input);
    expect(ok.created).toBe(true);
    expect(ok.ret.returnNo).toBe('PUR-000001-R1');
  });
});
