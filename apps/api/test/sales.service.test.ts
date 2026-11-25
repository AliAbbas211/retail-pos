import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOYALTY_CONFIG, rs } from '@retail-pos/core';
import { SalesService } from '../src/sales/service';
import { BRANCH, cash, cashier, makeWorld, manager, owner } from './fixtures';
import { failingUow } from './helpers';

let w: Awaited<ReturnType<typeof makeWorld>>;

beforeEach(async () => {
  w = await makeWorld();
});

const onHand = async (id: string) => (await w.products.getProduct(BRANCH, id)).onHand;

describe('a simple cash sale', () => {
  it('saves the bill with totals, profit and a receipt number', async () => {
    const { sale, created } = await w.sales.createSale(cashier(), {
      clientId: 'a1', items: [{ productId: w.tapal.id, quantity: 4 }], payments: cash(rs(600)),
    });
    expect(created).toBe(true);
    expect(sale).toMatchObject({ receiptNo: '000001', subtotal: rs(600), netTotal: rs(600), costTotal: rs(552), profit: rs(48), status: 'COMPLETED' });
    expect(sale.lines[0]).toMatchObject({ name: 'Tapal Danedar 100gm', unitPrice: rs(150), quantity: 4, net: rs(600) });
  });

  it('numbers receipts one by one per branch', async () => {
    const a = await w.sales.createSale(owner, { clientId: 'a1', items: [{ productId: w.tapal.id, quantity: 1 }], payments: cash(rs(150)) });
    const b = await w.sales.createSale(owner, { clientId: 'a2', items: [{ productId: w.tapal.id, quantity: 1 }], payments: cash(rs(150)) });
    expect([a.sale.receiptNo, b.sale.receiptNo]).toEqual(['000001', '000002']);
  });

  it('uses the price stored on the server and ignores any price the client sends', async () => {
    const { sale } = await w.sales.createSale(cashier(), {
      clientId: 'a1', items: [{ productId: w.tapal.id, quantity: 1, unitPrice: 1 } as never], payments: cash(rs(150)),
    });
    expect(sale.netTotal).toBe(rs(150));
  });

  it('takes the sold items out of stock (kitna gaya), including loose kg', async () => {
    await w.sales.createSale(owner, {
      clientId: 'a1', items: [{ productId: w.tapal.id, quantity: 4 }, { productId: w.daal.id, quantity: 2.5 }], payments: cash(rs(600) + rs(800)),
    });
    expect(await onHand(w.tapal.id)).toBe(44);
    expect(await onHand(w.daal.id)).toBe(17.5);
  });

  it('lets stock go below zero instead of blocking the counter', async () => {
    await w.sales.createSale(owner, { clientId: 'a1', items: [{ productId: w.pump.id, quantity: 6 }], payments: cash(rs(72_000)) });
    expect(await onHand(w.pump.id)).toBe(-1);
  });
});

describe('price changes while the shop is running', () => {
  it('new bills use the new price; bills already made keep theirs', async () => {
    const before = await w.sales.createSale(owner, { clientId: 'pc1', items: [{ productId: w.tapal.id, quantity: 4 }], payments: cash(rs(600)) });
    await w.products.updatePrices(BRANCH, w.tapal.id, { salePrice: rs(160), costPrice: rs(140) }, owner.id);
    const after = await w.sales.createSale(owner, { clientId: 'pc2', items: [{ productId: w.tapal.id, quantity: 4 }], payments: cash(rs(640)) });
    expect(after.sale).toMatchObject({ netTotal: rs(640), costTotal: rs(560), profit: rs(80) });
    expect((await w.sales.getSale(BRANCH, before.sale.id)).netTotal).toBe(rs(600));
    expect((await w.sales.getSale(BRANCH, before.sale.id)).profit).toBe(rs(48));
  });
});

