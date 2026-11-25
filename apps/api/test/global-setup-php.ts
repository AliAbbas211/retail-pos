import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { chownSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GlobalSetupContext } from 'vitest/node';
import type { PhpTarget } from './remote';

const phpDir = fileURLToPath(new URL('../../api-php/', import.meta.url));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(what: string, check: () => Promise<boolean> | boolean, seconds = 60): Promise<void> {
  for (let i = 0; i < seconds * 4; i++) {
    try {
      if (await check()) return;
    } catch {
      /* not ready yet */
    }
    await sleep(250);
  }
  throw new Error(`${what} did not start in ${seconds} seconds`);
}

/**
 * Starts a throwaway MariaDB (a MySQL-compatible server) and the PHP backend on top of it
 * (PHP's built-in web server with several workers), then hands the address to the tests.
 */
export default async function setup({ provide }: GlobalSetupContext): Promise<() => Promise<void>> {
  const asRoot = process.getuid?.() === 0;
  const uid = asRoot ? Number(execFileSync('id', ['-u', 'mysql']).toString()) : undefined;
  const gid = asRoot ? Number(execFileSync('id', ['-g', 'mysql']).toString()) : undefined;
  const owner = asRoot ? { uid, gid } : {};

  const dir = mkdtempSync(join(tmpdir(), 'retail-pos-mysql-'));
  if (asRoot) chownSync(dir, uid!, gid!);
  const dbPort = await freePort();

  execFileSync('mariadb-install-db', ['--no-defaults', `--datadir=${dir}/data`, '--auth-root-authentication-method=normal', '--skip-test-db', ...(asRoot ? ['--user=mysql'] : [])], { stdio: 'ignore' });
  const db: ChildProcess = spawn(
    'mariadbd',
    ['--no-defaults', `--datadir=${dir}/data`, `--socket=${dir}/sock`, `--port=${dbPort}`, '--bind-address=127.0.0.1', `--pid-file=${dir}/pid`, '--skip-name-resolve',
      '--innodb-flush-log-at-trx-commit=0', '--innodb-buffer-pool-size=64M', '--max-connections=200', '--character-set-server=utf8mb4', '--collation-server=utf8mb4_unicode_ci'],
    { stdio: 'ignore', ...owner },
  );
  await waitFor('MariaDB', () => {
    execFileSync('mariadb', ['--no-defaults', '-uroot', `-S${dir}/sock`, '-e', 'CREATE DATABASE IF NOT EXISTS pos_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'], { stdio: 'ignore' });
    return true;
  });

  const env: Record<string, string> = { DB_HOST: '127.0.0.1', DB_PORT: String(dbPort), DB_NAME: 'pos_test', DB_USER: 'root', DB_PASS: '', JWT_SECRET: 'test-secret-test-secret-test-secret' };
  execFileSync('php', [`${phpDir}bin/migrate.php`], { env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'] });

  const webPort = await freePort();
  const web: ChildProcess = spawn('php', ['-S', `127.0.0.1:${webPort}`, '-t', `${phpDir}public`, `${phpDir}public/index.php`], {
    env: { ...process.env, ...env, PHP_CLI_SERVER_WORKERS: '8' },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  const baseUrl = `http://127.0.0.1:${webPort}`;
  await waitFor('the PHP server', async () => (await fetch(`${baseUrl}/health`)).status === 200);

  provide('phpTarget', { baseUrl, env } satisfies PhpTarget);

  return async () => {
    web.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      db.once('exit', () => resolve());
      db.kill('SIGTERM');
    });
    rmSync(dir, { recursive: true, force: true });
  };
}
