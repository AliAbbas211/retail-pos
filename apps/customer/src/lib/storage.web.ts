import type { KeyValueStore } from '@retail-pos/sync-client';

/**
 * Browser preview only (the real app is Android and uses SQLite, see storage.ts).
 * Some hosting contexts (e.g. a sandboxed preview iframe) make `localStorage`
 * itself throw on access rather than simply being undefined, so every touch
 * is wrapped — a blocked store should degrade to "nothing saved", never crash
 * the app before it can render.
 */
function safeLocalStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export const phoneStore: KeyValueStore = {
  async get(key) {
    try {
      return safeLocalStorage()?.getItem(`pos:${key}`) ?? undefined;
    } catch {
      return undefined;
    }
  },
  async set(key, value) {
    try {
      safeLocalStorage()?.setItem(`pos:${key}`, value);
    } catch {
      // Storage blocked or full — proceed without persisting.
    }
  },
};
