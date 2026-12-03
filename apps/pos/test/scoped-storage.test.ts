import { describe, expect, it, vi, afterEach } from 'vitest';

// customerStore is built on top of `../storage`'s phoneStore, so mock that
// module before importing scoped-storage (vi.mock is hoisted above imports).
const get = vi.fn<(key: string) => Promise<string | undefined>>();
const set = vi.fn<(key: string, value: string) => Promise<void>>();
vi.mock('../src/lib/storage', () => ({
  phoneStore: {
    get: (key: string) => get(key),
    set: (key: string, value: string) => set(key, value),
  },
}));

import { customerStore } from '../src/lib/customer/scoped-storage';

describe('customerStore (scoped-storage)', () => {
  afterEach(() => {
    get.mockReset();
    set.mockReset();
  });

  it('prefixes every key with "customer:" on write, so it cannot collide with a staff key of the same name', async () => {
    await customerStore.set('api-url', 'https://example.test');
    expect(set).toHaveBeenCalledWith('customer:api-url', 'https://example.test');
  });

  it('prefixes every key with "customer:" on read', async () => {
    get.mockResolvedValue('t1');
    const value = await customerStore.get('customer-session');
    expect(get).toHaveBeenCalledWith('customer:customer-session');
    expect(value).toBe('t1');
  });
});
