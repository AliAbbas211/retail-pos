import { describe, expect, it, vi } from 'vitest';
import { StoreTimeoutError, withStoreTimeout } from '../src';

describe('withStoreTimeout', () => {
  it('resolves with whatever the underlying call resolves with', async () => {
    await expect(withStoreTimeout(Promise.resolve('value'), 'get', 'k')).resolves.toBe('value');
  });

  it('rejects with whatever the underlying call rejects with', async () => {
    await expect(withStoreTimeout(Promise.reject(new Error('boom')), 'get', 'k')).rejects.toThrow('boom');
  });

  it('rejects with a StoreTimeoutError, not left hanging forever, when the call never settles', async () => {
    vi.useFakeTimers();
    try {
      const hanging = new Promise<string>(() => {});
      const settled = withStoreTimeout(hanging, 'get', 'my-key', 8000).then(
        () => 'resolved' as const,
        (e: unknown) => e,
      );
      await vi.advanceTimersByTimeAsync(8000);
      const result = await settled;
      expect(result).toBeInstanceOf(StoreTimeoutError);
      expect((result as Error).message).toContain('get(my-key)');
    } finally {
      vi.useRealTimers();
    }
  });
});
