import { beforeEach, describe, expect, it } from 'vitest';
import { AuthError, AuthService, hashPassword, verifyPassword } from '../src/auth/service';
import { createMemoryStore } from '../src/store';

const BRANCH = 'branch-1';
const owner = { name: 'Ali Owner', identifier: '0300-1234567', password: 'Str0ngPass!', role: 'OWNER' as const };

let now: Date;
let service: AuthService;

beforeEach(() => {
  now = new Date('2026-11-01T10:00:00Z');
  service = new AuthService(createMemoryStore().uow, () => now);
});

describe('password hashing', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('Str0ngPass!');
    expect(await verifyPassword('Str0ngPass!', hash)).toBe(true);
    expect(await verifyPassword('wrong', hash)).toBe(false);
  });

  it('never stores the plain password and salts every hash', async () => {
    const a = await hashPassword('Str0ngPass!');
    const b = await hashPassword('Str0ngPass!');
    expect(a).not.toContain('Str0ngPass!');
    expect(a).not.toBe(b);
  });

  it('returns false for a malformed stored hash instead of throwing', async () => {
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });
});

describe('createUser', () => {
  it('creates a user without exposing the password hash', async () => {
    const u = await service.createUser(BRANCH, owner);
    expect(u).toMatchObject({ name: 'Ali Owner', role: 'OWNER', branchId: BRANCH, isActive: true });
    expect(JSON.stringify(u)).not.toContain('passwordHash');
    expect(JSON.stringify(u)).not.toContain('Str0ngPass!');
  });

  it('rejects a short password, empty name, empty login and bad role', async () => {
    await expect(service.createUser(BRANCH, { ...owner, password: 'short' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['WEAK_PASSWORD'] });
    await expect(service.createUser(BRANCH, { ...owner, name: ' ' })).rejects.toMatchObject({ details: ['NAME_REQUIRED'] });
    await expect(service.createUser(BRANCH, { ...owner, identifier: '' })).rejects.toMatchObject({ details: ['IDENTIFIER_REQUIRED'] });
    await expect(service.createUser(BRANCH, { ...owner, role: 'ADMIN' as never })).rejects.toMatchObject({ details: ['ROLE_INVALID'] });
  });

  it('rejects a cashier discount limit outside 0 to 100', async () => {
    await expect(service.createUser(BRANCH, { ...owner, role: 'CASHIER', maxDiscountPercent: 101 })).rejects.toMatchObject({ details: ['DISCOUNT_LIMIT_INVALID'] });
    await expect(service.createUser(BRANCH, { ...owner, role: 'CASHIER', maxDiscountPercent: -1 })).rejects.toMatchObject({ details: ['DISCOUNT_LIMIT_INVALID'] });
  });

  it('does not allow the same login twice, ignoring case', async () => {
    await service.createUser(BRANCH, { ...owner, identifier: 'Ali@Shop.pk' });
    await expect(service.createUser('branch-2', { ...owner, identifier: 'ali@shop.pk' })).rejects.toMatchObject({ code: 'IDENTIFIER_TAKEN' });
  });
});

describe('login', () => {
  beforeEach(async () => {
    await service.createUser(BRANCH, owner);
  });

  it('returns the user for the right login and password', async () => {
    const u = await service.login('0300-1234567', 'Str0ngPass!');
    expect(u).toMatchObject({ role: 'OWNER', branchId: BRANCH });
  });

  it('gives the same error for a wrong password and an unknown user', async () => {
    const wrong = await service.login('0300-1234567', 'nope').catch((e) => e);
    const unknown = await service.login('0999-0000000', 'nope').catch((e) => e);
    expect(wrong).toBeInstanceOf(AuthError);
    expect(wrong.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.code).toBe('INVALID_CREDENTIALS');
  });

  it('locks the account for 15 minutes after 5 wrong passwords', async () => {
    for (let i = 0; i < 5; i++) await service.login('0300-1234567', 'bad').catch(() => undefined);
    await expect(service.login('0300-1234567', 'Str0ngPass!')).rejects.toMatchObject({ code: 'ACCOUNT_LOCKED' });
    now = new Date(now.getTime() + 14 * 60_000);
    await expect(service.login('0300-1234567', 'Str0ngPass!')).rejects.toMatchObject({ code: 'ACCOUNT_LOCKED' });
    now = new Date(now.getTime() + 2 * 60_000);
    await expect(service.login('0300-1234567', 'Str0ngPass!')).resolves.toBeTruthy();
  });

  it('a successful login resets the failure count', async () => {
    for (let i = 0; i < 4; i++) await service.login('0300-1234567', 'bad').catch(() => undefined);
    await service.login('0300-1234567', 'Str0ngPass!');
    for (let i = 0; i < 4; i++) await service.login('0300-1234567', 'bad').catch(() => undefined);
    await expect(service.login('0300-1234567', 'Str0ngPass!')).resolves.toBeTruthy();
  });

  it('refuses a deactivated user with the generic error', async () => {
    const u = await service.createUser(BRANCH, { ...owner, identifier: 'cash@shop.pk', role: 'CASHIER' });
    await service.setActive(BRANCH, u.id, false);
    await expect(service.login('cash@shop.pk', 'Str0ngPass!')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });
});

describe('staff management', () => {
  it('lists only this branch’s staff', async () => {
    await service.createUser(BRANCH, owner);
    await service.createUser('branch-2', { ...owner, identifier: 'b2@shop.pk' });
    const list = await service.listUsers(BRANCH);
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty('passwordHash');
  });

  it('setActive returns NOT_FOUND for another branch’s user', async () => {
    const u = await service.createUser(BRANCH, owner);
    await expect(service.setActive('branch-2', u.id, false)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
