import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { Role } from '@retail-pos/core';
import { UniqueViolationError, type UnitOfWork } from '../store';
import type { UserRecord, UserView } from './types';

export type AuthErrorCode =
  | 'VALIDATION_FAILED'
  | 'IDENTIFIER_TAKEN'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_LOCKED'
  | 'NOT_FOUND';

export class AuthError extends Error {
  constructor(
    public readonly code: AuthErrorCode,
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'AuthError';
  }
}

const KEY_LENGTH = 64;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const MIN_PASSWORD_LENGTH = 8;
const ROLES: readonly Role[] = ['OWNER', 'MANAGER', 'CASHIER'];

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, keyHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  if (expected.length !== KEY_LENGTH) return false;
  const actual = await derive(password, Buffer.from(saltHex, 'hex'));
  return timingSafeEqual(actual, expected);
}

export interface NewUser {
  name: string;
  identifier: string;
  password: string;
  role: Role;
  maxDiscountPercent?: number;
}

const normalize = (identifier: string): string => identifier.trim().toLowerCase();

function toView(user: UserRecord): UserView {
  const { passwordHash: _h, failedAttempts: _f, lockedUntil: _l, ...view } = user;
  return view;
}

export class AuthService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly now: () => Date,
  ) {}

  async createUser(branchId: string, input: NewUser): Promise<UserView> {
    const errors: string[] = [];
    if (input.name.trim().length === 0) errors.push('NAME_REQUIRED');
    if (normalize(input.identifier).length === 0) errors.push('IDENTIFIER_REQUIRED');
    if (input.password.length < MIN_PASSWORD_LENGTH) errors.push('WEAK_PASSWORD');
    if (!ROLES.includes(input.role)) errors.push('ROLE_INVALID');
    if (input.maxDiscountPercent !== undefined && !(input.maxDiscountPercent >= 0 && input.maxDiscountPercent <= 100)) {
      errors.push('DISCOUNT_LIMIT_INVALID');
    }
    if (errors.length > 0) throw new AuthError('VALIDATION_FAILED', errors);

    const identifier = normalize(input.identifier);
    const passwordHash = await hashPassword(input.password); // slow on purpose, so done outside the database transaction
    const record: UserRecord = {
      id: randomUUID(),
      branchId,
      name: input.name.trim(),
      identifier,
      passwordHash,
      role: input.role,
      ...(input.maxDiscountPercent !== undefined && { maxDiscountPercent: input.maxDiscountPercent }),
      isActive: true,
      failedAttempts: 0,
      createdAt: this.now().toISOString(),
    };
    try {
      await this.uow.run(async (r) => {
        if (await r.users.findByIdentifier(identifier)) throw new AuthError('IDENTIFIER_TAKEN');
        await r.users.insert(record);
      });
    } catch (err) {
      if (err instanceof UniqueViolationError) throw new AuthError('IDENTIFIER_TAKEN');
      throw err;
    }
    return toView(record);
  }

  async login(identifier: string, password: string): Promise<UserView> {
    const user = await this.uow.run((r) => r.users.findByIdentifier(normalize(identifier)));
    if (!user || !user.isActive) {
      // Still spend the hashing time so an attacker cannot tell which logins exist.
      await verifyPassword(password, 'scrypt$00$00');
      throw new AuthError('INVALID_CREDENTIALS');
    }

    if (user.lockedUntil && new Date(user.lockedUntil) > this.now()) throw new AuthError('ACCOUNT_LOCKED');

    const passwordOk = await verifyPassword(password, user.passwordHash);

    // The attempt counter is saved even when the login fails, so it must not be undone by the error below.
    if (!passwordOk) {
      const failedAttempts = user.failedAttempts + 1;
      const next: UserRecord =
        failedAttempts >= MAX_FAILED_ATTEMPTS
          ? { ...user, failedAttempts: 0, lockedUntil: new Date(this.now().getTime() + LOCK_MINUTES * 60_000).toISOString() }
          : { ...user, failedAttempts };
      await this.uow.run((r) => r.users.save(next));
      throw new AuthError('INVALID_CREDENTIALS');
    }

    const { lockedUntil: _unlock, ...clean } = user;
    await this.uow.run((r) => r.users.save({ ...clean, failedAttempts: 0 }));
    return toView(user);
  }

  /** Used by the token check on every request, so deactivated staff lose access at once. */
  async findActive(id: string): Promise<UserView | undefined> {
    const user = await this.uow.run((r) => r.users.findById(id));
    return user && user.isActive ? toView(user) : undefined;
  }

  async listUsers(branchId: string): Promise<UserView[]> {
    return (await this.uow.run((r) => r.users.listByBranch(branchId))).map(toView);
  }

  async setActive(branchId: string, id: string, isActive: boolean): Promise<UserView> {
    return this.uow.run(async (r) => {
      const user = await r.users.findById(id);
      if (!user || user.branchId !== branchId) throw new AuthError('NOT_FOUND');
      const updated = { ...user, isActive };
      await r.users.save(updated);
      return toView(updated);
    });
  }
}
