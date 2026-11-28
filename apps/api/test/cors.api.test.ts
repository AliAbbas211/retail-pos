import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { makeWorld } from './fixtures';

async function buildTestApp(allowedOrigins: string[] = []) {
  const w = await makeWorld();
  return buildApp({ uow: w.store.uow, jwtSecret: 'x'.repeat(32), allowedOrigins });
}

describe('CORS', () => {
  it('reflects a same-origin call with no configuration needed', async () => {
    const app = await buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/health', headers: { origin: 'https://shop.pk', host: 'shop.pk' } });
    expect(res.headers['access-control-allow-origin']).toBe('https://shop.pk');
  });

  it('refuses a cross-origin call that is not allow-listed', async () => {
    const app = await buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/health', headers: { origin: 'https://evil.example', host: 'shop.pk' } });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('reflects an explicitly allow-listed origin even from a different host', async () => {
    const app = await buildTestApp(['https://admin.elsewhere.com']);
    const res = await app.inject({ method: 'GET', url: '/health', headers: { origin: 'https://admin.elsewhere.com', host: 'api.shop.pk' } });
    expect(res.headers['access-control-allow-origin']).toBe('https://admin.elsewhere.com');
  });

  it('answers an OPTIONS preflight with 204 and the allow headers, without hitting a route', async () => {
    const app = await buildTestApp();
    const res = await app.inject({ method: 'OPTIONS', url: '/health', headers: { origin: 'https://shop.pk', host: 'shop.pk' } });
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-methods']).toContain('POST');
  });

  it('sends no CORS header at all when there is no Origin header (a normal mobile-app or server call)', async () => {
    const app = await buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
