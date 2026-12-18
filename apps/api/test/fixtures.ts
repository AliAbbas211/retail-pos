import { rs } from '@retail-pos/core';
import { CashbookService } from '../src/cashbook/service';
import { CustomerService } from '../src/customers/service';
import { ReportsService } from '../src/reports/service';
import { ProductService } from '../src/products/service';
import { PurchasingService } from '../src/purchasing/service';
import { ReturnsService } from '../src/sales/returns';
import { SalesService, type Staff } from '../src/sales/service';
import { OrderService } from '../src/orders/service';
import { CustomerAuthService } from '../src/customer-auth/service';
import { PushService, type PushMessage } from '../src/push/service';
import { createMemoryStore } from '../src/store';
import { SyncService } from '../src/sync/service';
import { SettingsService } from '../src/settings/service';

export const BRANCH = 'branch-1';

export const owner: Staff = { id: 'u-owner', branchId: BRANCH, role: 'OWNER' };
export const manager: Staff = { id: 'u-manager', branchId: BRANCH, role: 'MANAGER' };
export const cashier = (maxDiscountPercent?: number): Staff => ({
  id: 'u-cashier',
  branchId: BRANCH,
  role: 'CASHIER',
  ...(maxDiscountPercent !== undefined && { maxDiscountPercent }),
});

export async function makeWorld(start = new Date('2026-11-01T10:00:00Z')) {
  const clock = { now: start };
  const now = () => clock.now;

  const store = createMemoryStore({ now });

  const products = new ProductService(store.uow);
  const customers = new CustomerService(store.uow, now);
  const settings = new SettingsService(store.uow);
  const sales = new SalesService(store.uow, now);
  const returns = new ReturnsService(store.uow, now);
  const purchasing = new PurchasingService(store.uow, now);
  const cashbook = new CashbookService(store.uow, now);
  const reports = new ReportsService(store.uow, now);
  // A fake sender that just records what would have been sent, so tests can assert on it directly
  // instead of hitting Expo's real push API.
  const sentPushes: Array<{ tokens: string[] } & PushMessage> = [];
  const push = new PushService(store.uow, { send: async (tokens, message) => void sentPushes.push({ tokens, ...message }) });
  const orders = new OrderService(store.uow, now, sales, push);
  const customerAuth = new CustomerAuthService(store.uow, now);
  const sync = new SyncService({ uow: store.uow, products, customers, sales, returns, cashbook, settings, now });

  const tapal = await products.createProduct(BRANCH, {
    name: 'Tapal Danedar 100gm', barcode: '8961001234567', unit: 'PACK', costPrice: rs(138), salePrice: rs(150), openingStock: 48,
  });
  const daal = await products.createProduct(BRANCH, {
    name: 'Daal Masoor 1kg', barcode: '8961009999991', unit: 'KG', costPrice: rs(290), salePrice: rs(320), openingStock: 20,
  });
  const pump = await products.createProduct(BRANCH, {
    name: 'Water Pump 1HP', unit: 'PIECE', costPrice: rs(10_000), salePrice: rs(12_000), openingStock: 5,
  });
  const cheeni = await products.createProduct(BRANCH, {
    name: 'Cheeni 1kg', barcode: '8961007777771', unit: 'PACK', costPrice: rs(150), salePrice: rs(165), openingStock: 50,
    purchaseLimit: { quantity: 5, period: 'PER_ORDER' },
  });
  const ghee = await products.createProduct(BRANCH, {
    name: 'Ghee 1kg', barcode: '8961006666661', unit: 'PACK', costPrice: rs(500), salePrice: rs(560), openingStock: 50,
    purchaseLimit: { quantity: 5, period: 'PER_DAY' },
  });
  const kamran = await customers.createCustomer(BRANCH, { name: 'Kamran Traders', phone: '0300-1111111' });

  return { clock, products, customers, settings, sales, returns, purchasing, cashbook, reports, orders, push, sentPushes, customerAuth, sync, store, tapal, daal, pump, cheeni, ghee, kamran };
}

export const cash = (amount: number) => [{ method: 'CASH' as const, amount }];
