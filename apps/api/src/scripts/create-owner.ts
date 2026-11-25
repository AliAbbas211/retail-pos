import { loadConfig } from '../config';
import { BootstrapError, createFirstOwner } from '../db/bootstrap';
import { runMigrations } from '../db/migrate';
import { createPgStore } from '../db/pg-store';

/**
 * One-time: creates the shop and its owner login in a new database.
 *   BRANCH_NAME="My Store" OWNER_NAME="Ali" OWNER_LOGIN="ali@shop.pk" OWNER_PASSWORD="..." npm run create-owner
 * The password comes from an environment variable so it does not stay in the command history of the arguments.
 */
async function main(): Promise<void> {
  const { DATABASE_URL, JWT_SECRET, BRANCH_NAME, OWNER_NAME, OWNER_LOGIN, OWNER_PASSWORD } = process.env;
  // Same checks as the server, so a typo in DATABASE_URL is reported clearly.
  const { databaseUrl } = loadConfig({ DATABASE_URL, JWT_SECRET: JWT_SECRET ?? 'x'.repeat(32) });

  if (!BRANCH_NAME || !OWNER_NAME || !OWNER_LOGIN || !OWNER_PASSWORD) {
    console.error('Set BRANCH_NAME, OWNER_NAME, OWNER_LOGIN and OWNER_PASSWORD, then run again.');
    process.exit(1);
  }

  const store = createPgStore(databaseUrl, { max: 2 });
  try {
    await runMigrations(store.pool);
    const { branchId } = await createFirstOwner(store.pool, store.uow, {
      branchName: BRANCH_NAME,
      name: OWNER_NAME,
      identifier: OWNER_LOGIN,
      password: OWNER_PASSWORD,
    });
    console.log(`Done. Shop "${BRANCH_NAME}" created (id ${branchId}). Owner login: ${OWNER_LOGIN.trim().toLowerCase()}`);
  } catch (err) {
    if (err instanceof BootstrapError && err.code === 'ALREADY_SET_UP') {
      console.error('This database already has users. Nothing changed.');
    } else {
      console.error('Could not create the owner:', err instanceof Error ? `${err.name}: ${err.message}` : err);
    }
    process.exitCode = 1;
  } finally {
    await store.close();
  }
}

void main();
