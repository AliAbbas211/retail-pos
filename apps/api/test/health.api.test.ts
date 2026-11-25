import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { createMemoryStore } from '../src/store';

const secret = 'test-secret-test-secret-test-secret';

describe('GET /health', () => {
  it('answers 200 without a login, so the host can check the app is alive', async () => {
    const app = buildApp({ uow: createMemoryStore().uow, jwtSecret: secret });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('answers 503 when the database check fails, without leaking the reason', async () => {
    const app = buildApp({
      uow: createMemoryStore().uow,
      jwtSecret: secret,
      healthCheck: async () => {
        throw new Error('password authentication failed for user "pos"');
      },
    });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'down' });
  });

  it('answers 200 when the database check passes', async () => {
    const app = buildApp({ uow: createMemoryStore().uow, jwtSecret: secret, healthCheck: async () => undefined });
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
  });
});
