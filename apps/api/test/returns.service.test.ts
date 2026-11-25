import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOYALTY_CONFIG, rs } from '@retail-pos/core';
import { ReturnError } from '../src/sales/returns';
import { BRANCH, cash, manager, makeWorld, owner } from './fixtures';
import { failingUow } from './helpers';
import { ReturnsService } from '../src/sales/returns';

let w: Awaited<ReturnType<typeof makeWorld>>;
beforeEach(async () => {
  w = await makeWorld();
});

const onHand = async (id: string) => (await w.products.getProduct(BRANCH, id)).onHand;
const customer = () => w.customers.getCustomer(BRANCH, w.kamran.id);

async function sellTapal(qty: number, clientId = 's1') {
  const { sale } = await w.sales.createSale(owner, { clientId, items: [{ productId: w.tapal.id, quantity: qty }], payments: cash(rs(150) * qty) });
  return sale;
}

describe('returning goods from a cash bill', () => {
  it('puts the goods back in stock and refunds cash', async () => {
    const sale = await sellTapal(4);
    expect(await onHand(w.tapal.id)).toBe(44);
    const { ret, created } = await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] });
    expect(created).toBe(true);
    expect(ret).toMatchObject({ returnNo: '000001-R1', saleId: sale.id, refundTotal: rs(150), cashRefund: rs(150), creditReversed: 0, refundMethod: 'CASH', costReturned: rs(138) });
    expect(ret.lines[0]).toMatchObject({ lineNo: 1, productId: w.tapal.id, quantity: 1, restocked: true });
    expect(await onHand(w.tapal.id)).toBe(45);
  });

  it('numbers the returns of one bill R1, R2, ...', async () => {
    const sale = await sellTapal(4);
    const a = await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] });
    const b = await w.returns.createReturn(manager, sale.id, { clientId: 'r2', items: [{ lineNo: 1, quantity: 2 }] });
    expect([a.ret.returnNo, b.ret.returnNo]).toEqual(['000001-R1', '000001-R2']);
  });

  it('refuses to return more than was sold, counting earlier returns', async () => {
    const sale = await sellTapal(4);
    await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 3 }] });
    await expect(w.returns.createReturn(manager, sale.id, { clientId: 'r2', items: [{ lineNo: 1, quantity: 2 }] })).rejects.toMatchObject({ code: 'RETURN_EXCEEDS_SOLD', details: ['1'] });
    expect(await onHand(w.tapal.id)).toBe(47);
  });

  it('damaged goods are not restocked: stock stays as after the sale, but the history shows both', async () => {
    const sale = await sellTapal(4);
    const { ret } = await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 2, restock: false }] });
    expect(ret.lines[0]!.restocked).toBe(false);
    expect(await onHand(w.tapal.id)).toBe(44);
    const history = await w.products.stockHistory(BRANCH, w.tapal.id);
    expect(history.map((m) => m.kind)).toEqual(expect.arrayContaining(['RETURN', 'DAMAGE']));
  });

  it('a repeated request (same clientId) does nothing the second time', async () => {
    const sale = await sellTapal(4);
    const a = await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] });
    const b = await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] });
    expect(b.created).toBe(false);
    expect(b.ret.id).toBe(a.ret.id);
    expect(await onHand(w.tapal.id)).toBe(45);
  });

  it('can be paid back by another method and keeps the reason', async () => {
    const sale = await sellTapal(2);
    const { ret } = await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }], refundMethod: 'EASYPAISA', reason: 'pack phata hua' });
    expect(ret).toMatchObject({ refundMethod: 'EASYPAISA', reason: 'pack phata hua' });
  });

  it('lists the returns of a bill', async () => {
    const sale = await sellTapal(4);
    await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] });
    await w.returns.createReturn(manager, sale.id, { clientId: 'r2', items: [{ lineNo: 1, quantity: 1 }] });
    expect((await w.returns.listReturns(BRANCH, sale.id)).map((r) => r.returnNo)).toEqual(['000001-R1', '000001-R2']);
  });

  it('unknown bill, or a bill of another branch: NOT_FOUND', async () => {
    const sale = await sellTapal(1);
    await expect(w.returns.createReturn(manager, 'nope', { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.returns.createReturn({ ...manager, branchId: 'branch-2' }, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('bad requests are VALIDATION_FAILED with reasons', async () => {
    const sale = await sellTapal(2);
    const bad = (input: object) => w.returns.createReturn(manager, sale.id, input as never);
    await expect(bad({ items: [{ lineNo: 1, quantity: 1 }] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['CLIENT_ID_REQUIRED'] });
    await expect(bad({ clientId: 'x', items: [] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['EMPTY_RETURN'] });
    await expect(bad({ clientId: 'x', items: [{ lineNo: 9, quantity: 1 }] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['LINE_INVALID'] });
    await expect(bad({ clientId: 'x', items: [{ lineNo: 1, quantity: 0 }] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['QUANTITY_INVALID'] });
    await expect(bad({ clientId: 'x', items: [{ lineNo: 1, quantity: 1 }, { lineNo: 1, quantity: 1 }] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['LINE_REPEATED'] });
    await expect(bad({ clientId: 'x', items: [{ lineNo: 1, quantity: 1 }], refundMethod: 'GOLD' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['REFUND_METHOD_INVALID'] });
    await expect(bad({ clientId: 'x', items: [{ lineNo: 1, quantity: 1.5 }] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['QUANTITY_INVALID'] });
  });

  it('a failure half-way leaves nothing behind', async () => {
    const sale = await sellTapal(4);
    const broken = new ReturnsService(failingUow(w.store.uow, 'customers', 'insertLedger'), () => w.clock.now);
    const c = await w.sales.createSale(owner, { clientId: 'c1', customerId: w.kamran.id, items: [{ productId: w.tapal.id, quantity: 2 }], payments: [], creditAmount: rs(300) });
    await expect(broken.createReturn(manager, c.sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 2 }] })).rejects.toThrow('simulated');
    expect(await onHand(w.tapal.id)).toBe(42);
    expect(await w.returns.listReturns(BRANCH, c.sale.id)).toEqual([]);
    expect(sale.id).toBeTruthy();
  });
});

describe('returning goods bought on udhaar', () => {
  it('cancels udhaar first, the rest is paid back in cash', async () => {
    const { sale } = await w.sales.createSale(owner, {
      clientId: 'u1', customerId: w.kamran.id, items: [{ productId: w.tapal.id, quantity: 4 }], payments: cash(rs(200)), creditAmount: rs(400),
    });
    expect((await customer()).udhaarBalance).toBe(rs(400));

    const a = await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 2 }] });
    expect(a.ret).toMatchObject({ refundTotal: rs(300), creditReversed: rs(300), cashRefund: 0 });
    expect((await customer()).udhaarBalance).toBe(rs(100));

    const b = await w.returns.createReturn(manager, sale.id, { clientId: 'r2', items: [{ lineNo: 1, quantity: 2 }] });
    expect(b.ret).toMatchObject({ refundTotal: rs(300), creditReversed: rs(100), cashRefund: rs(200) });
    expect((await customer()).udhaarBalance).toBe(0);
  });

  it('shows the return in the customer ledger', async () => {
    const { sale } = await w.sales.createSale(owner, { clientId: 'u1', customerId: w.kamran.id, items: [{ productId: w.tapal.id, quantity: 2 }], payments: [], creditAmount: rs(300) });
    await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] });
    const ledger = await w.customers.ledger(BRANCH, w.kamran.id);
    expect(ledger.map((e) => [e.type, e.amount])).toEqual([['SALE', rs(300)], ['RETURN', -rs(150)]]);
  });
});

describe('returns and loyalty points - PER_BILL', () => {

  const bill = (clientId: string, extra: object = {}) =>
    w.sales.createSale(owner, { clientId, customerId: w.kamran.id, items: [{ productId: w.daal.id, quantity: 31.25 }], payments: cash(rs(10_000)), ...extra } as never);

  it('takes back earned points in proportion to the money refunded', async () => {
    const { sale } = await bill('b1');
    expect((await customer()).points).toBe(100);
    const { ret } = await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 6.25 }] }); // a fifth
    expect(ret.refundTotal).toBe(rs(2_000));
    expect(ret.loyaltyAdjustment).toBe(-20);
    expect((await customer()).points).toBe(80);
  });

  it('gives back points that were spent, and refunds only what was paid', async () => {
    await bill('b1'); // earns 100 points
    const { sale } = await w.sales.createSale(owner, { clientId: 'b2', customerId: w.kamran.id, items: [{ productId: w.daal.id, quantity: 31.25 }], redeemPoints: 100, payments: cash(rs(9_900)) });
    expect((await customer()).points).toBe(0);
    const { ret } = await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 15.625 }] }); // half
    expect(ret).toMatchObject({ pointsRestored: 50, refundTotal: rs(4_950), cashRefund: rs(4_950) });
    expect((await customer()).points).toBe(50);
  });

  it('a walk-in bill has no customer: only stock and cash move', async () => {
    const { sale } = await w.sales.createSale(owner, { clientId: 'w1', items: [{ productId: w.daal.id, quantity: 2 }], payments: cash(rs(640)) });
    const { ret } = await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 1 }] });
    expect(ret).toMatchObject({ refundTotal: rs(320), loyaltyAdjustment: 0, pointsRestored: 0 });
  });

});