describe('discounts', () => {
  it('applies item and bill discounts in order and reports them', async () => {
    const { sale } = await w.sales.createSale(owner, {
      clientId: 'd1',
      items: [{ productId: w.daal.id, quantity: 2, discount: { type: 'percent', value: 10 } }],
      billDiscount: { type: 'fixed', value: rs(20) },
      payments: cash(rs(556)),
    });
    expect(sale).toMatchObject({ subtotal: rs(640), itemDiscountTotal: rs(64), billDiscount: rs(20), netTotal: rs(556) });
  });

  it('counts profit after discounts and warns when selling below cost', async () => {
    const { sale } = await w.sales.createSale(owner, {
      clientId: 'd2', items: [{ productId: w.tapal.id, quantity: 4, discount: { type: 'percent', value: 20 } }], payments: cash(rs(480)),
    });
    expect(sale.profit).toBe(rs(480) - rs(552));
    expect(sale.warnings).toEqual(expect.arrayContaining([{ code: 'LINE_BELOW_COST', productId: w.tapal.id }, { code: 'BILL_BELOW_COST' }]));
  });

  it('rejects an invalid discount', async () => {
    await expect(
      w.sales.createSale(owner, { clientId: 'd3', items: [{ productId: w.tapal.id, quantity: 1, discount: { type: 'percent', value: 150 } }], payments: cash(rs(150)) }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['DISCOUNT_INVALID'] });
  });

  describe('cashier limit', () => {
    const item = (discount: never) => [{ productId: w.tapal.id, quantity: 4, discount }];

    it('blocks an item discount above the limit and allows one at the limit', async () => {
      await expect(
        w.sales.createSale(cashier(5), { clientId: 'l1', items: item({ type: 'percent', value: 10 } as never), payments: cash(rs(540)) }),
      ).rejects.toMatchObject({ code: 'DISCOUNT_LIMIT_EXCEEDED' });
      await expect(
        w.sales.createSale(cashier(5), { clientId: 'l2', items: item({ type: 'percent', value: 5 } as never), payments: cash(rs(570)) }),
      ).resolves.toBeTruthy();
    });

    it('compares a fixed amount by its effective percent', async () => {
      // Rs 20 of Rs 600 = 3.3%: fine for a 5% cashier. Rs 50 = 8.3%: too much.
      await expect(w.sales.createSale(cashier(5), { clientId: 'l3', items: item({ type: 'fixed', value: rs(20) } as never), payments: cash(rs(580)) })).resolves.toBeTruthy();
      await expect(w.sales.createSale(cashier(5), { clientId: 'l4', items: item({ type: 'fixed', value: rs(50) } as never), payments: cash(rs(550)) })).rejects.toMatchObject({ code: 'DISCOUNT_LIMIT_EXCEEDED' });
    });

    it('also limits the bill discount', async () => {
      await expect(
        w.sales.createSale(cashier(5), { clientId: 'l5', items: [{ productId: w.tapal.id, quantity: 4 }], billDiscount: { type: 'percent', value: 10 }, payments: cash(rs(540)) }),
      ).rejects.toMatchObject({ code: 'DISCOUNT_LIMIT_EXCEEDED' });
    });

    it('a cashier with no limit set cannot give any discount', async () => {
      await expect(
        w.sales.createSale(cashier(), { clientId: 'l6', items: item({ type: 'percent', value: 1 } as never), payments: cash(rs(594)) }),
      ).rejects.toMatchObject({ code: 'DISCOUNT_LIMIT_EXCEEDED' });
    });

    it('managers and owners have no limit', async () => {
      await expect(w.sales.createSale(manager, { clientId: 'l7', items: item({ type: 'percent', value: 50 } as never), payments: cash(rs(300)) })).resolves.toBeTruthy();
    });
  });
});

