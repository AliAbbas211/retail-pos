import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import {
  Cashbook,
  Catalog,
  Customers,
  DirectSale,
  Purchasing,
  Reports,
  Returns,
  HttpTransport,
  LocalCache,
  LocalShop,
  MemoryStore,
  Outbox,
  SyncClient,
  timedGet,
  timedSet,
  type KeyValueStore,
  type SyncReport,
} from '@retail-pos/sync-client';
import {
  DEFAULT_SHOP_PROFILE,
  Session,
  cartReducer,
  emptyCart,
  loadShopProfile,
  saveShopProfile,
  type CartAction,
  type CartState,
  type ReceiptData,
  type ShopProfile,
} from '@retail-pos/pos-kit';
import { phoneStore } from './storage';

export const DEFAULT_API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://plum-gerbil-413001.hostingersite.com/api';
const SYNC_EVERY_MS = 60_000;

export interface Core {
  store: KeyValueStore;
  apiUrl: string;
  session: Session;
  outbox: Outbox;
  cache: LocalCache;
  shop: LocalShop;
  client: SyncClient;
  catalog: Catalog;
  returns: Returns;
  reports: Reports;
  cashbook: Cashbook;
  purchasing: Purchasing;
  customers: Customers;
  directSale: DirectSale;
  profile: ShopProfile;
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

// TEMPORARY DIAGNOSTIC: a staff-login freeze is still being reported after the LocalCache rewrite that was
// meant to fix it, so we don't yet know where execution actually stops. These breadcrumbs are cheap,
// synchronous console.log calls (never stripped from release builds, see babel.config.js) printed at every
// major step of login -> sync -> cache-save; grep a fresh bug report's logcat for "[BC " and the last line
// printed is where the freeze happens. Remove once the real cause is found and fixed.
const bc = (msg: string) => {
  // eslint-disable-next-line no-console
  console.log(`[BC ${new Date().toISOString()}] ${msg}`);
};

async function createCore(store: KeyValueStore): Promise<Core> {
  // See store-timeout.ts: a hung read here, most likely on a brand new device's very first read of this
  // key, used to block the whole app's startup forever with nothing in the logs.
  const apiUrl = (await timedGet(store, 'api-url')) || DEFAULT_API_URL;
  const [session, outbox, cache, profile] = await Promise.all([
    Session.load(store, { baseUrl: apiUrl, timeoutMs: 20_000 }),
    Outbox.load(store),
    LocalCache.load(store),
    loadShopProfile(store),
  ]);
  const transport = new HttpTransport({ baseUrl: apiUrl, getToken: () => session.token(), timeoutMs: 30_000 });
  return {
    store,
    apiUrl,
    session,
    outbox,
    cache,
    profile,
    shop: new LocalShop(cache, outbox, { newId, now: () => new Date() }),
    client: new SyncClient(transport, outbox, cache),
    catalog: new Catalog(transport, cache),
    returns: new Returns(transport),
    reports: new Reports(transport),
    cashbook: new Cashbook(transport),
    purchasing: new Purchasing(transport),
    customers: new Customers(transport),
    directSale: new DirectSale(transport, cache, { newId, now: () => new Date() }),
  };
}

interface AppValue {
  core: Core;
  /** Changes whenever something on the phone changed, so screens read the numbers again. */
  tick: number;
  refresh(): void;
  signedIn: boolean;
  cart: CartState;
  dispatch(action: CartAction): void;
  syncing: boolean;
  lastReport: SyncReport | undefined;
  /** `manual`: a person pressed the button, so retry everything now. */
  syncNow(manual?: boolean): Promise<SyncReport | undefined>;
  login(identifier: string, password: string): Promise<void>;
  logout(): Promise<void>;
  setApiUrl(url: string): Promise<void>;
  saveProfile(profile: ShopProfile): Promise<void>;
  receipt: ReceiptData | undefined;
  setReceipt(r: ReceiptData | undefined): void;
}

const Ctx = createContext<AppValue | undefined>(undefined);

export function useApp(): AppValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside AppProvider');
  return v;
}

