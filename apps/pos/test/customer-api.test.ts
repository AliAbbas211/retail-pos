import { afterEach, describe, expect, it, vi } from 'vitest';
import { Api } from '../src/lib/customer/api';

function jsonResponse(body: unknown, status = 200) {
  return { status, ok: status >= 200 && status < 300, json: async () => body } as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Api.registerPushToken', () => {
  it('POSTs the token and platform to /customer/push-token with the bearer token', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 204, ok: true, json: async () => { throw new Error('no body'); } });
    vi.stubGlobal('fetch', fetchMock);

    const api = new Api('https://api.test', () => 'tok123');
    await api.registerPushToken('ExponentPushToken[abc]', 'android');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.test/customer/push-token');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok123');
    expect(JSON.parse(init.body as string)).toEqual({ token: 'ExponentPushToken[abc]', platform: 'android' });
  });

  it('surfaces a validation error from the server as an ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'VALIDATION_FAILED', details: ['TOKEN_REQUIRED'] }, 400)));
    const api = new Api('https://api.test', () => 'tok123');
    await expect(api.registerPushToken('', 'android')).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['TOKEN_REQUIRED'] });
  });
});