describe('returns and loyalty points - MONTHLY', () => {
  beforeEach(async () => {
    await w.settings.setLoyalty(BRANCH, { ...DEFAULT_LOYALTY_CONFIG, mode: 'MONTHLY' });
  });
  const six = (clientId: string) => w.sales.createSale(owner, { clientId, customerId: w.kamran.id, items: [{ productId: w.daal.id, quantity: 18.75 }], payments: cash(rs(6_000)) });
  const eleven = (clientId: string) => w.sales.createSale(owner, { clientId, customerId: w.kamran.id, items: [{ productId: w.daal.id, quantity: 34.375 }], payments: cash(rs(11_000)) });

  it('a return that drops the month under the limit takes the whole month’s points back', async () => {
    await six('m1');
    const { sale } = await six('m2');
    expect((await customer()).points).toBe(120);
    const { ret } = await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 18.75 }] });
    expect(ret.loyaltyAdjustment).toBe(-120);
    expect((await customer()).points).toBe(0);
  });

  it('a small return that keeps the month above the limit only trims the points', async () => {
    const { sale } = await eleven('m1');
    expect((await customer()).points).toBe(110);
    const { ret } = await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 3.125 }] }); // Rs 1,000
    expect(ret.loyaltyAdjustment).toBe(-10);
    expect((await customer()).points).toBe(100);
  });

  it('after a return, buying again earns again (refunded spend does not count)', async () => {
    const { sale } = await eleven('m1');
    await w.returns.createReturn(manager, sale.id, { clientId: 'r1', items: [{ lineNo: 1, quantity: 34.375 }] });
    expect((await customer()).points).toBe(0);
    const again = await eleven('m2');
    expect(again.sale.loyaltyEarned).toBe(110);
    expect((await customer()).points).toBe(110);
  });
});