export function AppProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [core, setCore] = useState<Core>();
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  const [cart, dispatch] = useReducer(cartReducer, emptyCart);
  const [syncing, setSyncing] = useState(false);
  const [lastReport, setLastReport] = useState<SyncReport>();
  const [receipt, setReceipt] = useState<ReceiptData>();
  const coreRef = useRef<Core | undefined>(undefined);
  coreRef.current = core;

  useEffect(() => {
    let cancelled = false;
    // If the real store (SQLite on Android, localStorage in a browser preview)
    // fails to even initialize — e.g. storage access is blocked in a sandboxed
    // preview iframe — fall back to an in-memory store so the app still boots
    // to a usable (signed-out) screen instead of hanging on the loading spinner.
    createCore(phoneStore)
      .catch(() => createCore(new MemoryStore()))
      .then((c) => {
        if (!cancelled) setCore(c);
      })
      .catch((err: unknown) => {
        // eslint-disable-next-line no-console
        console.error('Failed to initialize app core', err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const signedIn = !!core?.session.token();

  const syncNow = useCallback(async (manual = false) => {
    const c = coreRef.current;
    if (!c || !c.session.token()) return undefined;
    bc(`syncNow: starting (manual=${manual})`);
    setSyncing(true);
    try {
      const report = await c.client.sync({ force: manual });
      bc(`syncNow: client.sync() returned, status=${report.status} pulled=${report.pulled}`);
      if (report.status === 'AUTH_REQUIRED') await c.session.expired();
      setLastReport(report);
      bc('syncNow: done');
      return report;
    } catch (err) {
      // Sync runs on its own (every minute, and right after sign-in) with nothing awaiting it, so a
      // throw here must never escape as an unhandled promise rejection -- that can freeze or kill the
      // whole app with no on-screen error. Treat it the same as a bad SyncReport: nothing to show but
      // "not synced", and the cashier can keep working offline and retry.
      // eslint-disable-next-line no-console
      console.error('Background sync failed', err);
      return undefined;
    } finally {
      setSyncing(false);
      bump();
    }
  }, []);

  // Sync when signed in, every minute, and whenever the app comes back to the front.
  useEffect(() => {
    if (!signedIn) return;
    void syncNow();
    const timer = setInterval(() => void syncNow(), SYNC_EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void syncNow();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [signedIn, syncNow]);

  const value = useMemo<AppValue | undefined>(() => {
    if (!core) return undefined;
    return {
      core,
      tick,
      refresh: bump,
      signedIn,
      cart,
      dispatch,
      syncing,
      lastReport,
      syncNow,
      receipt,
      setReceipt,
      async login(identifier, password) {
        bc('login: starting');
        // On a brand new device this is the very first read of this key ever -- exactly the untested
        // case a rare native-storage hang (store-timeout.ts) would hit, which previously left the login
        // button spinning forever with no error, before the network login call even ran.
        const previous = await timedGet(core.store, 'branch');
        bc(`login: previous branch on phone = ${previous ?? '(none)'}`);
        const user = await core.session.login(identifier, password);
        bc(`login: session.login() returned, branchId=${user.branchId}`);
        if (previous && previous !== user.branchId) {
          bc('login: branch mismatch detected');
          // Another shop's phone data must never be mixed in: refuse while bills are waiting, otherwise start fresh.
          if (core.outbox.pending().length > 0) {
            bc('login: outbox has pending bills, refusing switch');
            await core.session.logout();
            throw new Error('BRANCH_MISMATCH');
          }
          bc('login: resetCursor() starting');
          await core.cache.resetCursor();
          bc('login: resetCursor() done');
        }
        await timedSet(core.store, 'branch', user.branchId);
        dispatch({ type: 'clear' });
        bump();
        bc('login: done');
      },
      async logout() {
        await core.session.logout();
        dispatch({ type: 'clear' });
        bump();
      },
      async setApiUrl(url) {
        await timedSet(core.store, 'api-url', url.trim().replace(/\/+$/, ''));
        setCore(await createCore(core.store));
      },
      async saveProfile(profile) {
        await saveShopProfile(core.store, profile);
        setCore({ ...core, profile: { ...DEFAULT_SHOP_PROFILE, ...profile } });
      },
    };
  }, [core, tick, signedIn, cart, syncing, lastReport, syncNow, receipt]);

  if (!value) return <>{fallback}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
