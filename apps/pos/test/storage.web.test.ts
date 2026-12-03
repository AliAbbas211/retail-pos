// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { phoneStore } from '../src/lib/storage.web';

describe('phoneStore', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('writes and reads a value back, namespaced under "pos:"', async () => {
    await phoneStore.set('session', 'abc');
    expect(await phoneStore.get('session')).toBe('abc');
    expect(localStorage.getItem('pos:session')).toBe('abc');
  });

  it('returns undefined for a key that was never set', async () => {
    expect(await phoneStore.get('never-set')).toBeUndefined();
  });

  it('degrades to undefined instead of crashing when localStorage itself throws on access', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('blocked in this iframe');
      },
    });
    try {
      await expect(phoneStore.get('session')).resolves.toBeUndefined();
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
    }
  });

  it('swallows a write failure instead of throwing when localStorage access throws', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('blocked in this iframe');
      },
    });
    try {
      await expect(phoneStore.set('session', 'abc')).resolves.toBeUndefined();
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
    }
  });

  it('swallows a write failure instead of throwing when setItem itself throws (quota exceeded)', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    await expect(phoneStore.set('session', 'abc')).resolves.toBeUndefined();
  });
});
