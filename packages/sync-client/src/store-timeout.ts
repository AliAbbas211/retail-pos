import type { KeyValueStore } from './types';

/**
 * A single phone's native key-value storage (SQLite on Android) can, rarely, hang on one call forever --
 * no error, no resolve, nothing in the logs. Code that `await`s the store directly stops dead on that one
 * hung call: a sync spinner never clears, an app-init `useEffect`'s own `.catch()` fallback never runs
 * (catch only fires on rejection, never on "neither resolved nor rejected"), and the screen is stuck with
 * nothing ever moving or erroring. This wraps a store call with a timeout so a hang surfaces as one failed
 * operation (caught and handled like any other failure) instead of a permanently stuck app.
 */
export const STORE_OP_TIMEOUT_MS = 8000;

export class StoreTimeoutError extends Error {
  constructor(op: string, key: string, timeoutMs: number = STORE_OP_TIMEOUT_MS) {
    super(`KeyValueStore.${op}(${key}) did not resolve within ${timeoutMs}ms`);
    this.name = 'StoreTimeoutError';
  }
}

export function withStoreTimeout<T>(promise: Promise<T>, op: string, key: string, timeoutMs: number = STORE_OP_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new StoreTimeoutError(op, key, timeoutMs)), timeoutMs);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e as Error);
      },
    );
  });
}

export const timedGet = (store: KeyValueStore, key: string, timeoutMs?: number) => withStoreTimeout(store.get(key), 'get', key, timeoutMs);
export const timedSet = (store: KeyValueStore, key: string, value: string, timeoutMs?: number) =>
  withStoreTimeout(store.set(key, value), 'set', key, timeoutMs);
