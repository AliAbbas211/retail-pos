import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { inject } from 'vitest';
import { createPgStore, type PgStore } from '../src/db/pg-store';
import { runMigrations } from '../src/db/migrate';

export interface TestDatabase {
  store: PgStore;
  /** Empty every table (keeps the schema) so each test starts clean. */
  reset(): Promise<void>;
  close(): Promise<void>;
}

/** A fresh database with all migrations applied, on the shared test PostgreSQL. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const adminUrl = inject('pgUrl');
  const name = `t_${randomUUID().replace(/-/g, '')}`;

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();

  const url = adminUrl.replace(/\/postgres$/, `/${name}`);
  const store = createPgStore(url);
  await runMigrations(store.pool);

  return {
    store,
    async reset() {
      const { rows } = await store.pool.query<{ tablename: string }>(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'`,
      );
      if (rows.length > 0) {
        await store.pool.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
      }
    },
    async close() {
      await store.close();
      const a = new pg.Client({ connectionString: adminUrl });
      await a.connect();
      await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await a.end();
    },
  };
}
