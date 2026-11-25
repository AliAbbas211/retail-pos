import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Cashbook, Customers, HttpTransport, Purchasing, Reports, Returns } from '@retail-pos/sync-client';
import { Session, type SessionUser } from '@retail-pos/pos-kit';
import { browserStore } from './store';

export const DEFAULT_API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://plum-gerbil-413001.hostingersite.com/api';

export interface Core {
  apiUrl: string;
  session: Session;
  transport: HttpTransport;
  reports: Reports;
  purchasing: Purchasing;
  cashbook: Cashbook;
  customers: Customers;
  returns: Returns;
}

function buildCore(apiUrl: string, session: Session): Core {
  const transport = new HttpTransport({ baseUrl: apiUrl, getToken: () => session.token(), timeoutMs: 30_000 });
  return {
    apiUrl,
    session,
    transport,
    reports: new Reports(transport),
    purchasing: new Purchasing(transport),
    cashbook: new Cashbook(transport),
    customers: new Customers(transport),
    returns: new Returns(transport),
  };
}

interface AppValue {
  core: Core;
  user: SessionUser | undefined;
  signedIn: boolean;
  /** Bumps after a login/logout so screens re-render with the new session. */
  version: number;
  login(identifier: string, password: string): Promise<void>;
  logout(): void;
}

const Ctx = createContext<AppValue | undefined>(undefined);

export function useApp(): AppValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside AppProvider');
  return v;
}

/** The web admin panel has one job per screen (no offline, no cart): sign in, then call the same API the phone uses. */
export function AppProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [core, setCore] = useState<Core>();
  const [version, bump] = useState(0);

  useEffect(() => {
    let alive = true;
    void Session.load(browserStore, { baseUrl: DEFAULT_API_URL, timeoutMs: 20_000 }).then((session) => {
      if (!alive) return;
      setCore(buildCore(DEFAULT_API_URL, session));
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const login = useCallback(
    async (identifier: string, password: string) => {
      if (!core) return;
      await core.session.login(identifier, password);
      bump((n) => n + 1);
    },
    [core],
  );

  const logout = useCallback(() => {
    if (!core) return;
    void core.session.logout();
    bump((n) => n + 1);
  }, [core]);

  const value = useMemo<AppValue | undefined>(() => {
    if (!core) return undefined;
    return { core, user: core.session.user(), signedIn: !!core.session.token(), version, login, logout };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core, version, login, logout]);

  if (!ready || !value) return <>{fallback}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
