import { describe, expect, it } from 'vitest';
import { HttpTransport, TransportError } from '../src';

interface Call {
  url: string;
  init: { method?: string; headers?: Record<string, string>; body?: string };
}
function fakeFetch(reply: (c: Call) => { status: number; body?: unknown } | Error) {
  const calls: Call[] = [];
  const fn = async (url: string, init: Call['init']) => {
    const c = { url, init };
    calls.push(c);
    const r = reply(c);
    if (r instanceof Error) throw r;
    return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.body ?? {}, text: async () => JSON.stringify(r.body ?? {}) };
  };
  return { fn: fn as never, calls };
}
const make = (f: ReturnType<typeof fakeFetch>, token: string | undefined = 'tok') => new HttpTransport({ baseUrl: 'https://shop.example/api/', getToken: () => token, fetch: f.fn, timeoutMs: 50 });
const kind = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof TransportError ? e.kind : `other:${String(e)}`;
  }
  return 'none';
};

describe('HttpTransport and the platform fetch', () => {
  it('calls the global fetch the way browsers insist on (not as a method of the transport)', async () => {
    const saved = globalThis.fetch;
    let seenThis: unknown = 'unset';
    globalThis.fetch = function (this: unknown) {
      seenThis = this;
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return Promise.resolve({ status: 200, ok: true, json: async () => ({ cursor: '1', full: true }) } as Response);
    } as typeof fetch;
    try {
      const t = new HttpTransport({ baseUrl: 'https://shop.test', getToken: () => 'tok' });
      await expect(t.pull()).resolves.toMatchObject({ cursor: '1' });
      expect(seenThis === undefined || seenThis === globalThis).toBe(true);
    } finally {
      globalThis.fetch = saved;
    }
  });
});

describe('HttpTransport', () => {
  it('pushes to /sync/push with the token and the ops', async () => {
    const f = fakeFetch(() => ({ status: 200, body: { results: [], serverTime: 't' } }));
    const r = await make(f).push([{ type: 'SALE', clientId: 'b1', payload: {} }]);
    expect(r.serverTime).toBe('t');
    expect(f.calls[0]).toMatchObject({ url: 'https://shop.example/api/sync/push', init: { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' } } });
    expect(JSON.parse(f.calls[0]!.init.body!)).toEqual({ ops: [{ type: 'SALE', clientId: 'b1', payload: {} }] });
  });

  it('pulls with the cursor in the query (and none the first time)', async () => {
    const f = fakeFetch(() => ({ status: 200, body: { cursor: '1', full: true } }));
    await make(f).pull();
    await make(f).pull('12');
    expect(f.calls[0]?.url).toBe('https://shop.example/api/sync/pull');
    expect(f.calls[1]?.url).toBe('https://shop.example/api/sync/pull?since=12');
    expect(f.calls[0]?.init.method).toBe('GET');
  });

  it('401 and 403 mean the login is no good', async () => {
    expect(await kind(make(fakeFetch(() => ({ status: 401 }))).push([]))).toBe('AUTH');
    expect(await kind(make(fakeFetch(() => ({ status: 403 }))).pull())).toBe('AUTH');
  });

  it('no token at all is an AUTH problem without even trying', async () => {
    const f = fakeFetch(() => ({ status: 200 }));
    expect(await kind(make(f, '').pull())).toBe('AUTH');
    expect(f.calls).toEqual([]);
  });

  it('CURSOR_INVALID is told apart from other 400s', async () => {
    expect(await kind(make(fakeFetch(() => ({ status: 400, body: { error: 'CURSOR_INVALID' } }))).pull('9'))).toBe('CURSOR_INVALID');
    expect(await kind(make(fakeFetch(() => ({ status: 400, body: { error: 'VALIDATION_FAILED' } }))).push([]))).toBe('BAD_REQUEST');
    expect(await kind(make(fakeFetch(() => ({ status: 413 }))).push([]))).toBe('BAD_REQUEST');
  });

  it('5xx and strange answers are server problems', async () => {
    expect(await kind(make(fakeFetch(() => ({ status: 500 }))).pull())).toBe('SERVER');
    expect(await kind(make(fakeFetch(() => ({ status: 502 }))).pull())).toBe('SERVER');
    expect(await kind(make(fakeFetch(() => ({ status: 200, body: { nothing: true } }))).push([]))).toBe('SERVER');
  });

  it('no connection and a timeout are NETWORK', async () => {
    expect(await kind(make(fakeFetch(() => new TypeError('Network request failed'))).pull())).toBe('NETWORK');
    const slow = { fn: (() => new Promise(() => {})) as never, calls: [] };
    expect(await kind(make(slow).pull())).toBe('NETWORK');
  });
});

describe('HttpTransport.request (for calls other than sync)', () => {
  it('sends a POST with the token and a JSON body and returns the answer', async () => {
    const f = fakeFetch(() => ({ status: 201, body: { id: 'x' } }));
    const out = await make(f).request('POST', '/products', { name: 'Tea' });
    expect(out).toEqual({ id: 'x' });
    expect(f.calls[0]?.url).toBe('https://shop.example/api/products');
    expect(f.calls[0]?.init.method).toBe('POST');
    expect(f.calls[0]?.init.headers).toMatchObject({ authorization: 'Bearer tok', 'content-type': 'application/json' });
    expect(JSON.parse(f.calls[0]?.init.body ?? '{}')).toEqual({ name: 'Tea' });
  });

  it("keeps the server's reason on a refused request", async () => {
    const f = fakeFetch(() => ({ status: 409, body: { error: 'BARCODE_TAKEN' } }));
    await expect(make(f).request('POST', '/products', {})).rejects.toMatchObject({ kind: 'BAD_REQUEST', message: 'BARCODE_TAKEN', status: 409 });
  });
});

describe('HttpTransport.urlFor and PUT', () => {
  it('joins the server address and a path without doubling slashes', () => {
    expect(make(fakeFetch(() => ({ status: 200 }))).urlFor('/products/p1/image?v=2')).toBe('https://shop.example/api/products/p1/image?v=2');
  });

  it('can PUT with a token and a JSON body', async () => {
    const f = fakeFetch(() => ({ status: 200, body: { ok: true } }));
    await make(f).request('PUT', '/products/p1/image', { mime: 'image/png', data: 'AAAA' });
    expect(f.calls[0]?.init.method).toBe('PUT');
    expect(f.calls[0]?.init.headers?.authorization).toBe('Bearer tok');
    expect(JSON.parse(f.calls[0]?.init.body ?? '{}')).toEqual({ mime: 'image/png', data: 'AAAA' });
  });
});
