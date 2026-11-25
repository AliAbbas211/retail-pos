import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { UserRecord } from '../src/auth/types';
import type { CashClosingRecord, CashEntryRecord } from '../src/cashbook/types';
import type { CustomerRecord } from '../src/customers/types';
import type { ProductRecord } from '../src/products/types';
import type { PurchaseRecord, PurchaseReturnRecord, SupplierRecord } from '../src/purchasing/types';
import type { SaleRecord, SaleReturnRecord } from '../src/sales/types';
import { UniqueViolationError, createMemoryStore, type Repos, type UnitOfWork } from '../src/store';
import { createTestDatabase, type TestDatabase } from './pg-helper';

/**
 * One set of tests, run against BOTH the in-memory store and the real PostgreSQL store,
 * so the two can never behave differently.
 */
interface Env {
  uow: UnitOfWork;
  branchA: string;
  branchB: string;
  userId: string;
}

const now = '2026-11-01T10:00:00.000Z';

function suite(name: string, setup: () => Promise<{ env: () => Promise<Env>; done: () => Promise<void> }>) {
  describe(`repositories on ${name}`, () => {
    let env: Env;
    let done: () => Promise<void>;
    let makeEnv: () => Promise<Env>;

    beforeAll(async () => {
      const s = await setup();
      makeEnv = s.env;
      done = s.done;
    });
    afterAll(async () => done());
    beforeEach(async () => {
      env = await makeEnv();
    });

    const use = <T,>(fn: (r: Repos) => Promise<T>): Promise<T> => env.uow.run(fn);

    const product = (over: Partial<ProductRecord> = {}): ProductRecord => ({
      id: randomUUID(), branchId: env.branchA, name: 'Tapal Danedar 100gm', barcode: '8961001234567', unit: 'PACK',
      costPrice: 13_800, salePrice: 15_000, createdAt: now, ...over,
    });
    const customer = (over: Partial<CustomerRecord> = {}): CustomerRecord => ({
      id: randomUUID(), branchId: env.branchA, name: 'Kamran Traders', phone: '0300-1111111', createdAt: now, ...over,
    });
    const sale = (over: Partial<SaleRecord> = {}): SaleRecord => ({
      id: randomUUID(), branchId: env.branchA, receiptNo: '000001', clientId: `c-${randomUUID()}`, cashierId: env.userId, soldAt: now, createdAt: now,
      lines: [], subtotal: 0, itemDiscountTotal: 0, billDiscount: 0, loyaltyRedeemed: 0, loyaltyRedeemedAmount: 0, netTotal: 0, costTotal: 0, profit: 0,
      loyaltyEarned: 0, payments: [], creditAmount: 0, warnings: [], status: 'COMPLETED', ...over,
    });

    describe('products', () => {
      it('round-trips every field, including decimals and the purchase limit', async () => {
        const p = product({ reorderLevel: 2.5, purchaseLimit: { quantity: 2.5, period: 'PER_DAY' } });
        await use((r) => r.products.insertProduct(p));
        expect(await use((r) => r.products.findProduct(env.branchA, p.id))).toEqual(p);
      });

      it('is invisible to another branch', async () => {
        const p = product();
        await use((r) => r.products.insertProduct(p));
        expect(await use((r) => r.products.findProduct(env.branchB, p.id))).toBeUndefined();
        expect(await use((r) => r.products.listProducts(env.branchB))).toEqual([]);
      });

      it('finds by barcode inside one branch only', async () => {
        const p = product();
        await use((r) => r.products.insertProduct(p));
        expect((await use((r) => r.products.findByBarcode(env.branchA, '8961001234567')))?.id).toBe(p.id);
        expect(await use((r) => r.products.findByBarcode(env.branchB, '8961001234567'))).toBeUndefined();
      });

      it('refuses a second product with the same barcode in a branch, allows other branches and no barcode', async () => {
        await use((r) => r.products.insertProduct(product()));
        await expect(use((r) => r.products.insertProduct(product({ name: 'Copy' })))).rejects.toMatchObject({
          name: 'UniqueViolationError', constraint: 'products_branch_barcode_uq',
        });
        await expect(use((r) => r.products.insertProduct(product({ branchId: env.branchB })))).resolves.toBeUndefined();
        const { barcode: _b, ...noBarcode } = product();
        await use((r) => r.products.insertProduct({ ...noBarcode, id: randomUUID() }));
        await use((r) => r.products.insertProduct({ ...noBarcode, id: randomUUID() }));
      });

      it('updates prices and can clear the purchase limit', async () => {
        const p = product({ purchaseLimit: { quantity: 5, period: 'PER_ORDER' } });
        await use((r) => r.products.insertProduct(p));
        const { purchaseLimit: _l, ...without } = p;
        await use((r) => r.products.updateProduct({ ...without, salePrice: 16_000 }));
        const back = await use((r) => r.products.findProduct(env.branchA, p.id));
        expect(back?.salePrice).toBe(16_000);
        expect(back?.purchaseLimit).toBeUndefined();
      });

      it('keeps stock movements in order, with fractional quantities, and per product', async () => {
        const p = product();
        const q = product({ barcode: undefined });
        await use((r) => r.products.insertProduct(p));
        await use((r) => r.products.insertProduct(q));
        const mv = (productId: string, quantity: number, kind: 'OPENING' | 'SALE') => ({ id: randomUUID(), branchId: env.branchA, productId, quantity, kind, createdAt: now });
        await use(async (r) => {
          await r.products.insertMovement(mv(p.id, 48, 'OPENING'));
          await r.products.insertMovement(mv(p.id, -2.5, 'SALE'));
          await r.products.insertMovement(mv(q.id, 7, 'OPENING'));
        });
        expect((await use((r) => r.products.listMovements(env.branchA, p.id))).map((m) => m.quantity)).toEqual([48, -2.5]);
        expect(await use((r) => r.products.listAllMovements(env.branchA))).toHaveLength(3);
        expect(await use((r) => r.products.listAllMovements(env.branchB))).toHaveLength(0);
      });

      it('stores a price history', async () => {
        const p = product();
        await use((r) => r.products.insertProduct(p));
        const change = { id: randomUUID(), branchId: env.branchA, productId: p.id, oldCostPrice: 13_800, newCostPrice: 14_000, oldSalePrice: 15_000, newSalePrice: 16_000, changedBy: env.userId, createdAt: now };
        await use((r) => r.products.insertPriceChange(change));
        expect(await use((r) => r.products.listPriceChanges(env.branchA, p.id))).toEqual([change]);
      });
    });

    describe('users', () => {
      const user = (over: Partial<UserRecord> = {}): UserRecord => ({
        id: randomUUID(), branchId: env.branchA, name: 'Bilal', identifier: `bilal-${randomUUID()}@shop.pk`, passwordHash: 'scrypt$aa$bb', role: 'CASHIER',
        maxDiscountPercent: 7.5, isActive: true, failedAttempts: 0, createdAt: now, ...over,
      });

      it('round-trips, finds by id and by login', async () => {
        const u = user();
        await use((r) => r.users.insert(u));
        expect(await use((r) => r.users.findById(u.id))).toEqual(u);
        expect(await use((r) => r.users.findByIdentifier(u.identifier))).toEqual(u);
        expect(await use((r) => r.users.findById(randomUUID()))).toBeUndefined();
      });

      it('refuses the same login twice, across branches too', async () => {
        const u = user();
        await use((r) => r.users.insert(u));
        await expect(use((r) => r.users.insert(user({ identifier: u.identifier, branchId: env.branchB })))).rejects.toMatchObject({
          name: 'UniqueViolationError', constraint: 'users_identifier_uq',
        });
      });

      it('saves lock state and deactivation', async () => {
        const u = user();
        await use((r) => r.users.insert(u));
        const locked = { ...u, failedAttempts: 3, lockedUntil: '2026-11-01T10:15:00.000Z', isActive: false };
        await use((r) => r.users.save(locked));
        expect(await use((r) => r.users.findById(u.id))).toEqual(locked);
        const { lockedUntil: _x, ...cleared } = locked;
        await use((r) => r.users.save(cleared));
        expect((await use((r) => r.users.findById(u.id)))?.lockedUntil).toBeUndefined();
      });

      it('lists one branch only', async () => {
        await use((r) => r.users.insert(user()));
        await use((r) => r.users.insert(user({ branchId: env.branchB })));
        expect(await use((r) => r.users.listByBranch(env.branchA))).toHaveLength(2); // the seeded owner + this one
      });
    });

    describe('customers', () => {
      it('round-trips, finds by phone, lists by branch', async () => {
        const c = customer({ creditLimit: 500_000 });
        await use((r) => r.customers.insertCustomer(c));
        expect(await use((r) => r.customers.findCustomer(env.branchA, c.id))).toEqual(c);
        expect((await use((r) => r.customers.findCustomerByPhone(env.branchA, '0300-1111111')))?.id).toBe(c.id);
        expect(await use((r) => r.customers.findCustomer(env.branchB, c.id))).toBeUndefined();
        expect(await use((r) => r.customers.listCustomers(env.branchA))).toHaveLength(1);
      });

      it('refuses the same phone twice in a branch but not in another', async () => {
        await use((r) => r.customers.insertCustomer(customer()));
        await expect(use((r) => r.customers.insertCustomer(customer()))).rejects.toMatchObject({ constraint: 'customers_branch_phone_uq' });
        await expect(use((r) => r.customers.insertCustomer(customer({ branchId: env.branchB })))).resolves.toBeUndefined();
      });

      it('can be locked for update inside a transaction', async () => {
        const c = customer();
        await use((r) => r.customers.insertCustomer(c));
        expect((await use((r) => r.customers.findCustomerForUpdate(env.branchA, c.id)))?.id).toBe(c.id);
      });

      it('keeps the udhaar ledger and loyalty history in order', async () => {
        const c = customer();
        await use((r) => r.customers.insertCustomer(c));
        const entry = (amount: number, type: 'SALE' | 'PAYMENT') => ({ id: randomUUID(), branchId: env.branchA, customerId: c.id, type, amount, createdAt: now });
        const tx = (points: number, type: 'EARN' | 'REDEEM') => ({ id: randomUUID(), branchId: env.branchA, customerId: c.id, type, points, createdAt: now });
        await use(async (r) => {
          await r.customers.insertLedger(entry(60_000, 'SALE'));
          await r.customers.insertLedger({ ...entry(-25_000, 'PAYMENT'), method: 'EASYPAISA' });
          await r.customers.insertLoyalty(tx(120, 'EARN'));
          await r.customers.insertLoyalty(tx(-100, 'REDEEM'));
        });
        const ledger = await use((r) => r.customers.listLedger(env.branchA, c.id));
        expect(ledger.map((e) => e.amount)).toEqual([60_000, -25_000]);
        expect(ledger[1]?.method).toBe('EASYPAISA');
        expect((await use((r) => r.customers.listLoyalty(env.branchA, c.id))).map((t) => t.points)).toEqual([120, -100]);
      });
    });

    describe('returns', () => {
      const returnOf = (saleId: string, over: Partial<SaleReturnRecord> = {}): SaleReturnRecord => ({
        id: randomUUID(), branchId: env.branchA, saleId, returnNo: '000001-R1', clientId: `r-${randomUUID()}`, userId: env.userId, createdAt: now,
        lines: [], refundTotal: 0, creditReversed: 0, cashRefund: 0, refundMethod: 'CASH', pointsRestored: 0, loyaltyAdjustment: 0, costReturned: 0, ...over,
      });

      it('round-trips a return with its lines, reason and negative points', async () => {
        const p = product();
        await use((r) => r.products.insertProduct(p));
        const s = sale();
        await use((r) => r.sales.insertSale(s));
        const ret = returnOf(s.id, {
          reason: 'pack phata hua',
          lines: [{ lineNo: 1, productId: p.id, name: p.name, quantity: 1.5, refundBase: 22_500, cost: 20_700, restocked: false }],
          refundTotal: 22_500, creditReversed: 10_000, cashRefund: 12_500, refundMethod: 'EASYPAISA', pointsRestored: 3, loyaltyAdjustment: -20, costReturned: 20_700,
        });
        await use((r) => r.sales.insertReturn(ret));
        expect(await use((r) => r.sales.findReturnByClientId(env.branchA, ret.clientId))).toEqual(ret);
        expect(await use((r) => r.sales.findReturnByClientId(env.branchB, ret.clientId))).toBeUndefined();
        expect(await use((r) => r.sales.listReturns(env.branchA, s.id))).toEqual([ret]);
        expect(await use((r) => r.sales.listReturns(env.branchB, s.id))).toEqual([]);
      });

      it('keeps the returns of a bill in the order they were made', async () => {
        const s = sale();
        await use((r) => r.sales.insertSale(s));
        await use(async (r) => {
          await r.sales.insertReturn(returnOf(s.id, { returnNo: '000001-R1' }));
          await r.sales.insertReturn(returnOf(s.id, { returnNo: '000001-R2' }));
          await r.sales.insertReturn(returnOf(s.id, { returnNo: '000001-R3' }));
        });
        expect((await use((r) => r.sales.listReturns(env.branchA, s.id))).map((x) => x.returnNo)).toEqual(['000001-R1', '000001-R2', '000001-R3']);
      });

      it('refuses the same client id twice in a branch and the same number twice on a bill', async () => {
        const s = sale();
        await use((r) => r.sales.insertSale(s));
        await use((r) => r.sales.insertReturn(returnOf(s.id, { clientId: 'dev-r1' })));
        await expect(use((r) => r.sales.insertReturn(returnOf(s.id, { clientId: 'dev-r1', returnNo: '000001-R2' })))).rejects.toMatchObject({
          name: 'UniqueViolationError', constraint: 'sale_returns_branch_client_uq',
        });
        await expect(use((r) => r.sales.insertReturn(returnOf(s.id, { returnNo: '000001-R1' })))).rejects.toMatchObject({
          name: 'UniqueViolationError', constraint: 'sale_returns_sale_no_uq',
        });
      });

      it('lists a customer’s returns and can lock a bill for update', async () => {
        const c = customer();
        await use((r) => r.customers.insertCustomer(c));
        const mine = sale({ receiptNo: '000001', customerId: c.id });
        const other = sale({ receiptNo: '000002' });
        await use(async (r) => {
          await r.sales.insertSale(mine);
          await r.sales.insertSale(other);
          await r.sales.insertReturn(returnOf(mine.id));
          await r.sales.insertReturn(returnOf(other.id));
        });
        expect((await use((r) => r.sales.listCustomerReturns(env.branchA, c.id))).map((x) => x.saleId)).toEqual([mine.id]);
        expect((await use((r) => r.sales.findSaleForUpdate(env.branchA, mine.id)))?.id).toBe(mine.id);
        expect(await use((r) => r.sales.findSaleForUpdate(env.branchB, mine.id))).toBeUndefined();
      });
    });

    describe('sales', () => {
      it('round-trips a bill with lines, payments, warnings and a negative profit', async () => {
        const p = product();
        await use((r) => r.products.insertProduct(p));
        const s = sale({
          lines: [{ productId: p.id, name: p.name, quantity: 2.5, unitPrice: 15_000, gross: 37_500, discountAmount: 3_750, net: 33_750, cost: 34_500 }],
          subtotal: 37_500, itemDiscountTotal: 3_750, netTotal: 33_750, costTotal: 34_500, profit: -750,
          payments: [{ method: 'CASH', amount: 20_000 }, { method: 'EASYPAISA', amount: 13_750 }],
          warnings: [{ code: 'LINE_BELOW_COST', productId: p.id }, { code: 'BILL_BELOW_COST' }],
        });
        await use((r) => r.sales.insertSale(s));
        expect(await use((r) => r.sales.findSale(env.branchA, s.id))).toEqual(s);
        expect(await use((r) => r.sales.findSale(env.branchB, s.id))).toBeUndefined();
      });

      it('finds a bill by the id the device made, per branch', async () => {
        const s = sale({ clientId: 'dev1-0001' });
        await use((r) => r.sales.insertSale(s));
        expect((await use((r) => r.sales.findByClientId(env.branchA, 'dev1-0001')))?.id).toBe(s.id);
        expect(await use((r) => r.sales.findByClientId(env.branchB, 'dev1-0001'))).toBeUndefined();
      });

      it('refuses the same client id twice in a branch, allows another branch', async () => {
        await use((r) => r.sales.insertSale(sale({ clientId: 'dev1-0002', receiptNo: '000001' })));
        await expect(use((r) => r.sales.insertSale(sale({ clientId: 'dev1-0002', receiptNo: '000002' })))).rejects.toMatchObject({
          name: 'UniqueViolationError', constraint: 'sales_branch_client_uq',
        });
        await expect(use((r) => r.sales.insertSale(sale({ clientId: 'dev1-0002', branchId: env.branchB })))).resolves.toBeUndefined();
      });

      it('lists a branch and a customer’s bills', async () => {
        const c = customer();
        await use((r) => r.customers.insertCustomer(c));
        await use(async (r) => {
          await r.sales.insertSale(sale({ receiptNo: '000001', customerId: c.id }));
          await r.sales.insertSale(sale({ receiptNo: '000002' }));
        });
        expect(await use((r) => r.sales.listSales(env.branchA))).toHaveLength(2);
        expect(await use((r) => r.sales.listCustomerSales(env.branchA, c.id))).toHaveLength(1);
      });

      it('lists newest bills first, at most `limit`, and finds a bill by part of its receipt number as plain text', async () => {
        await use(async (r) => {
          await r.sales.insertSale(sale({ receiptNo: '000101', soldAt: '2026-01-01T10:00:00.000Z' }));
          await r.sales.insertSale(sale({ receiptNo: '000102', soldAt: '2026-01-02T10:00:00.000Z' }));
          await r.sales.insertSale(sale({ receiptNo: '000103', soldAt: '2026-01-03T10:00:00.000Z' }));
        });
        const numbers = async (opts?: { limit?: number; search?: string }) => (await use((r) => r.sales.listSales(env.branchA, opts))).map((x) => x.receiptNo);
        expect(await numbers()).toEqual(['000103', '000102', '000101']);
        expect(await numbers({ limit: 2 })).toEqual(['000103', '000102']);
        expect(await numbers({ search: '102' })).toEqual(['000102']);
        expect(await numbers({ search: ' 10 ' })).toEqual(['000103', '000102', '000101']);
        expect(await numbers({ search: '%' })).toEqual([]);
        expect(await numbers({ search: '_' })).toEqual([]);
        expect(await numbers({ search: '1', limit: 1 })).toEqual(['000103']);
      });

      it('hands out receipt numbers 1, 2, 3 per branch, never repeating even in parallel', async () => {
        expect(await use((r) => r.sales.nextReceiptNo(env.branchA))).toBe(1);
        expect(await use((r) => r.sales.nextReceiptNo(env.branchA))).toBe(2);
        expect(await use((r) => r.sales.nextReceiptNo(env.branchB))).toBe(1);
        const parallel = await Promise.all(Array.from({ length: 15 }, () => use((r) => r.sales.nextReceiptNo(env.branchA))));
        expect(new Set(parallel).size).toBe(15);
        expect(Math.min(...parallel)).toBe(3);
        expect(Math.max(...parallel)).toBe(17);
      });
    });

    describe('purchasing', () => {
      const supplier = (over: Partial<SupplierRecord> = {}): SupplierRecord => ({
        id: randomUUID(), branchId: env.branchA, name: 'Lucky Traders', phone: '0321-1234567', address: 'Jodia Bazar', createdAt: now, ...over,
      });
      const purchaseOf = (supplierId: string, over: Partial<PurchaseRecord> = {}): PurchaseRecord => ({
        id: randomUUID(), branchId: env.branchA, purchaseNo: 'PUR-000001', clientId: `p-${randomUUID()}`, supplierId, userId: env.userId, createdAt: now,
        lines: [], subtotal: 0, discount: 0, total: 0, paid: 0, credit: 0, ...over,
      });

      it('round-trips a supplier, finds it by id and by name (any capitals), per branch', async () => {
        const s = supplier();
        await use((r) => r.purchasing.insertSupplier(s));
        expect(await use((r) => r.purchasing.findSupplier(env.branchA, s.id))).toEqual(s);
        expect(await use((r) => r.purchasing.findSupplier(env.branchB, s.id))).toBeUndefined();
        expect(await use((r) => r.purchasing.findSupplierByName(env.branchA, 'LUCKY traders'))).toEqual(s);
        expect(await use((r) => r.purchasing.findSupplierByName(env.branchB, 'Lucky Traders'))).toBeUndefined();
        expect(await use((r) => r.purchasing.findSupplierForUpdate(env.branchA, s.id))).toEqual(s);
      });

      it('a supplier without phone and address round-trips without them', async () => {
        const s = supplier({ name: 'Ali Brothers' });
        delete s.phone;
        delete s.address;
        await use((r) => r.purchasing.insertSupplier(s));
        expect(await use((r) => r.purchasing.findSupplier(env.branchA, s.id))).toEqual(s);
      });

      it('refuses the same supplier name twice in a branch (capitals ignored), allows another branch', async () => {
        await use((r) => r.purchasing.insertSupplier(supplier()));
        await expect(use((r) => r.purchasing.insertSupplier(supplier({ name: 'lucky traders' })))).rejects.toMatchObject({ name: 'UniqueViolationError', constraint: 'suppliers_branch_name_uq' });
        await expect(use((r) => r.purchasing.insertSupplier(supplier({ branchId: env.branchB })))).resolves.toBeUndefined();
        expect(await use((r) => r.purchasing.listSuppliers(env.branchA))).toHaveLength(1);
      });

      it('keeps the supplier statement in order, with negative payments', async () => {
        const s = supplier();
        await use((r) => r.purchasing.insertSupplier(s));
        const e = (over: object) => ({ id: randomUUID(), branchId: env.branchA, supplierId: s.id, createdAt: now, ...over }) as never;
        await use(async (r) => {
          await r.purchasing.insertSupplierLedger(e({ type: 'PURCHASE', amount: 140_000 }));
          await r.purchasing.insertSupplierLedger(e({ type: 'PAYMENT', amount: -40_000, method: 'EASYPAISA', note: 'pehli qist' }));
        });
        const ledger = await use((r) => r.purchasing.listSupplierLedger(env.branchA, s.id));
        expect(ledger.map((x) => [x.type, x.amount, x.method, x.note])).toEqual([['PURCHASE', 140_000, undefined, undefined], ['PAYMENT', -40_000, 'EASYPAISA', 'pehli qist']]);
        expect(await use((r) => r.purchasing.listSupplierLedger(env.branchB, s.id))).toEqual([]);
      });

      it('round-trips a purchase with its lines, decimals and optional fields', async () => {
        const s = supplier();
        const p = product();
        await use(async (r) => {
          await r.purchasing.insertSupplier(s);
          await r.products.insertProduct(p);
        });
        const purchase = purchaseOf(s.id, {
          supplierInvoiceNo: 'LT-4471', note: 'gaari subah aayi', paymentMethod: 'JAZZCASH',
          lines: [{ productId: p.id, name: p.name, quantity: 25.5, unitCost: 29_200, gross: 744_600, discountShare: 600, net: 744_000 }],
          subtotal: 744_600, discount: 600, total: 744_000, paid: 100_000, credit: 644_000,
        });
        await use((r) => r.purchasing.insertPurchase(purchase));
        expect(await use((r) => r.purchasing.findPurchase(env.branchA, purchase.id))).toEqual(purchase);
        expect(await use((r) => r.purchasing.findPurchase(env.branchB, purchase.id))).toBeUndefined();
        expect(await use((r) => r.purchasing.findPurchaseByClientId(env.branchA, purchase.clientId))).toEqual(purchase);
        expect(await use((r) => r.purchasing.findPurchaseByClientId(env.branchB, purchase.clientId))).toBeUndefined();
      });

      it('lists purchases newest first, all or for one supplier', async () => {
        const a = supplier();
        const b = supplier({ name: 'Ali Brothers' });
        await use(async (r) => {
          await r.purchasing.insertSupplier(a);
          await r.purchasing.insertSupplier(b);
          await r.purchasing.insertPurchase(purchaseOf(a.id, { purchaseNo: 'PUR-000001' }));
          await r.purchasing.insertPurchase(purchaseOf(b.id, { purchaseNo: 'PUR-000002' }));
          await r.purchasing.insertPurchase(purchaseOf(a.id, { purchaseNo: 'PUR-000003' }));
        });
        expect((await use((r) => r.purchasing.listPurchases(env.branchA))).map((x) => x.purchaseNo)).toEqual(['PUR-000003', 'PUR-000002', 'PUR-000001']);
        expect((await use((r) => r.purchasing.listPurchases(env.branchA, a.id))).map((x) => x.purchaseNo)).toEqual(['PUR-000003', 'PUR-000001']);
        expect(await use((r) => r.purchasing.listPurchases(env.branchB))).toEqual([]);
      });

      it('refuses the same client id twice and the same purchase number twice in a branch', async () => {
        const s = supplier();
        await use((r) => r.purchasing.insertSupplier(s));
        await use((r) => r.purchasing.insertPurchase(purchaseOf(s.id, { clientId: 'dev-1' })));
        await expect(use((r) => r.purchasing.insertPurchase(purchaseOf(s.id, { clientId: 'dev-1', purchaseNo: 'PUR-000002' })))).rejects.toMatchObject({ name: 'UniqueViolationError', constraint: 'purchases_branch_client_uq' });
        await expect(use((r) => r.purchasing.insertPurchase(purchaseOf(s.id, { purchaseNo: 'PUR-000001' })))).rejects.toMatchObject({ name: 'UniqueViolationError', constraint: 'purchases_branch_no_uq' });
      });

      describe('returns to the supplier', () => {
        const setup = async () => {
          const s = supplier();
          const p = product();
          const purchase = purchaseOf(s.id, {
            lines: [{ productId: p.id, name: p.name, quantity: 25.5, unitCost: 29_200, gross: 744_600, discountShare: 600, net: 744_000 }],
            subtotal: 744_600, discount: 600, total: 744_000,
          });
          await use(async (r) => {
            await r.purchasing.insertSupplier(s);
            await r.products.insertProduct(p);
            await r.purchasing.insertPurchase(purchase);
          });
          return { s, p, purchase };
        };
        const returnOf = (purchase: PurchaseRecord, over: Partial<PurchaseReturnRecord> = {}): PurchaseReturnRecord => ({
          id: randomUUID(), branchId: env.branchA, purchaseId: purchase.id, returnNo: `${purchase.purchaseNo}-R1`, clientId: `r-${randomUUID()}`, userId: env.userId, createdAt: now,
          lines: [{ lineNo: 1, productId: purchase.lines[0]!.productId, name: purchase.lines[0]!.name, quantity: 2.5, credit: 72_941 }],
          creditTotal: 72_941, refundReceived: 0, ...over,
        });

        it('round-trips a return with its lines, decimals and optional fields', async () => {
          const { purchase } = await setup();
          const plain = returnOf(purchase);
          const full = returnOf(purchase, { returnNo: 'PUR-000001-R2', reason: 'Expired', refundReceived: 20_000, refundMethod: 'EASYPAISA' });
          await use(async (r) => {
            await r.purchasing.insertPurchaseReturn(plain);
            await r.purchasing.insertPurchaseReturn(full);
          });
          expect(await use((r) => r.purchasing.findPurchaseReturnByClientId(env.branchA, plain.clientId))).toEqual(plain);
          expect(await use((r) => r.purchasing.findPurchaseReturnByClientId(env.branchB, plain.clientId))).toBeUndefined();
          expect(await use((r) => r.purchasing.listPurchaseReturns(env.branchA, purchase.id))).toEqual([plain, full]);
          expect(await use((r) => r.purchasing.listPurchaseReturns(env.branchB, purchase.id))).toEqual([]);
        });

        it('refuses the same client id twice and the same return number twice for a purchase', async () => {
          const { purchase } = await setup();
          await use((r) => r.purchasing.insertPurchaseReturn(returnOf(purchase, { clientId: 'dev-1' })));
          await expect(use((r) => r.purchasing.insertPurchaseReturn(returnOf(purchase, { clientId: 'dev-1', returnNo: 'PUR-000001-R2' })))).rejects.toMatchObject({ name: 'UniqueViolationError', constraint: 'purchase_returns_branch_client_uq' });
          await expect(use((r) => r.purchasing.insertPurchaseReturn(returnOf(purchase)))).rejects.toMatchObject({ name: 'UniqueViolationError', constraint: 'purchase_returns_purchase_no_uq' });
        });

        it('finds a purchase for update only in its own branch', async () => {
          const { purchase } = await setup();
          expect((await use((r) => r.purchasing.findPurchaseForUpdate(env.branchA, purchase.id)))?.id).toBe(purchase.id);
          expect(await use((r) => r.purchasing.findPurchaseForUpdate(env.branchB, purchase.id))).toBeUndefined();
        });

        it('accepts the new supplier statement kinds RETURN and REFUND', async () => {
          const { s, purchase } = await setup();
          const e = (over: object) => ({ id: randomUUID(), branchId: env.branchA, supplierId: s.id, purchaseId: purchase.id, createdAt: now, ...over }) as never;
          await use(async (r) => {
            await r.purchasing.insertSupplierLedger(e({ type: 'RETURN', amount: -72_941 }));
            await r.purchasing.insertSupplierLedger(e({ type: 'REFUND', amount: 20_000, method: 'CASH' }));
          });
          expect((await use((r) => r.purchasing.listSupplierLedger(env.branchA, s.id))).map((x) => [x.type, x.amount])).toEqual([['RETURN', -72_941], ['REFUND', 20_000]]);
        });
      });

      it('hands out purchase numbers 1, 2, 3 per branch, never repeating even in parallel', async () => {
        expect(await use((r) => r.purchasing.nextPurchaseNo(env.branchA))).toBe(1);
        expect(await use((r) => r.purchasing.nextPurchaseNo(env.branchA))).toBe(2);
        expect(await use((r) => r.purchasing.nextPurchaseNo(env.branchB))).toBe(1);
        const parallel = await Promise.all(Array.from({ length: 15 }, () => use((r) => r.purchasing.nextPurchaseNo(env.branchA))));
        expect(new Set(parallel).size).toBe(15);
        expect(Math.min(...parallel)).toBe(3);
      });
    });

    describe('balances for reports', () => {
      it('sums each customer\'s ledger, only in their own branch', async () => {
        const [a, b] = [randomUUID(), randomUUID()];
        await use((r) => r.customers.insertCustomer(customer({ id: a })));
        await use((r) => r.customers.insertCustomer(customer({ id: b, phone: '0300-2222222' })));
        const row = (customerId: string, type: 'SALE' | 'PAYMENT', amount: number, branchId = env.branchA) => ({ id: randomUUID(), branchId, customerId, type, amount, createdAt: now });
        for (const e of [row(a, 'SALE', 30_000), row(a, 'PAYMENT', -10_000), row(b, 'SALE', 5_000)]) await use((r) => r.customers.insertLedger(e));
        const balances = await use((r) => r.customers.listBalances(env.branchA));
        expect(balances.sort((x, y) => x.balance - y.balance)).toEqual([{ customerId: b, balance: 5_000 }, { customerId: a, balance: 20_000 }]);
        expect(await use((r) => r.customers.listBalances(env.branchB))).toEqual([]);
      });

      it('sums each supplier\'s statement; a return can take it below zero', async () => {
        const [x, y] = [randomUUID(), randomUUID()];
        for (const [id, name] of [[x, 'Lucky'], [y, 'Kisan']] as const) await use((r) => r.purchasing.insertSupplier({ id, branchId: env.branchA, name, createdAt: now }));
        const row = (supplierId: string, type: 'PURCHASE' | 'PAYMENT' | 'RETURN', amount: number) => ({ id: randomUUID(), branchId: env.branchA, supplierId, type, amount, createdAt: now });
        for (const e of [row(x, 'PURCHASE', 90_000), row(x, 'PAYMENT', -40_000), row(y, 'PURCHASE', 10_000), row(y, 'RETURN', -12_000)]) await use((r) => r.purchasing.insertSupplierLedger(e));
        const balances = await use((r) => r.purchasing.listPayables(env.branchA));
        expect(balances.sort((p, q) => p.balance - q.balance)).toEqual([{ supplierId: y, balance: -2_000 }, { supplierId: x, balance: 50_000 }]);
        expect(await use((r) => r.purchasing.listPayables(env.branchB))).toEqual([]);
      });
    });

    describe('change journal (offline sync)', () => {
      const seen = (branch = env.branchA, since = 0) => use((r) => r.sync.changedSince(branch, since));

      it('every change to a product or customer is written down, each thing once, oldest change first', async () => {
        const p = product();
        const c = customer();
        await use((r) => r.products.insertProduct(p));
        await use((r) => r.customers.insertCustomer(c));
        await use((r) => r.products.insertMovement({ id: randomUUID(), branchId: env.branchA, productId: p.id, quantity: 5, kind: 'PURCHASE', createdAt: now }));
        await use((r) => r.customers.insertLedger({ id: randomUUID(), branchId: env.branchA, customerId: c.id, type: 'SALE', amount: 5_000, createdAt: now }));
        await use((r) => r.customers.insertLoyalty({ id: randomUUID(), branchId: env.branchA, customerId: c.id, type: 'EARN', points: 5, createdAt: now }));
        await use((r) => r.products.updateProduct({ ...p, salePrice: 16_000 }));
        expect(await seen()).toEqual([
          { entity: 'PRODUCT', entityId: p.id },
          { entity: 'CUSTOMER', entityId: c.id },
        ]);
      });

      it('after a cursor it gives only the later changes, and each branch has its own', async () => {
        const p1 = product({ barcode: 'a' });
        await use((r) => r.products.insertProduct(p1));
        const cursor = await use((r) => r.sync.maxSeq(env.branchA));
        expect(cursor).toBeGreaterThan(0);
        const p2 = product({ barcode: 'b' });
        await use((r) => r.products.insertProduct(p2));
        await use((r) => r.products.insertProduct(product({ branchId: env.branchB, barcode: 'c' })));
        expect(await seen(env.branchA, cursor)).toEqual([{ entity: 'PRODUCT', entityId: p2.id }]);
        expect(await use((r) => r.sync.maxSeq(env.branchB))).toBeGreaterThan(0);
        expect(await seen(env.branchA, await use((r) => r.sync.maxSeq(env.branchA)))).toEqual([]);
      });

      it('an empty branch has nothing: newest is 0', async () => {
        expect(await use((r) => r.sync.maxSeq(env.branchB))).toBe(0);
        expect(await seen(env.branchB)).toEqual([]);
      });

      it('rows written a moment ago are fresh; with no settle time nothing is', async () => {
        await use((r) => r.products.insertProduct(product()));
        const max = await use((r) => r.sync.maxSeq(env.branchA));
        expect(await use((r) => r.sync.freshSeqs(env.branchA, 0, 10_000))).toEqual([max]);
        expect(await use((r) => r.sync.freshSeqs(env.branchA, max, 10_000))).toEqual([]);
        expect(await use((r) => r.sync.freshSeqs(env.branchB, 0, 10_000))).toEqual([]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(await use((r) => r.sync.freshSeqs(env.branchA, 0, 1))).toEqual([]);
      });

      it('a transaction that fails leaves nothing in the journal', async () => {
        await expect(
          use(async (r) => {
            await r.products.insertProduct(product());
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');
        expect(await seen()).toEqual([]);
      });
    });

    describe('udhaar payments with a clientId', () => {
      it('are found again by it, in their own branch only', async () => {
        const c = customer();
        await use((r) => r.customers.insertCustomer(c));
        const e = { id: randomUUID(), branchId: env.branchA, customerId: c.id, type: 'PAYMENT' as const, amount: -1_000, method: 'CASH' as const, clientId: 'p-1', createdAt: now };
        await use((r) => r.customers.insertLedger(e));
        expect(await use((r) => r.customers.findLedgerByClientId(env.branchA, 'p-1'))).toEqual(e);
        expect(await use((r) => r.customers.findLedgerByClientId(env.branchB, 'p-1'))).toBeUndefined();
        expect(await use((r) => r.customers.findLedgerByClientId(env.branchA, 'nope'))).toBeUndefined();
        expect((await use((r) => r.customers.listLedger(env.branchA, c.id)))[0]).toEqual(e);
      });

      it('cannot be entered twice, entries without a clientId can', async () => {
        const c = customer();
        await use((r) => r.customers.insertCustomer(c));
        const row = (clientId?: string) => ({ id: randomUUID(), branchId: env.branchA, customerId: c.id, type: 'PAYMENT' as const, amount: -1_000, ...(clientId && { clientId }), createdAt: now });
        await use((r) => r.customers.insertLedger(row('p-1')));
        await expect(use((r) => r.customers.insertLedger(row('p-1')))).rejects.toMatchObject({ name: 'UniqueViolationError', constraint: 'customer_ledger_client_uq' });
        await use((r) => r.customers.insertLedger(row()));
        await use((r) => r.customers.insertLedger(row()));
        expect(await use((r) => r.customers.listLedger(env.branchA, c.id))).toHaveLength(3);
      });
    });

    describe('cash book', () => {
      const entry = (over: Partial<CashEntryRecord> = {}): CashEntryRecord => ({
        id: randomUUID(), branchId: env.branchA, clientId: `e-${randomUUID()}`, kind: 'EXPENSE', amount: 5_000, method: 'CASH', category: 'Tea', userId: env.userId, createdAt: now, ...over,
      });
      const summary = {
        byMethod: Object.fromEntries(['CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER'].map((m) => [m, { in: 0, out: 0, net: 0 }])),
        totals: { sales: 0, saleRefunds: 0, customerPayments: 0, supplierPayments: 0, supplierRefunds: 0, expenses: 0, ownerIn: 0, ownerOut: 0 },
        openingCash: 0, cashIn: 0, cashOut: 0, expectedCash: 0,
      } as unknown as CashClosingRecord['summary'];
      const closing = (businessDate: string, over: Partial<CashClosingRecord> = {}): CashClosingRecord => ({
        id: randomUUID(), branchId: env.branchA, clientId: `c-${randomUUID()}`, businessDate, openingCash: 0, expectedCash: 1_000, countedCash: 900, variance: -100,
        status: 'SHORT', userId: env.userId, closedAt: now, summary, ...over,
      });

      it('stores an entry and finds it again by the client id, in its own branch only', async () => {
        const e = entry({ note: 'mehmaan' });
        await use((r) => r.cashbook.insertEntry(e));
        expect(await use((r) => r.cashbook.findEntryByClientId(env.branchA, e.clientId))).toEqual(e);
        expect(await use((r) => r.cashbook.findEntryByClientId(env.branchB, e.clientId))).toBeUndefined();
      });

      it('keeps optional fields absent, not null', async () => {
        const e = entry({ kind: 'CASH_IN' });
        delete e.category;
        await use((r) => r.cashbook.insertEntry(e));
        const stored = await use((r) => r.cashbook.findEntryByClientId(env.branchA, e.clientId));
        expect(stored).toEqual(e);
        expect('category' in stored!).toBe(false);
        expect('note' in stored!).toBe(false);
      });

      it('refuses the same client id twice in a branch, allows it in another', async () => {
        const e = entry();
        await use((r) => r.cashbook.insertEntry(e));
        await expect(use((r) => r.cashbook.insertEntry(entry({ clientId: e.clientId })))).rejects.toMatchObject({ constraint: 'cash_entries_branch_client_uq' });
        await use((r) => r.cashbook.insertEntry(entry({ clientId: e.clientId, branchId: env.branchB })));
      });

      it('lists entries inside a time window only, in the order they were written', async () => {
        const early = entry({ createdAt: '2026-11-01T08:00:00.000Z' });
        const late = entry({ createdAt: '2026-11-01T12:00:00.000Z' });
        const outside = entry({ createdAt: '2026-11-02T08:00:00.000Z' });
        const elsewhere = entry({ createdAt: '2026-11-01T09:00:00.000Z', branchId: env.branchB });
        for (const e of [early, late, outside, elsewhere]) await use((r) => r.cashbook.insertEntry(e));
        const found = await use((r) => r.cashbook.listEntriesBetween(env.branchA, '2026-11-01T08:00:00.000Z', '2026-11-02T08:00:00.000Z'));
        expect(found.map((x) => x.id)).toEqual([early.id, late.id]);
      });

      it('stores a closing with its figures; one closing per day and per client id', async () => {
        const c = closing('2026-11-01', { note: 'sab theek' });
        await use((r) => r.cashbook.insertClosing(c));
        expect(await use((r) => r.cashbook.findClosingByDate(env.branchA, '2026-11-01'))).toEqual(c);
        expect(await use((r) => r.cashbook.findClosingByClientId(env.branchA, c.clientId))).toEqual(c);
        await expect(use((r) => r.cashbook.insertClosing(closing('2026-11-01')))).rejects.toMatchObject({ constraint: 'cash_closings_branch_date_uq' });
        await expect(use((r) => r.cashbook.insertClosing(closing('2026-11-02', { clientId: c.clientId })))).rejects.toMatchObject({ constraint: 'cash_closings_branch_client_uq' });
        await use((r) => r.cashbook.insertClosing(closing('2026-11-01', { branchId: env.branchB })));
      });

      it('finds the closing before a day, from a day on, and lists them newest first', async () => {
        for (const d of ['2026-11-01', '2026-11-03', '2026-11-05']) await use((r) => r.cashbook.insertClosing(closing(d)));
        expect((await use((r) => r.cashbook.findLastClosingBefore(env.branchA, '2026-11-04')))?.businessDate).toBe('2026-11-03');
        expect((await use((r) => r.cashbook.findLastClosingBefore(env.branchA, '2026-11-01')))).toBeUndefined();
        expect((await use((r) => r.cashbook.findClosingFromDate(env.branchA, '2026-11-04')))?.businessDate).toBe('2026-11-05');
        expect((await use((r) => r.cashbook.findClosingFromDate(env.branchA, '2026-11-06')))).toBeUndefined();
        expect((await use((r) => r.cashbook.listClosings(env.branchA))).map((c) => c.businessDate)).toEqual(['2026-11-05', '2026-11-03', '2026-11-01']);
        expect(await use((r) => r.cashbook.listClosings(env.branchB))).toEqual([]);
      });

      it('lists bills, returns, udhaar payments and supplier money by time window', async () => {
        const customerId = randomUUID();
        await use((r) => r.customers.insertCustomer(customer({ id: customerId })));
        await use((r) => r.customers.insertLedger({ id: randomUUID(), branchId: env.branchA, customerId, type: 'PAYMENT', amount: -5_000, method: 'EASYPAISA', createdAt: '2026-11-01T09:00:00.000Z' }));
        await use((r) => r.customers.insertLedger({ id: randomUUID(), branchId: env.branchA, customerId, type: 'SALE', amount: 5_000, createdAt: '2026-11-01T09:00:00.000Z' }));
        await use((r) => r.customers.insertLedger({ id: randomUUID(), branchId: env.branchA, customerId, type: 'PAYMENT', amount: -7_000, method: 'CASH', createdAt: '2026-11-02T09:00:00.000Z' }));
        const pays = await use((r) => r.customers.listPaymentsBetween(env.branchA, '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z'));
        expect(pays.map((p) => [p.type, p.amount, p.method])).toEqual([['PAYMENT', -5_000, 'EASYPAISA']]);

        await use((r) => r.sales.insertSale(sale({ receiptNo: '000001', soldAt: '2026-11-01T09:00:00.000Z', payments: [{ method: 'CASH', amount: 100 }] })));
        await use((r) => r.sales.insertSale(sale({ receiptNo: '000002', soldAt: '2026-11-02T09:00:00.000Z' })));
        const bills = await use((r) => r.sales.listSalesBetween(env.branchA, '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z'));
        expect(bills.map((b) => [b.receiptNo, b.payments])).toEqual([['000001', [{ method: 'CASH', amount: 100 }]]]);
        expect(await use((r) => r.sales.listSalesBetween(env.branchB, '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z'))).toEqual([]);

        const supplierId = randomUUID();
        await use((r) => r.purchasing.insertSupplier({ id: supplierId, branchId: env.branchA, name: 'Lucky', createdAt: now }));
        const row = (type: 'PURCHASE' | 'PAYMENT' | 'RETURN' | 'REFUND', amount: number, createdAt: string, method?: 'CASH') => ({ id: randomUUID(), branchId: env.branchA, supplierId, type, amount, ...(method && { method }), createdAt });
        for (const e of [row('PURCHASE', 9_000, '2026-11-01T09:00:00.000Z'), row('PAYMENT', -4_000, '2026-11-01T10:00:00.000Z', 'CASH'), row('RETURN', -1_000, '2026-11-01T11:00:00.000Z'), row('REFUND', 500, '2026-11-01T12:00:00.000Z', 'CASH'), row('PAYMENT', -2_000, '2026-11-02T10:00:00.000Z', 'CASH')]) {
          await use((r) => r.purchasing.insertSupplierLedger(e));
        }
        const money = await use((r) => r.purchasing.listSupplierMoneyBetween(env.branchA, '2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z'));
        expect(money.map((m) => [m.type, m.amount, m.method])).toEqual([['PAYMENT', -4_000, 'CASH'], ['REFUND', 500, 'CASH']]);
      });
    });

    describe('settings', () => {
      it('has no loyalty settings until saved, then keeps the latest per branch', async () => {
        expect(await use((r) => r.settings.getLoyalty(env.branchA))).toBeUndefined();
        const cfg = { enabled: true, mode: 'MONTHLY' as const, minBillAmount: 1_000_000, unitAmount: 10_000, pointsPerUnit: 1, redeemValuePerPoint: 100 };
        await use((r) => r.settings.saveLoyalty(env.branchA, cfg));
        await use((r) => r.settings.saveLoyalty(env.branchA, { ...cfg, enabled: false }));
        expect(await use((r) => r.settings.getLoyalty(env.branchA))).toEqual({ ...cfg, enabled: false });
        expect(await use((r) => r.settings.getLoyalty(env.branchB))).toBeUndefined();
      });
    });

    describe('unit of work', () => {
      it('returns the value of the work', async () => {
        expect(await env.uow.run(async () => 42)).toBe(42);
      });

      it('undoes everything if the work fails half-way', async () => {
        const p = product();
        await expect(
          env.uow.run(async (r) => {
            await r.products.insertProduct(p);
            await r.sales.nextReceiptNo(env.branchA);
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');
        expect(await use((r) => r.products.findProduct(env.branchA, p.id))).toBeUndefined();
        expect(await use((r) => r.sales.nextReceiptNo(env.branchA))).toBe(1); // the number was not used up
      });

      it('UniqueViolationError is an Error with the constraint name', () => {
        const e = new UniqueViolationError('x_uq');
        expect(e).toBeInstanceOf(Error);
        expect(e.constraint).toBe('x_uq');
      });
    });
  });
}

suite('memory', async () => ({
  env: async () => {
    const store = createMemoryStore();
    const [branchA, branchB] = [randomUUID(), randomUUID()];
    const userId = randomUUID();
    await store.uow.run((r) => r.users.insert({ id: userId, branchId: branchA, name: 'Owner', identifier: 'owner@shop.pk', passwordHash: 'x', role: 'OWNER', isActive: true, failedAttempts: 0, createdAt: now }));
    return { uow: store.uow, branchA, branchB, userId };
  },
  done: async () => {},
}));

suite('postgres', async () => {
  const db: TestDatabase = await createTestDatabase();
  return {
    env: async () => {
      await db.reset();
      const [branchA, branchB, userId] = [randomUUID(), randomUUID(), randomUUID()];
      await db.store.pool.query(`INSERT INTO branches (id, name) VALUES ($1, 'Main'), ($2, 'Second')`, [branchA, branchB]);
      await db.store.uow.run((r) => r.users.insert({ id: userId, branchId: branchA, name: 'Owner', identifier: 'owner@shop.pk', passwordHash: 'x', role: 'OWNER', isActive: true, failedAttempts: 0, createdAt: now }));
      return { uow: db.store.uow, branchA, branchB, userId };
    },
    done: () => db.close(),
  };
});