describe('validation', () => {
  it('needs at least one item and a client id', async () => {
    await expect(w.sales.createSale(owner, { clientId: 'v1', items: [], payments: [] })).rejects.toMatchObject({ details: ['EMPTY_CART'] });
    await expect(w.sales.createSale(owner, { clientId: '', items: [{ productId: w.tapal.id, quantity: 1 }], payments: cash(rs(150)) })).rejects.toMatchObject({ details: ['CLIENT_ID_REQUIRED'] });
  });

  it('rejects zero, negative and (for whole units) fractional quantity', async () => {
    for (const quantity of [0, -1, 1.5]) {
      await expect(w.sales.createSale(owner, { clientId: `q${quantity}`, items: [{ productId: w.tapal.id, quantity }], payments: cash(rs(150)) })).rejects.toMatchObject({ details: ['QUANTITY_INVALID'] });
    }
  });

  it('rejects an unknown product and saves nothing', async () => {
    await expect(
      w.sales.createSale(owner, { clientId: 'v2', items: [{ productId: w.tapal.id, quantity: 1 }, { productId: 'ghost', quantity: 1 }], payments: cash(rs(150)) }),
    ).rejects.toMatchObject({ code: 'PRODUCT_NOT_FOUND', details: ['ghost'] });
    expect(await onHand(w.tapal.id)).toBe(48);
    expect(await w.sales.listSales(BRANCH)).toHaveLength(0);
  });

  it('payments plus udhaar must equal the net total exactly', async () => {
    const base = { clientId: 'p1', items: [{ productId: w.tapal.id, quantity: 4 }] };
    await expect(w.sales.createSale(owner, { ...base, payments: cash(rs(500)) })).rejects.toMatchObject({ code: 'PAYMENT_MISMATCH' });
    await expect(w.sales.createSale(owner, { ...base, clientId: 'p2', payments: cash(rs(700)) })).rejects.toMatchObject({ code: 'PAYMENT_MISMATCH' });
    expect(await onHand(w.tapal.id)).toBe(48);
  });

  it('rejects a bad payment method or amount', async () => {
    const items = [{ productId: w.tapal.id, quantity: 1 }];
    await expect(w.sales.createSale(owner, { clientId: 'p3', items, payments: [{ method: 'BITCOIN' as never, amount: rs(150) }] })).rejects.toMatchObject({ details: ['PAYMENT_INVALID'] });
    await expect(w.sales.createSale(owner, { clientId: 'p4', items, payments: [{ method: 'CASH', amount: -1 }] })).rejects.toMatchObject({ details: ['PAYMENT_INVALID'] });
  });

  it('accepts several payment methods on one bill', async () => {
    const { sale } = await w.sales.createSale(owner, {
      clientId: 'p5', items: [{ productId: w.tapal.id, quantity: 4 }], payments: [{ method: 'CASH', amount: rs(400) }, { method: 'EASYPAISA', amount: rs(200) }],
    });
    expect(sale.payments).toHaveLength(2);
  });
});

describe('udhaar (credit sales)', () => {
  const items = () => [{ productId: w.tapal.id, quantity: 4 }];

  it('needs a customer', async () => {
    await expect(w.sales.createSale(owner, { clientId: 'u1', items: items(), payments: [], creditAmount: rs(600) })).rejects.toMatchObject({ code: 'CUSTOMER_REQUIRED' });
  });

  it('adds the credit part to the customer ledger', async () => {
    const { sale } = await w.sales.createSale(owner, {
      clientId: 'u2', customerId: w.kamran.id, items: items(), payments: cash(rs(200)), creditAmount: rs(400),
    });
    expect(sale.creditAmount).toBe(rs(400));
    expect((await w.customers.getCustomer(BRANCH, w.kamran.id)).udhaarBalance).toBe(rs(400));
  });

  it('a fully paid bill adds nothing to the ledger', async () => {
    await w.sales.createSale(owner, { clientId: 'u3', customerId: w.kamran.id, items: items(), payments: cash(rs(600)) });
    expect((await w.customers.getCustomer(BRANCH, w.kamran.id)).udhaarBalance).toBe(0);
  });

  it('respects the customer credit limit, counting what is already owed', async () => {
    const limited = await w.customers.createCustomer(BRANCH, { name: 'Limited', phone: '0302-5555555', creditLimit: rs(500) });
    await w.sales.createSale(owner, { clientId: 'u4', customerId: limited.id, items: items(), payments: cash(rs(200)), creditAmount: rs(400) });
    const one = [{ productId: w.tapal.id, quantity: 1 }];
    await expect(
      w.sales.createSale(owner, { clientId: 'u5', customerId: limited.id, items: one, payments: cash(rs(49)), creditAmount: rs(101) }),
    ).rejects.toMatchObject({ code: 'CREDIT_LIMIT_EXCEEDED' });
    // Exactly at the limit (400 owed + 100) is allowed.
    await expect(
      w.sales.createSale(owner, { clientId: 'u6', customerId: limited.id, items: one, payments: cash(rs(50)), creditAmount: rs(100) }),
    ).resolves.toBeTruthy();
  });

  it('a customer from another branch is not found', async () => {
    const foreign = await w.customers.createCustomer('branch-2', { name: 'Far', phone: '0303-9999999' });
    await expect(w.sales.createSale(owner, { clientId: 'u8', customerId: foreign.id, items: items(), payments: cash(rs(600)) })).rejects.toMatchObject({ code: 'CUSTOMER_NOT_FOUND' });
  });
});

