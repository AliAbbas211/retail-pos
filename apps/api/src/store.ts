import type { CashbookRepository } from './cashbook/types';
import { InMemoryCashbookRepository } from './cashbook/in-memory';
import type { UserRepository } from './auth/types';
import { InMemoryUserRepository } from './auth/in-memory';
import type { CustomerRepository } from './customers/types';
import { InMemoryCustomerRepository } from './customers/in-memory';
import type { ProductRepository } from './products/types';
import { InMemoryProductRepository } from './products/in-memory';
import type { PurchasingRepository } from './purchasing/types';
import { InMemoryPurchasingRepository } from './purchasing/in-memory';
import type { SaleRepository } from './sales/types';
import { InMemorySaleRepository } from './sales/in-memory';
import type { JournalRepository } from './sync/types';
import { InMemoryJournalRepository } from './sync/in-memory';
import type { SettingsRepository } from './settings/types';
import { InMemorySettingsRepository } from './settings/in-memory';
import type { OrderRepository } from './orders/types';
import { InMemoryOrderRepository } from './orders/in-memory';
import type { CustomerAccountRepository } from './customer-auth/types';
import { InMemoryCustomerAccountRepository } from './customer-auth/in-memory';
import type { PushTokenRepository } from './push/types';
import { InMemoryPushTokenRepository } from './push/in-memory';

/** Thrown by a repository when a UNIQUE rule is broken. `constraint` names the rule. */
export class UniqueViolationError extends Error {
  constructor(public readonly constraint: string) {
    super(`unique violation: ${constraint}`);
    this.name = 'UniqueViolationError';
  }
}

export interface Repos {
  products: ProductRepository;
  users: UserRepository;
  customers: CustomerRepository;
  sales: SaleRepository;
  settings: SettingsRepository;
  purchasing: PurchasingRepository;
  cashbook: CashbookRepository;
  sync: JournalRepository;
  orders: OrderRepository;
  customerAccounts: CustomerAccountRepository;
  pushTokens: PushTokenRepository;
}

/**
 * Everything done inside `run` succeeds together or is undone together
 * (a database transaction in PostgreSQL).
 */
export interface UnitOfWork {
  run<T>(fn: (repos: Repos) => Promise<T>): Promise<T>;
}

export interface MemoryStore {
  uow: UnitOfWork;
  repos: Repos;
}

/** In-memory store for tests and local development. Rolls back on failure; not meant for parallel writers. */
/** `now` stamps the change journal (default: the real clock). Give tests the same clock their services use. */
export function createMemoryStore(options: { now?: () => Date } = {}): MemoryStore {
  const sync = new InMemoryJournalRepository(options.now);
  const products = new InMemoryProductRepository(sync);
  const users = new InMemoryUserRepository();
  const customers = new InMemoryCustomerRepository(sync);
  const sales = new InMemorySaleRepository();
  const settings = new InMemorySettingsRepository();
  const purchasing = new InMemoryPurchasingRepository();
  const cashbook = new InMemoryCashbookRepository();
  const orders = new InMemoryOrderRepository();
  const customerAccounts = new InMemoryCustomerAccountRepository();
  const pushTokens = new InMemoryPushTokenRepository();
  const repos: Repos = { products, users, customers, sales, settings, purchasing, cashbook, sync, orders, customerAccounts, pushTokens };
  const all = [products, users, customers, sales, settings, purchasing, cashbook, sync, orders, customerAccounts, pushTokens];

  const uow: UnitOfWork = {
    async run(fn) {
      const snapshots = all.map((r) => r.snapshot());
      try {
        return await fn(repos);
      } catch (err) {
        all.forEach((r, i) => r.restore(snapshots[i] as never));
        throw err;
      }
    },
  };
  return { uow, repos };
}
