import { TransportError, type PullResponse, type PushResponse, type Transport, type WireOp } from './types';

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
}>;

export interface HttpTransportOptions {
  /** e.g. https://shop.example.com/api */
  baseUrl: string;
  /** The cashier's login token (read fresh for every request). */
  getToken: () => string | undefined;
  fetch?: FetchLike;
  /** Give up on a request after this long and call it NETWORK. */
  timeoutMs?: number;
}

/** The real way to reach the server (React Native and Node 18+ both have fetch). */
export class HttpTransport implements Transport {
  private readonly base: string;
  private readonly doFetch: FetchLike;

  constructor(private readonly o: HttpTransportOptions) {
    this.base = o.baseUrl.replace(/\/+$/, '');
    // Not stored as `this.doFetch = fetch`: browsers refuse fetch called as a method of another object ("Illegal invocation").
    this.doFetch = o.fetch ?? ((url, init) => (globalThis.fetch as unknown as FetchLike)(url, init));
  }

  async push(ops: WireOp[]): Promise<PushResponse> {
    const body = await this.call('POST', '/sync/push', { ops });
    const b = body as Partial<PushResponse>;
    if (!b || !Array.isArray(b.results)) throw new TransportError('SERVER', 'UNEXPECTED_ANSWER');
    return b as PushResponse;
  }

  async pull(since?: string): Promise<PullResponse> {
    const body = await this.call('GET', since === undefined ? '/sync/pull' : `/sync/pull?since=${encodeURIComponent(since)}`);
    const b = body as Partial<PullResponse>;
    if (!b || typeof b.cursor !== 'string' || typeof b.full !== 'boolean') throw new TransportError('SERVER', 'UNEXPECTED_ANSWER');
    return { products: [], customers: [], ...b } as PullResponse;
  }

  /** Any other call to the server (item and customer screens): same token, timeout and error mapping as sync. */
  request(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: unknown): Promise<unknown> {
    return this.call(method, path, payload);
  }

  /** The full address of a path on this server (for pictures, which the screen loads itself). */
  urlFor(path: string): string {
    return this.base + path;
  }

  private async call(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, payload?: unknown): Promise<unknown> {
    const token = this.o.getToken();
    if (!token) throw new TransportError('AUTH', 'NO_TOKEN');

    const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(new TransportError('NETWORK', 'TIMEOUT'));
      }, this.o.timeoutMs ?? 30_000);
    });

    try {
      const res = await Promise.race([
        this.doFetch(this.base + path, {
          method,
          headers: { authorization: `Bearer ${token}`, ...(payload !== undefined && { 'content-type': 'application/json' }) },
          ...(payload !== undefined && { body: JSON.stringify(payload) }),
          ...(controller && { signal: controller.signal }),
        }),
        timeout,
      ]);
      if (res.status === 401 || res.status === 403) throw new TransportError('AUTH', 'AUTH', res.status);
      if (res.status >= 500) throw new TransportError('SERVER', 'SERVER', res.status);
      if (!res.ok) {
        let code: unknown;
        try {
          code = ((await res.json()) as { error?: unknown })?.error;
        } catch {
          // not JSON: treat as a plain bad request
        }
        throw new TransportError(code === 'CURSOR_INVALID' ? 'CURSOR_INVALID' : 'BAD_REQUEST', String(code ?? 'BAD_REQUEST'), res.status);
      }
      try {
        return await res.json();
      } catch {
        throw new TransportError('SERVER', 'UNEXPECTED_ANSWER', res.status);
      }
    } catch (err) {
      if (err instanceof TransportError) throw err;
      throw new TransportError('NETWORK', err instanceof Error ? err.message : 'NETWORK');
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
