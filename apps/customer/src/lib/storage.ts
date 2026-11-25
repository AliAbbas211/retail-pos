import Storage from 'expo-sqlite/kv-store';
import type { KeyValueStore } from '@retail-pos/sync-client';

/** The phone's own storage (SQLite key-value). No size limit like AsyncStorage's 6 MB, so a long offline queue is safe. */
export const phoneStore: KeyValueStore = {
  async get(key) {
    return (await Storage.getItem(key)) ?? undefined;
  },
  async set(key, value) {
    await Storage.setItem(key, value);
  },
};
