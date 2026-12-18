import pg from 'pg';
import type { Repos, UnitOfWork } from '../store';
import {
  PgCashbookRepository,
  PgCustomerAccountRepository,
  PgCustomerRepository,
  PgJournalRepository,
  PgOrderRepository,
  PgProductRepository,
  PgPurchasingRepository,
  PgPushTokenRepository,
  PgSaleRepository,
  PgSettingsRepository,
  PgUserRepository,
  type Queryable,
} from './pg-repos';

// PostgreSQL sends bigint and numeric as text; money and quantities fit safely in a JS number.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));
// A `date` column is a calendar day, not an instant: keep it as the text YYYY-MM-DD.
pg.types.setTypeParser(1082, (v) => v);

export interface PgStore {
  uow: UnitOfWork;
  pool: pg.Pool;
  close(): Promise<void>;
}

const reposOn = (q: Queryable): Repos => ({
  products: new PgProductRepository(q),
  users: new PgUserRepository(q),
  customers: new PgCustomerRepository(q),
  sales: new PgSaleRepository(q),
  settings: new PgSettingsRepository(q),
  purchasing: new PgPurchasingRepository(q),
  cashbook: new PgCashbookRepository(q),
  sync: new PgJournalRepository(q),
  orders: new PgOrderRepository(q),
  customerAccounts: new PgCustomerAccountRepository(q),
  pushTokens: new PgPushTokenRepository(q),
});

export function createPgStore(connectionString: string, options: { max?: number } = {}): PgStore {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10 });

  const uow: UnitOfWork = {
    async run(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(reposOn(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
  };

  return { uow, pool, close: () => pool.end() };
}
