import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { PurchasingService } from '../src/purchasing/service';
import { BRANCH, manager, makeWorld } from './fixtures';
import { failingUow } from './helpers';

let w: Awaited<ReturnType<typeof makeWorld>>;
let supplier: Awaited<ReturnType<typeof w.purchasing.createSupplier>>;
let n = 0;
beforeEach(async () => {
  w = await makeWorld();
  n = 0;
  supplier = await w.purchasing.createSupplier(BRANCH, { name: 'Lucky Traders', phone: '0321-1234567' });
});

const buy = (items: Array<{ productId: string; quantity: number; unitCost: number; newSalePrice?: number }>, extra: object = {}) =>
  w.purchasing.createPurchase(manager, { clientId: `p${++n}`, supplierId: supplier.id, items, ...extra });
const product = (id: string) => w.products.getProduct(BRANCH, id);
const payable = async () => (await w.purchasing.getSupplier(BRANCH, supplier.id)).payable;

describe('suppliers', () => {
  it('adds a supplier who we owe nothing yet', async () => {
    expect(supplier).toMatchObject({ name: 'Lucky Traders', phone: '0321-1234567', payable: 0 });
  });

  it('phone and address are optional; the name is trimmed', async () => {
    const s = await w.purchasing.createSupplier(BRANCH, { name: '  Al-Madina Mills  ' });
    expect(s.name).toBe('Al-Madina Mills');
    expect(s.phone).toBeUndefined();
  });

  it('refuses a missing name and a name already used (any capitals)', async () => {
    await expect(w.purchasing.createSupplier(BRANCH, { name: '   ' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['NAME_REQUIRED'] });
    await expect(w.purchasing.createSupplier(BRANCH, { name: 'lucky TRADERS' })).rejects.toMatchObject({ code: 'NAME_TAKEN' });
  });

  it('the same name may exist in another branch', async () => {
    await expect(w.purchasing.createSupplier('branch-2', { name: 'Lucky Traders' })).resolves.toMatchObject({ branchId: 'branch-2' });
  });

  it('lists suppliers by name and can search by name or phone', async () => {
    await w.purchasing.createSupplier(BRANCH, { name: 'Ali Brothers', phone: '0300-5550000' });
    expect((await w.purchasing.listSuppliers(BRANCH, {})).map((s) => s.name)).toEqual(['Ali Brothers', 'Lucky Traders']);
    expect((await w.purchasing.listSuppliers(BRANCH, { search: 'lucky' })).map((s) => s.name)).toEqual(['Lucky Traders']);
    expect((await w.purchasing.listSuppliers(BRANCH, { search: '5550' })).map((s) => s.name)).toEqual(['Ali Brothers']);
  });

  it('NOT_FOUND for an unknown supplier or one from another branch', async () => {
    await expect(w.purchasing.getSupplier(BRANCH, 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.purchasing.getSupplier('branch-2', supplier.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('buying stock from a supplier', () => {
  it('puts the stock on the shelf, numbers the purchase and remembers what is still owed', async () => {
    const { purchase, created } = await buy([{ productId: w.tapal.id, quantity: 24, unitCost: rs(140) }], { paid: rs(1000) });
    expect(created).toBe(true);
    expect(purchase).toMatchObject({ purchaseNo: 'PUR-000001', supplierId: supplier.id, subtotal: rs(3360), discount: 0, total: rs(3360), paid: rs(1000), credit: rs(2360), paymentMethod: 'CASH', userId: manager.id });
    expect(purchase.lines[0]).toMatchObject({ productId: w.tapal.id, name: 'Tapal Danedar 100gm', quantity: 24, unitCost: rs(140), gross: rs(3360), discountShare: 0, net: rs(3360) });
    expect((await product(w.tapal.id)).onHand).toBe(72);
    expect(await payable()).toBe(rs(2360));
  });

  it('the supplier statement shows the purchase and the payment with a running balance', async () => {
    await buy([{ productId: w.tapal.id, quantity: 10, unitCost: rs(140) }], { paid: rs(400), paymentMethod: 'BANK_TRANSFER' });
    const ledger = await w.purchasing.ledger(BRANCH, supplier.id);
    expect(ledger.map((e) => [e.type, e.amount, e.balance, e.method])).toEqual([
      ['PURCHASE', rs(1400), rs(1400), undefined],
      ['PAYMENT', -rs(400), rs(1000), 'BANK_TRANSFER'],
    ]);
  });

  it('a bill with nothing paid is all udhaar; a bill paid in full leaves nothing owed', async () => {
    await buy([{ productId: w.tapal.id, quantity: 10, unitCost: rs(140) }]);
    expect(await payable()).toBe(rs(1400));
    await buy([{ productId: w.tapal.id, quantity: 10, unitCost: rs(140) }], { paid: rs(1400) });
    expect(await payable()).toBe(rs(1400));
    expect((await w.purchasing.ledger(BRANCH, supplier.id)).filter((e) => e.type === 'PAYMENT')).toHaveLength(1);
  });

  it('the new cost price is what one unit really cost after the bill discount, and the change is recorded', async () => {
    // 100 packs at Rs 140 = Rs 14,000, Rs 1,000 off => Rs 13,000 => Rs 130 each
    await buy([{ productId: w.tapal.id, quantity: 100, unitCost: rs(140) }], { discount: rs(1000) });
    const p = await product(w.tapal.id);
    expect(p.costPrice).toBe(rs(130));
    expect(p.salePrice).toBe(rs(150));
    const history = await w.products.priceHistory(BRANCH, w.tapal.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ oldCostPrice: rs(138), newCostPrice: rs(130), oldSalePrice: rs(150), newSalePrice: rs(150), changedBy: manager.id });
  });

  it('can set the new selling price in the same step', async () => {
    await buy([{ productId: w.tapal.id, quantity: 10, unitCost: rs(145), newSalePrice: rs(160) }]);
    const p = await product(w.tapal.id);
    expect([p.costPrice, p.salePrice]).toEqual([rs(145), rs(160)]);
    expect(await w.products.priceHistory(BRANCH, w.tapal.id)).toHaveLength(1);
  });

  it('writes no price change when nothing changed', async () => {
    await buy([{ productId: w.tapal.id, quantity: 10, unitCost: rs(138) }]);
    expect(await w.products.priceHistory(BRANCH, w.tapal.id)).toHaveLength(0);
  });

  it('buys several items at once, loose items by the kg', async () => {
    const { purchase } = await buy([
      { productId: w.tapal.id, quantity: 12, unitCost: rs(140) },
      { productId: w.daal.id, quantity: 25.5, unitCost: rs(292) },
    ]);
    expect(purchase.total).toBe(rs(1680) + rs(7446));
    expect((await product(w.daal.id)).onHand).toBe(45.5);
  });

  it('keeps the supplier invoice number and a note', async () => {
    const { purchase } = await buy([{ productId: w.tapal.id, quantity: 1, unitCost: rs(140) }], { supplierInvoiceNo: 'LT-4471', note: 'gaari subah aayi' });
    expect(purchase).toMatchObject({ supplierInvoiceNo: 'LT-4471', note: 'gaari subah aayi' });
  });

  it('numbers purchases PUR-000001, PUR-000002 ... and a failed one does not use up a number', async () => {
    const a = await buy([{ productId: w.tapal.id, quantity: 1, unitCost: rs(140) }]);
    await expect(buy([{ productId: 'nope', quantity: 1, unitCost: 100 }])).rejects.toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
    const b = await buy([{ productId: w.tapal.id, quantity: 1, unitCost: rs(140) }]);
    expect([a.purchase.purchaseNo, b.purchase.purchaseNo]).toEqual(['PUR-000001', 'PUR-000002']);
  });

  it('a repeated request (same clientId) does nothing the second time', async () => {
    const input = { clientId: 'same', supplierId: supplier.id, items: [{ productId: w.tapal.id, quantity: 10, unitCost: rs(140) }], paid: rs(100) };
    const a = await w.purchasing.createPurchase(manager, input);
    const b = await w.purchasing.createPurchase(manager, input);
    expect(b.created).toBe(false);
    expect(b.purchase.id).toBe(a.purchase.id);
    expect((await product(w.tapal.id)).onHand).toBe(58);
    expect(await payable()).toBe(rs(1300));
    expect(await w.purchasing.listPurchases(BRANCH, {})).toHaveLength(1);
  });

  it('lists purchases newest first, all or for one supplier, and shows one purchase', async () => {
    const other = await w.purchasing.createSupplier(BRANCH, { name: 'Ali Brothers' });
    const a = await buy([{ productId: w.tapal.id, quantity: 1, unitCost: rs(140) }]);
    const b = await w.purchasing.createPurchase(manager, { clientId: 'x', supplierId: other.id, items: [{ productId: w.tapal.id, quantity: 1, unitCost: rs(140) }] });
    expect((await w.purchasing.listPurchases(BRANCH, {})).map((p) => p.purchaseNo)).toEqual(['PUR-000002', 'PUR-000001']);
    expect((await w.purchasing.listPurchases(BRANCH, { supplierId: other.id })).map((p) => p.id)).toEqual([b.purchase.id]);
    expect((await w.purchasing.getPurchase(BRANCH, a.purchase.id)).id).toBe(a.purchase.id);
    await expect(w.purchasing.getPurchase('branch-2', a.purchase.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('refusing a bad purchase (nothing is changed)', () => {
  const line = (over: object = {}) => ({ productId: w.tapal.id, quantity: 10, unitCost: rs(140), ...over });
  const untouched = async () => {
    expect((await product(w.tapal.id)).onHand).toBe(48);
    expect((await product(w.tapal.id)).costPrice).toBe(rs(138));
    expect(await payable()).toBe(0);
    expect(await w.purchasing.listPurchases(BRANCH, {})).toHaveLength(0);
  };

  it.each<[string, () => Promise<unknown>, string, string[]?]>([
    ['no clientId', () => w.purchasing.createPurchase(manager, { clientId: '', supplierId: supplier.id, items: [line()] }), 'VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']],
    ['no items', () => buy([]), 'VALIDATION_FAILED', ['EMPTY_PURCHASE']],
    ['zero quantity', () => buy([line({ quantity: 0 })]), 'VALIDATION_FAILED', ['QUANTITY_INVALID']],
    ['half a pack', () => buy([line({ quantity: 2.5 })]), 'VALIDATION_FAILED', ['QUANTITY_INVALID']],
    ['cost with a fraction of a paisa', () => buy([line({ unitCost: 10.5 })]), 'VALIDATION_FAILED', ['COST_INVALID']],
    ['negative cost', () => buy([line({ unitCost: -1 })]), 'VALIDATION_FAILED', ['COST_INVALID']],
    ['bad new selling price', () => buy([line({ newSalePrice: -5 })]), 'VALIDATION_FAILED', ['PRICE_INVALID']],
    ['the same item twice', () => buy([line(), line()]), 'VALIDATION_FAILED', ['PRODUCT_REPEATED']],
    ['discount bigger than the bill', () => buy([line()], { discount: rs(1401) }), 'VALIDATION_FAILED', ['DISCOUNT_TOO_BIG']],
    ['negative discount', () => buy([line()], { discount: -1 }), 'VALIDATION_FAILED', ['DISCOUNT_INVALID']],
    ['paid more than the total', () => buy([line()], { paid: rs(1401) }), 'VALIDATION_FAILED', ['PAID_TOO_BIG']],
    ['paid with a fraction of a paisa', () => buy([line()], { paid: 10.5 }), 'VALIDATION_FAILED', ['PAID_INVALID']],
    ['unknown payment method', () => buy([line()], { paid: 100, paymentMethod: 'GOLD' }), 'VALIDATION_FAILED', ['PAYMENT_METHOD_INVALID']],
    ['unknown item', () => buy([line({ productId: 'nope' })]), 'PRODUCT_NOT_FOUND'],
    ['unknown supplier', () => w.purchasing.createPurchase(manager, { clientId: 'z', supplierId: 'nope', items: [line()] }), 'SUPPLIER_NOT_FOUND'],
  ])('%s', async (_name, run, code, details) => {
    await expect(run()).rejects.toMatchObject({ code, ...(details && { details }) });
    await untouched();
  });

  it('a supplier of another branch is not found', async () => {
    await expect(w.purchasing.createPurchase({ ...manager, branchId: 'branch-2' }, { clientId: 'q', supplierId: supplier.id, items: [line()] })).rejects.toMatchObject({ code: 'SUPPLIER_NOT_FOUND' });
  });

  it('a failure half-way undoes everything (stock, price, udhaar, number) and a retry then works', async () => {
    const broken = new PurchasingService(failingUow(w.store.uow, 'purchasing', 'insertPurchase'), () => w.clock.now);
    await expect(broken.createPurchase(manager, { clientId: 'atomic', supplierId: supplier.id, items: [line({ unitCost: rs(130) })], paid: rs(500) })).rejects.toThrow('simulated database failure');
    await untouched();
    const ok = await w.purchasing.createPurchase(manager, { clientId: 'atomic', supplierId: supplier.id, items: [line({ unitCost: rs(130) })], paid: rs(500) });
    expect(ok.created).toBe(true);
    expect(ok.purchase.purchaseNo).toBe('PUR-000001');
  });
});

describe('paying the supplier', () => {
  beforeEach(async () => {
    await buy([{ productId: w.tapal.id, quantity: 10, unitCost: rs(140) }]);
  });

  it('reduces what we owe and shows in the statement with the method and note', async () => {
    const s = await w.purchasing.paySupplier(BRANCH, supplier.id, { amount: rs(500), method: 'EASYPAISA', note: 'pehli qist' });
    expect(s.payable).toBe(rs(900));
    const last = (await w.purchasing.ledger(BRANCH, supplier.id)).at(-1)!;
    expect(last).toMatchObject({ type: 'PAYMENT', amount: -rs(500), method: 'EASYPAISA', note: 'pehli qist', balance: rs(900) });
  });

  it('can pay the whole balance, but not more', async () => {
    await expect(w.purchasing.paySupplier(BRANCH, supplier.id, { amount: rs(1401), method: 'CASH' })).rejects.toMatchObject({ code: 'PAYMENT_EXCEEDS_BALANCE' });
    expect((await w.purchasing.paySupplier(BRANCH, supplier.id, { amount: rs(1400), method: 'CASH' })).payable).toBe(0);
    await expect(w.purchasing.paySupplier(BRANCH, supplier.id, { amount: 1, method: 'CASH' })).rejects.toMatchObject({ code: 'PAYMENT_EXCEEDS_BALANCE' });
  });

  it.each([[0], [-5], [10.5], [Number.NaN]])('refuses an amount of %s', async (amount) => {
    await expect(w.purchasing.paySupplier(BRANCH, supplier.id, { amount, method: 'CASH' })).rejects.toMatchObject({ code: 'PAYMENT_INVALID' });
  });

  it('refuses an unknown method and an unknown supplier', async () => {
    await expect(w.purchasing.paySupplier(BRANCH, supplier.id, { amount: 100, method: 'GOLD' as never })).rejects.toMatchObject({ code: 'PAYMENT_INVALID' });
    await expect(w.purchasing.paySupplier(BRANCH, 'nope', { amount: 100, method: 'CASH' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.purchasing.paySupplier('branch-2', supplier.id, { amount: 100, method: 'CASH' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
