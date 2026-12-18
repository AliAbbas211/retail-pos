import type { OrderLine, OrderStatus, PurchaseLimit } from '@retail-pos/core';

export interface CustomerProduct {
  id: string;
  branchId: string;
  name: string;
  barcode?: string;
  unit: string;
  salePrice: number;
  purchaseLimit?: PurchaseLimit;
  imageVersion?: number;
  status: 'OK' | 'LOW' | 'OUT';
}

export interface OrderView {
  id: string;
  branchId: string;
  orderNo: string;
  clientId: string;
  customerId: string;
  status: OrderStatus;
  lines: OrderLine[];
  itemCount: number;
  subtotal: number;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export type ApiErrorCode =
  | 'VALIDATION_FAILED'
  | 'PRODUCT_NOT_FOUND'
  | 'CUSTOMER_NOT_FOUND'
  | 'PURCHASE_LIMIT_EXCEEDED'
  | 'NOT_FOUND'
  | 'TRANSITION_INVALID'
  | 'UNAUTHORIZED'
  | 'NETWORK'
  | 'SERVER';

export class ApiError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

export interface OrderInput {
  clientId: string;
  items: Array<{ productId: string; quantity: number }>;
  note?: string;
}

/** Talks to the customer-facing routes (/catalog, /orders) with the signed-in customer's token. */
export class Api {
  constructor(
    private readonly baseUrl: string,
    private readonly getToken: () => string | undefined,
    private readonly timeoutMs = 20_000,
  ) {}

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = this.getToken();
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;

    let res: Response;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      res = await Promise.race([
        fetch(`${this.baseUrl.replace(/\/+$/, '')}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), this.timeoutMs);
        }),
      ]);
    } catch {
      throw new ApiError('NETWORK');
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (res.status >= 500) throw new ApiError('SERVER');
    let parsed: unknown = undefined;
    try {
      parsed = await res.json();
    } catch {
      // not JSON (e.g. a 204 or a plain image route, not used here)
    }
    if (!res.ok) {
      const p = parsed as { error?: unknown; details?: unknown } | undefined;
      const code = typeof p?.error === 'string' ? (p.error as ApiErrorCode) : 'SERVER';
      const details = Array.isArray(p?.details) ? (p?.details as string[]) : [];
      throw new ApiError(code, details);
    }
    return parsed as T;
  }

  listCatalog(filter: { search?: string; status?: 'OK' | 'LOW' | 'OUT' } = {}): Promise<CustomerProduct[]> {
    const q = new URLSearchParams();
    if (filter.search) q.set('search', filter.search);
    if (filter.status) q.set('status', filter.status);
    const qs = q.toString();
    return this.request('GET', `/catalog${qs ? `?${qs}` : ''}`);
  }

  getProduct(id: string): Promise<CustomerProduct> {
    return this.request('GET', `/catalog/${encodeURIComponent(id)}`);
  }

  placeOrder(input: OrderInput): Promise<OrderView> {
    return this.request('POST', '/orders', input);
  }

  listMyOrders(): Promise<OrderView[]> {
    return this.request('GET', '/orders');
  }

  getOrder(id: string): Promise<OrderView> {
    return this.request('GET', `/orders/${encodeURIComponent(id)}`);
  }

  cancelOrder(id: string): Promise<OrderView> {
    return this.request('POST', `/orders/${encodeURIComponent(id)}/cancel`);
  }

  /** Called once we have an Expo push token and permission, so staff moving this customer's
   * orders along can reach their phone. A 204 with no body on success. */
  async registerPushToken(token: string, platform: 'ios' | 'android' | 'web'): Promise<void> {
    await this.request('POST', '/customer/push-token', { token, platform });
  }
}
