import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import {
  ActivityLog,
  Cashbook,
  Catalog,
  Customers,
  DirectSale,
  Orders,
  Purchasing,
  Reports,
  Returns,
  HttpTransport,
  LocalCache,
  LocalShop,
  Outbox,
  SyncClient,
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
import { browserStore } from './store';

export const DEFAULT_API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://plum-gerbil-413001.hostingersite.com/api';
const SYNC_EVERY_MS = 60_000;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export interface Core {
  apiUrl: string;
  session: Session;
  outbox: Outbox;
  cache: LocalCache;
  shop: LocalShop;
  client: SyncClient;
  catalog: Catalog;
  transport: HttpTransport;
  reports: Reports;
  orders: Orders;
  activityLog: ActivityLog;
  purchasing: Purchasing;
  cashbook: Cashbook;
  customers: Customers;
  returns: Returns;
  directSale: DirectSale;
  profile: ShopProfile;
}

// The cashier screen needs real prices and stock before it can total a bill, and a bill that goes out while
// the shop's wifi hiccups must not just fail -- so the web app reuses the same offline-safe sale engine the
// phone uses (LocalCache + Outbox + LocalShop), backed by the browser's own storage instead of SQLite. This
// used to be a plain online-only admin panel (fetch, read, done); it now also places sales.
export async function buildCore(): Promise<Core> {
  const apiUrl = DEFAULT_API_URL;
  const [session, outbox, cache, profile] = await Promise.all([
    Session.load(browserStore, { baseUrl: apiUrl, timeoutMs: 20_000 }),
    Outbox.load(browserStore),
    LocalCache.load(browserStore),
    loadShopProfile(browserStore),
  ]);
  const transport = new HttpTransport({ baseUrl: apiUrl, getToken: () => session.token(), timeoutMs: 30_000 });
  return {
    apiUrl,
    session,
    outbox,
    cache,
    profile,
    shop: new LocalShop(cache, outbox, { newId, now: () => new Date() }),
    client: new SyncClient(transport, outbox, cache),
    catalog: new Catalog(transport, cache),
    transport,
    reports: new Reports(transport),
    orders: new Orders(transport),
    activityLog: new ActivityLog(transport),
    purchasing: new Purchasing(transport),
    cashbook: new Cashbook(transport),
    customers: new Customers(transport),
    returns: new Returns(transport),
    directSale: new DirectSale(transport, cache, { newId, now: () => new Date() }),
  };
}

interface AppValue {
  core: Core;
  user: ReturnType<Session['user']>;
  signedIn: boolean;
  /** Bumps after a login/logout/sync so screens re-render with fresh numbers. */
  version: number;
  cart: CartState;
  dispatch(action: CartAction): void;
  syncing: boolean;
  lastReport: SyncReport | undefined;
  syncNow(manual?: boolean): Promise<SyncReport | undefined>;
  login(identifier: string, password: string): Promise<void>;
  logout(): void;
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
  const [ready, setReady] = useState(false);
  const [core, setCore] = useState<Core>();
  const [version, bump] = useState(0);
  const [cart, dispatch] = useReducer(cartReducer, emptyCart);
  const [syncing, setSyncing] = useState(false);
  const [lastReport, setLastReport] = useState<SyncReport>();
  const [receipt, setReceipt] = useState<ReceiptData>();
  const coreRef = useRef<Core | undefined>(undefined);
  coreRef.current = core;

  useEffect(() => {
    let alive = true;
    void buildCore().then((c) => {
      if (!alive) return;
      setCore(c);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const signedIn = !!core?.session.token();

  const syncNow = useCallback(async (manual = false) => {
    const c = coreRef.current;
    if (!c || !c.session.token()) return undefined;
    setSyncing(true);
    try {
      const report = await c.client.sync({ force: manual });
      if (report.status === 'AUTH_REQUIRED') await c.session.expired();
      setLastReport(report);
      return report;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('Background sync failed', err);
      return undefined;
    } finally {
      setSyncing(false);
      bump((n) => n + 1);
    }
  }, []);

  // Sync when signed in, every minute, and whenever the tab becomes visible again.
  useEffect(() => {
    if (!signedIn) return;
    void syncNow();
    const timer = setInterval(() => void syncNow(), SYNC_EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncNow();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [signedIn, syncNow]);

  const login = useCallback(async (identifier: string, password: string) => {
    const c = coreRef.current;
    if (!c) return;
    await c.session.login(identifier, password);
    dispatch({ type: 'clear' });
    bump((n) => n + 1);
    void syncNow();
  }, [syncNow]);

  const logout = useCallback(() => {
    const c = coreRef.current;
    if (!c) return;
    void c.session.logout();
    dispatch({ type: 'clear' });
    bump((n) => n + 1);
  }, []);

  const saveProfile = useCallback(async (profile: ShopProfile) => {
    const c = coreRef.current;
    if (!c) return;
    await saveShopProfile(browserStore, profile);
    setCore({ ...c, profile: { ...DEFAULT_SHOP_PROFILE, ...profile } });
  }, []);

  const value = useMemo<AppValue | undefined>(() => {
    if (!core) return undefined;
    return { core, user: core.session.user(), signedIn, version, cart, dispatch, syncing, lastReport, syncNow, login, logout, saveProfile, receipt, setReceipt };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core, signedIn, version, cart, syncing, lastReport, syncNow, login, logout, saveProfile, receipt]);

  if (!ready || !value) return <>{fallback}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