describe('loyalty points', () => {
  const pump = (id: string, qty = 1) => [{ productId: id, quantity: qty }];

  it('PER_BILL: a Rs 12,000 bill earns 120 points, a Rs 9,000 bill earns none', async () => {
    const big = await w.sales.createSale(owner, { clientId: 'y1', customerId: w.kamran.id, items: pump(w.pump.id), payments: cash(rs(12_000)) });
    expect(big.sale.loyaltyEarned).toBe(120);
    expect((await w.customers.getCustomer(BRANCH, w.kamran.id)).points).toBe(120);

    const small = await w.sales.createSale(owner, { clientId: 'y2', customerId: w.kamran.id, items: [{ productId: w.daal.id, quantity: 20 }], payments: cash(rs(6400)) });
    expect(small.sale.loyaltyEarned).toBe(0);
  });

  it('earns nothing without a customer', async () => {
    const { sale } = await w.sales.createSale(owner, { clientId: 'y3', items: pump(w.pump.id), payments: cash(rs(12_000)) });
    expect(sale.loyaltyEarned).toBe(0);
  });

  it('can redeem points against the bill and earns on what is actually paid', async () => {
    await w.sales.createSale(owner, { clientId: 'y4', customerId: w.kamran.id, items: pump(w.pump.id), payments: cash(rs(12_000)) });
    const { sale } = await w.sales.createSale(owner, {
      clientId: 'y5', customerId: w.kamran.id, items: pump(w.pump.id), redeemPoints: 100, payments: cash(rs(11_900)),
    });
    expect(sale).toMatchObject({ loyaltyRedeemed: 100, loyaltyRedeemedAmount: rs(100), netTotal: rs(11_900), loyaltyEarned: 119 });
    expect((await w.customers.getCustomer(BRANCH, w.kamran.id)).points).toBe(120 - 100 + 119);
  });

  it('never redeems more than the balance', async () => {
    await w.sales.createSale(owner, { clientId: 'y6', customerId: w.kamran.id, items: pump(w.pump.id), payments: cash(rs(12_000)) });
    const { sale } = await w.sales.createSale(owner, {
      clientId: 'y7', customerId: w.kamran.id, items: pump(w.tapal.id, 4), redeemPoints: 9999, payments: cash(rs(600) - rs(120)),
    });
    expect(sale.loyaltyRedeemed).toBe(120);
  });

  it('redeeming needs a customer', async () => {
    await expect(w.sales.createSale(owner, { clientId: 'y8', items: pump(w.tapal.id), redeemPoints: 10, payments: cash(rs(140)) })).rejects.toMatchObject({ code: 'CUSTOMER_REQUIRED' });
  });

  it('earns nothing when the owner has switched loyalty off', async () => {
    await w.settings.setLoyalty(BRANCH, { ...DEFAULT_LOYALTY_CONFIG, enabled: false });
    const { sale } = await w.sales.createSale(owner, { clientId: 'y9', customerId: w.kamran.id, items: pump(w.pump.id), payments: cash(rs(12_000)) });
    expect(sale.loyaltyEarned).toBe(0);
  });

  describe('MONTHLY mode', () => {
    beforeEach(async () => {
      await w.settings.setLoyalty(BRANCH, { ...DEFAULT_LOYALTY_CONFIG, mode: 'MONTHLY' });
    });

    it('two Rs 6,000 bills in one month: the second one unlocks the whole month', async () => {
      const six = [{ productId: w.daal.id, quantity: 18.75 }]; // Rs 6,000 exactly
      const a = await w.sales.createSale(owner, { clientId: 'm1', customerId: w.kamran.id, items: six, payments: cash(rs(6000)) });
      const b = await w.sales.createSale(owner, { clientId: 'm2', customerId: w.kamran.id, items: six, payments: cash(rs(6000)) });
      expect(a.sale.loyaltyEarned).toBe(0);
      expect(b.sale.loyaltyEarned).toBe(120);
    });

    it('spend from last month does not count', async () => {
      const six = [{ productId: w.daal.id, quantity: 18.75 }];
      w.clock.now = new Date('2026-10-20T10:00:00Z');
      await w.sales.createSale(owner, { clientId: 'm3', customerId: w.kamran.id, items: six, payments: cash(rs(6000)) });
      w.clock.now = new Date('2026-11-02T10:00:00Z');
      const b = await w.sales.createSale(owner, { clientId: 'm4', customerId: w.kamran.id, items: six, payments: cash(rs(6000)) });
      expect(b.sale.loyaltyEarned).toBe(0);
    });

    it('uses shop time: 20:00 UTC on 31 Oct is already 1 Nov in Pakistan', async () => {
      const six = [{ productId: w.daal.id, quantity: 18.75 }];
      w.clock.now = new Date('2026-10-31T10:00:00Z');
      await w.sales.createSale(owner, { clientId: 'm5', customerId: w.kamran.id, items: six, payments: cash(rs(6000)) });
      w.clock.now = new Date('2026-10-31T20:00:00Z'); // 01:00 on 1 Nov, UTC+5
      const b = await w.sales.createSale(owner, { clientId: 'm6', customerId: w.kamran.id, items: six, payments: cash(rs(6000)) });
      expect(b.sale.loyaltyEarned).toBe(0);
    });
  });
});

