import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { cartReducer, emptyCart, type CartAction, type CartState } from '@retail-pos/pos-kit';
import { MemoryStore, timedGet, timedSet, type KeyValueStore } from '@retail-pos/sync-client';
import { Api } from './api';
import { registerForPushNotifications } from './push-registration';
import { CustomerSession, type CustomerAccount } from './session';
import { customerStore } from './scoped-storage';

export const DEFAULT_API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://plum-gerbil-413001.hostingersite.com/api';

interface Core {
  store: KeyValueStore;
  apiUrl: string;
  session: CustomerSession;
  api: Api;
}

async function createCore(store: KeyValueStore): Promise<Core> {
  // See store-timeout.ts: a hung read here used to block this provider's `core` forever, and since this
  // provider wraps the whole app (staff screens included), that showed up as an all-screens-blank app
  // with no error -- most likely on a brand new device, whose very first read of this key is exactly the
  // untested case a rare native-storage hang would hit.
  const apiUrl = (await timedGet(store, 'api-url')) || DEFAULT_API_URL;
  const session = await CustomerSession.load(store, { baseUrl: apiUrl, timeoutMs: 20_000 });
  const api = new Api(apiUrl, () => session.token(), 20_000);
  return { store, apiUrl, session, api };
}

interface CustomerAppValue {
  core: Core;
  signedIn: boolean;
  account: CustomerAccount | undefined;
  cart: CartState;
  dispatch(action: CartAction): void;
  register(branchId: string, name: string, phone: string, password: string): Promise<void>;
  login(phone: string, password: string): Promise<void>;
  logout(): Promise<void>;
  setApiUrl(url: string): Promise<void>;
  /** Bumps whenever something that should make screens re-fetch happened (an order was placed, cancelled, etc.). */
  tick: number;
  refresh(): void;
}

const Ctx = createContext<CustomerAppValue | undefined>(undefined);

export function useCustomerApp(): CustomerAppValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useCustomerApp must be used inside CustomerAppProvider');
  return v;
}

export function CustomerAppProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [core, setCore] = useState<Core>();
  const [cart, dispatch] = useReducer(cartReducer, emptyCart);
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  const coreRef = useRef<Core | undefined>(undefined);
  coreRef.current = core;

  useEffect(() => {
    let cancelled = false;
    // Same safety net as the staff AppProvider: if the real store ever fails to
    // initialize, fall back to an in-memory store rather than leaving the whole
    // app (staff screens included, since this provider wraps the entire tree)
    // stuck on the loading fallback forever.
    createCore(customerStore)
      .catch(() => createCore(new MemoryStore()))
      .then((c) => {
        if (!cancelled) setCore(c);
      })
      .catch((err: unknown) => {
        // eslint-disable-next-line no-console
        console.error('Failed to initialize customer app core', err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const signedIn = !!core?.session.token();
  const account = core?.session.account();

  // Register this device for order-status pushes once per sign-in (not on every re-render); a
  // fresh login after logout/account-switch re-registers so the right customer owns the token.
  useEffect(() => {
    if (!core || !signedIn) return;
    void registerForPushNotifications(core.api);
  }, [core, signedIn]);

  const handleAuthResult = useCallback((c: Core) => {
    setCore({ ...c });
    dispatch({ type: 'clear' });
    bump();
  }, []);

  const value = useMemo<CustomerAppValue | undefined>(() => {
    if (!core) return undefined;
    return {
      core,
      signedIn,
      account,
      cart,
      dispatch,
      tick,
      refresh: bump,
      async register(branchId, name, phone, password) {
        await core.session.register(branchId, name, phone, password);
        handleAuthResult(core);
      },
      async login(phone, password) {
        await core.session.login(phone, password);
        handleAuthResult(core);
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
    };
  }, [core, signedIn, account, cart, tick, handleAuthResult]);

  if (!value) return <>{fallback}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
