import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';

/**
 * Lets the same HTTP tests run against ANY backend over real HTTP (the PHP/MySQL one included).
 * It offers the small part of Fastify's `app.inject` that the tests use.
 */
export interface RemoteResponse {
  statusCode: number;
  body: string;
  /** The answer exactly as sent (for pictures, which are not text). */
  rawPayload: Buffer;
  json(): any;
  headers: Record<string, string>;
}

export interface InjectOptions {
  method: string;
  url: string;
  headers?: Record<string, string>;
  payload?: unknown;
}

export function remoteApp(baseUrl: string): Pick<FastifyInstance, 'ready'> & { inject(o: InjectOptions): Promise<RemoteResponse> } {
  return {
    ready: (async () => undefined) as never,
    async inject({ method, url, headers = {}, payload }) {
      const hasBody = payload !== undefined;
      const res = await fetch(baseUrl + url, {
        method,
        headers: { ...(hasBody && { 'content-type': 'application/json' }), ...headers },
        ...(hasBody && { body: JSON.stringify(payload) }),
      });
      const rawPayload = Buffer.from(await res.arrayBuffer());
      const body = rawPayload.toString('utf8');
      return {
        statusCode: res.status,
        body,
        rawPayload,
        headers: Object.fromEntries(res.headers.entries()),
        json: () => JSON.parse(body),
      };
    },
  };
}

export interface PhpTarget {
  baseUrl: string;
  /** Database settings for the PHP scripts, e.g. DB_HOST, DB_NAME. */
  env: Record<string, string>;
}

const phpDir = fileURLToPath(new URL('../../api-php/', import.meta.url));

/** Empties the PHP backend's database and creates the same shops and staff the in-process tests use. */
export function seedPhp(target: PhpTarget, seed: { branches: string[]; users: Array<{ branchId: string; name: string; identifier: string; password: string; role: string }> }): void {
  execFileSync('php', [`${phpDir}bin/seed-test.php`], {
    env: { ...process.env, ...target.env },
    input: JSON.stringify(seed),
    stdio: ['pipe', 'pipe', 'inherit'],
  });
}
