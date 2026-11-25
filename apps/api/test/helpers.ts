import type { FastifyInstance } from 'fastify';
import { inject } from 'vitest';
import { buildApp } from '../src/app';
import { AuthService } from '../src/auth/service';
import { createMemoryStore, type UnitOfWork } from '../src/store';
import { remoteApp, seedPhp, type PhpTarget } from './remote';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Set only when the tests run against the PHP + MySQL backend (vitest.php.config.ts). */
    phpTarget?: PhpTarget;
  }
}

export const PASSWORD = 'Str0ngPass!';

export interface TestContext {
  app: FastifyInstance;
  auth: AuthService;
  uow: UnitOfWork;
  branch1: string;
  branch2: string;
  /** Login and return Authorization headers for a seeded user. */
  as(role: 'owner' | 'manager' | 'cashier' | 'otherBranchOwner'): Promise<{ authorization: string }>;
}

export interface TestAppOptions {
  /** Defaults to a fresh in-memory store. Pass the PostgreSQL one to test against the real database. */
  uow?: UnitOfWork;
  branch1?: string;
  branch2?: string;
}

const SEEDED_USERS = [
  { branch: 1, name: 'Owner', identifier: 'owner@shop.pk', role: 'OWNER' },
  { branch: 1, name: 'Manager', identifier: 'manager@shop.pk', role: 'MANAGER' },
  { branch: 1, name: 'Cashier', identifier: 'cashier@shop.pk', role: 'CASHIER' },
  { branch: 2, name: 'Other', identifier: 'other@shop.pk', role: 'OWNER' },
] as const;

const ROLE_IDS = {
  owner: 'owner@shop.pk',
  manager: 'manager@shop.pk',
  cashier: 'cashier@shop.pk',
  otherBranchOwner: 'other@shop.pk',
};

/** Same tests, but the app under test is the PHP + MySQL backend running as a real web server. */
async function buildPhpTestApp(target: PhpTarget): Promise<TestContext> {
  const [branch1, branch2] = ['branch-1', 'branch-2'];
  seedPhp(target, {
    branches: [branch1, branch2],
    users: SEEDED_USERS.map((u) => ({ branchId: u.branch === 1 ? branch1 : branch2, name: u.name, identifier: u.identifier, password: PASSWORD, role: u.role })),
  });
  const app = remoteApp(target.baseUrl) as unknown as FastifyInstance;
  const unavailable = () => {
    throw new Error('this test needs in-process access; it cannot run against the PHP server');
  };
  return {
    app,
    get auth(): AuthService {
      return unavailable();
    },
    get uow(): UnitOfWork {
      return unavailable();
    },
    branch1,
    branch2,
    async as(role) {
      const res = await app.inject({ method: 'POST', url: '/auth/login', payload: { identifier: ROLE_IDS[role], password: PASSWORD } });
      return { authorization: `Bearer ${res.json().token}` };
    },
  };
}

export async function buildTestApp(options: TestAppOptions = {}): Promise<TestContext> {
  const php = inject('phpTarget');
  if (php) return buildPhpTestApp(php);
  const uow = options.uow ?? createMemoryStore().uow;
  const branch1 = options.branch1 ?? 'branch-1';
  const branch2 = options.branch2 ?? 'branch-2';
  const auth = new AuthService(uow, () => new Date());
  const app = buildApp({ uow, jwtSecret: 'test-secret-test-secret-test-secret' });

  await auth.createUser(branch1, { name: 'Owner', identifier: 'owner@shop.pk', password: PASSWORD, role: 'OWNER' });
  await auth.createUser(branch1, { name: 'Manager', identifier: 'manager@shop.pk', password: PASSWORD, role: 'MANAGER' });
  await auth.createUser(branch1, { name: 'Cashier', identifier: 'cashier@shop.pk', password: PASSWORD, role: 'CASHIER' });
  await auth.createUser(branch2, { name: 'Other', identifier: 'other@shop.pk', password: PASSWORD, role: 'OWNER' });
  await app.ready();

  const ids = {
    owner: 'owner@shop.pk',
    manager: 'manager@shop.pk',
    cashier: 'cashier@shop.pk',
    otherBranchOwner: 'other@shop.pk',
  };
  return {
    app,
    auth,
    uow,
    branch1,
    branch2,
    async as(role) {
      const res = await app.inject({ method: 'POST', url: '/auth/login', payload: { identifier: ids[role], password: PASSWORD } });
      return { authorization: `Bearer ${res.json().token}` };
    },
  };
}

/** Wraps a unit of work so one repository method fails, to prove a half-finished bill is undone. */
export function failingUow(inner: UnitOfWork, repo: 'products' | 'customers' | 'sales' | 'purchasing' | 'cashbook' | 'orders', method: string): UnitOfWork {
  return {
    run: (fn) =>
      inner.run((repos) => {
        const target = repos[repo] as unknown as Record<string, unknown>;
        const proxy = new Proxy(target, {
          get(t, key, receiver) {
            if (key === method) return async () => { throw new Error('simulated database failure'); };
            const v = Reflect.get(t, key, receiver);
            return typeof v === 'function' ? v.bind(t) : v;
          },
        });
        return fn({ ...repos, [repo]: proxy } as typeof repos);
      }),
  };
}
