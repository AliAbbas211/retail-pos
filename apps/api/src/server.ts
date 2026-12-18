import { buildApp } from './app';
import { loadConfig, ConfigError } from './config';
import { runMigrations } from './db/migrate';
import { createPgStore } from './db/pg-store';
import { ExpoPushSender } from './push/expo-sender';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const store = createPgStore(config.databaseUrl);

  // The tables are created or updated here on every start; migrations that already ran are skipped.
  const applied = await runMigrations(store.pool);
  console.log(applied.length > 0 ? `database updated: ${applied.join(', ')}` : 'database is up to date');

  const app = buildApp({
    uow: store.uow,
    jwtSecret: config.jwtSecret,
    allowedOrigins: config.allowedOrigins,
    pushSender: new ExpoPushSender(),
    logger: true,
    healthCheck: async () => {
      await store.pool.query('SELECT 1');
    },
  });

  const stop = async (signal: string) => {
    app.log.info(`${signal} received, shutting down`);
    await app.close();
    await store.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));

  await app.listen({ port: config.port, host: config.host });
}

main().catch((err: unknown) => {
  console.error(err instanceof ConfigError ? err.message : err);
  process.exit(1);
});