describe('offline sync support', () => {
  const sell = (clientId: string) =>
    w.sales.createSale(owner, { clientId, customerId: w.kamran.id, items: [{ productId: w.pump.id, quantity: 1 }], payments: cash(rs(2000)), creditAmount: rs(10_000) });

  it('sending the same clientId again returns the same bill and changes nothing', async () => {
    const first = await sell('off-1');
    const again = await sell('off-1');
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.sale.id).toBe(first.sale.id);
    expect(await onHand(w.pump.id)).toBe(4);
    const customer = await w.customers.getCustomer(BRANCH, w.kamran.id);
    expect(customer.udhaarBalance).toBe(rs(10_000));
    expect(customer.points).toBe(120);
    expect(await w.sales.listSales(BRANCH)).toHaveLength(1);
  });

  it('the same clientId in another branch is a different bill', async () => {
    await sell('off-2');
    const other = await w.products.createProduct('branch-2', { name: 'X', unit: 'PIECE', costPrice: 100, salePrice: 200, openingStock: 5 });
    const res = await w.sales.createSale({ id: 'u-x', branchId: 'branch-2', role: 'OWNER' }, { clientId: 'off-2', items: [{ productId: other.id, quantity: 1 }], payments: cash(200) });
    expect(res.created).toBe(true);
  });

  it('keeps the time the sale really happened when the device was offline', async () => {
    const { sale } = await w.sales.createSale(owner, { clientId: 'off-3', soldAt: '2026-11-01T08:30:00Z', items: [{ productId: w.tapal.id, quantity: 1 }], payments: cash(rs(150)) });
    expect(sale.soldAt).toBe('2026-11-01T08:30:00.000Z');
  });

  it('rejects a soldAt in the future or one that is not a date', async () => {
    const base = { items: [{ productId: w.tapal.id, quantity: 1 }], payments: cash(rs(150)) };
    await expect(w.sales.createSale(owner, { ...base, clientId: 'off-4', soldAt: '2026-11-01T11:00:00Z' })).rejects.toMatchObject({ details: ['SOLD_AT_INVALID'] });
    await expect(w.sales.createSale(owner, { ...base, clientId: 'off-5', soldAt: 'yesterday' })).rejects.toMatchObject({ details: ['SOLD_AT_INVALID'] });
  });
});

