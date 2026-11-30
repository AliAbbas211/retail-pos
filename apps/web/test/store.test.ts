import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserStore } from '../src/lib/store';

describe('browserStore', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('writes and reads a value back', async () => {
    await browserStore.set('k', 'v');
    expect(await browserStore.get('k')).toBe('v');
  });

  it('returns undefined for a key that was never set', async () => {
    expect(await browserStore.get('never-set')).toBeUndefined();
  });

  it('degrades to undefined instead of throwing when localStorage.getItem throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await expect(browserStore.get('k')).resolves.toBeUndefined();
  });

  it('swallows a write failure instead of throwing (private mode / quota exceeded)', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    await expect(browserStore.set('k', 'v')).resolves.toBeUndefined();
  });
});
