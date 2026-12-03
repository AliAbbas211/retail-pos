import type { KeyValueStore } from '@retail-pos/sync-client';
import { phoneStore } from '../storage';

/**
 * The merged app shares one on-device SQLite key-value store between the
 * staff (POS) session and the customer session. Without a prefix, both
 * sides would read/write the same keys (api-url, session token, outbox...)
 * and corrupt each other's data. This wraps the shared store so every
 * customer-domain key lives under its own `customer:` namespace, while the
 * staff side keeps using the store unprefixed (so existing installs keep
 * their saved session/outbox after this update).
 */
const PREFIX = 'customer:';

export const customerStore: KeyValueStore = {
  async get(key) {
    return phoneStore.get(PREFIX + key);
  },
  async set(key, value) {
    await phoneStore.set(PREFIX + key, value);
  },
};