describe('purchase limit per customer', () => {
  const cheeni = (quantity: number, extra: object = {}) => ({
    clientId: `lim-${Math.random()}`, items: [{ productId: w.cheeni.id, quantity }], payments: cash(rs(165) * quantity), ...extra,
  });

  it('a cashier can buy up to the limit but not above it, even with 50 in stock', async () => {
    await expect(w.sales.createSale(cashier(), cheeni(5))).resolves.toBeTruthy();
    await expect(w.sales.createSale(cashier(), cheeni(6))).rejects.toMatchObject({ code: 'PURCHASE_LIMIT_EXCEEDED', details: [w.cheeni.id] });
  });

  it('adds up the same item on several lines', async () => {
    await expect(
      w.sales.createSale(cashier(), {
        clientId: 'lim-multi', items: [{ productId: w.cheeni.id, quantity: 3 }, { productId: w.cheeni.id, quantity: 3 }], payments: cash(rs(165) * 6),
      }),
    ).rejects.toMatchObject({ code: 'PURCHASE_LIMIT_EXCEEDED' });
  });

  it('a refused bill leaves stock untouched', async () => {
    await w.sales.createSale(cashier(), cheeni(6)).catch(() => undefined);
    expect(await onHand(w.cheeni.id)).toBe(50);
  });

  it('managers and owners may go above the limit', async () => {
    await expect(w.sales.createSale(manager, cheeni(8))).resolves.toBeTruthy();
    await expect(w.sales.createSale(owner, cheeni(9))).resolves.toBeTruthy();
  });

  it('PER_ORDER limit does not remember earlier bills', async () => {
    await w.sales.createSale(cashier(), cheeni(5, { customerId: w.kamran.id }));
    await expect(w.sales.createSale(cashier(), cheeni(5, { customerId: w.kamran.id }))).resolves.toBeTruthy();
  });

  describe('PER_DAY limit', () => {
    const ghee = (quantity: number, extra: object = {}) => ({
      clientId: `gh-${Math.random()}`, items: [{ productId: w.ghee.id, quantity }], payments: cash(rs(560) * quantity), ...extra,
    });

    it('counts what the same customer already bought today', async () => {
      await w.sales.createSale(cashier(), ghee(3, { customerId: w.kamran.id }));
      await expect(w.sales.createSale(cashier(), ghee(3, { customerId: w.kamran.id }))).rejects.toMatchObject({ code: 'PURCHASE_LIMIT_EXCEEDED' });
      await expect(w.sales.createSale(cashier(), ghee(2, { customerId: w.kamran.id }))).resolves.toBeTruthy();
    });

    it('starts again the next day', async () => {
      await w.sales.createSale(cashier(), ghee(5, { customerId: w.kamran.id }));
      w.clock.now = new Date('2026-11-02T10:00:00Z');
      await expect(w.sales.createSale(cashier(), ghee(5, { customerId: w.kamran.id }))).resolves.toBeTruthy();
    });

    it('another customer has their own allowance', async () => {
      const other = await w.customers.createCustomer(BRANCH, { name: 'Other', phone: '0304-0000000' });
      await w.sales.createSale(cashier(), ghee(5, { customerId: w.kamran.id }));
      await expect(w.sales.createSale(cashier(), ghee(5, { customerId: other.id }))).resolves.toBeTruthy();
    });

    it('without a customer it is checked per bill only', async () => {
      await expect(w.sales.createSale(cashier(), ghee(5))).resolves.toBeTruthy();
      await expect(w.sales.createSale(cashier(), ghee(6))).rejects.toMatchObject({ code: 'PURCHASE_LIMIT_EXCEEDED' });
    });
  });

  it('the admin can change the number and the next bill follows it', async () => {
    await expect(w.sales.createSale(cashier(), cheeni(6))).rejects.toMatchObject({ code: 'PURCHASE_LIMIT_EXCEEDED' });
    await w.products.setPurchaseLimit(BRANCH, w.cheeni.id, { quantity: 10, period: 'PER_ORDER' });
    await expect(w.sales.createSale(cashier(), cheeni(6))).resolves.toBeTruthy();
    await w.products.setPurchaseLimit(BRANCH, w.cheeni.id, { quantity: 2, period: 'PER_ORDER' });
    await expect(w.sales.createSale(cashier(), cheeni(3))).rejects.toMatchObject({ code: 'PURCHASE_LIMIT_EXCEEDED' });
  });

  it('removing the limit lets a cashier buy any amount', async () => {
    await w.products.setPurchaseLimit(BRANCH, w.cheeni.id, null);
    await expect(w.sales.createSale(cashier(), cheeni(20))).resolves.toBeTruthy();
  });

  it('a retried bill is returned as it was, not re-checked against the limit', async () => {
    const first = await w.sales.createSale(cashier(), cheeni(5, { clientId: 'lim-retry' }));
    const again = await w.sales.createSale(cashier(), cheeni(5, { clientId: 'lim-retry' }));
    expect(again.created).toBe(false);
    expect(again.sale.id).toBe(first.sale.id);
  });
});

