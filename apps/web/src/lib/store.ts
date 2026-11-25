import type { KeyValueStore } from '@retail-pos/sync-client';

/** The browser's own storage, so a refresh (or closing the tab) keeps the signed-in user. */
export const browserStore: KeyValueStore = {
  async get(key) {
    try {
      return localStorage.getItem(key) ?? undefined;
    } catch {
      return undefined;
    }
  },
  async set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // storage unavailable (private mode, quota): the session just won't survive a refresh
    }
  },
};
