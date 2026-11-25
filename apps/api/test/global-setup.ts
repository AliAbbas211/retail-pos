import { spawn, type ChildProcess } from 'node:child_process';
import { chownSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GlobalSetupContext } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    pgUrl: string;
  }
}

const here = dirname(fileURLToPath(import.meta.url));
const NOBODY = 65534;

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

/** Starts one real PostgreSQL for the whole test run and hands its address to the tests. */
export default async function setup({ provide }: GlobalSetupContext): Promise<() => Promise<void>> {
  const dir = mkdtempSync(join(tmpdir(), 'retail-pos-pg-'));
  const port = await freePort();
  const asRoot = process.getuid?.() === 0;
  if (asRoot) chownSync(dir, NOBODY, NOBODY);

  const child: ChildProcess = spawn(process.execPath, [join(here, 'pg-server.mjs'), join(dir, 'data'), String(port)], {
    env: { ...process.env, HOME: dir },
    stdio: ['ignore', 'pipe', 'inherit'],
    ...(asRoot && { uid: NOBODY, gid: NOBODY }),
  });

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('PostgreSQL did not start in 60 seconds')), 60_000);
    child.stdout?.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('READY')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`PostgreSQL process exited early (code ${code})`));
    });
  });

  provide('pgUrl', `postgres://postgres:pw@127.0.0.1:${port}/postgres`);

  return async () => {
    await new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      child.kill('SIGTERM');
    });
    rmSync(dir, { recursive: true, force: true });
  };
}