describe('a bill is all-or-nothing', () => {
  it('if saving the loyalty points fails, the bill, stock, udhaar and receipt number are all undone', async () => {
    const broken = new SalesService(failingUow(w.store.uow, 'customers', 'insertLoyalty'), () => w.clock.now);
    await expect(
      broken.createSale(owner, {
        clientId: 'atomic-1', customerId: w.kamran.id, items: [{ productId: w.pump.id, quantity: 1 }], payments: cash(rs(2000)), creditAmount: rs(10_000),
      }),
    ).rejects.toThrow('simulated database failure');

    expect(await onHand(w.pump.id)).toBe(5);
    expect((await w.customers.getCustomer(BRANCH, w.kamran.id)).udhaarBalance).toBe(0);
    expect(await w.sales.listSales(BRANCH)).toHaveLength(0);
    const ok = await w.sales.createSale(owner, { clientId: 'atomic-2', items: [{ productId: w.tapal.id, quantity: 1 }], payments: cash(rs(150)) });
    expect(ok.sale.receiptNo).toBe('000001');
  });
});

describe('reading bills', () => {
  it('getSale finds a bill in its own branch only', async () => {
    const { sale } = await w.sales.createSale(owner, { clientId: 'r1', items: [{ productId: w.tapal.id, quantity: 1 }], payments: cash(rs(150)) });
    expect((await w.sales.getSale(BRANCH, sale.id)).id).toBe(sale.id);
    await expect(w.sales.getSale('branch-2', sale.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('listSales returns newest first', async () => {
    await w.sales.createSale(owner, { clientId: 'r2', items: [{ productId: w.tapal.id, quantity: 1 }], payments: cash(rs(150)) });
    w.clock.now = new Date('2026-11-01T11:00:00Z');
    await w.sales.createSale(owner, { clientId: 'r3', items: [{ productId: w.tapal.id, quantity: 2 }], payments: cash(rs(300)) });
    expect((await w.sales.listSales(BRANCH)).map((s) => s.receiptNo)).toEqual(['000002', '000001']);
  });
});
