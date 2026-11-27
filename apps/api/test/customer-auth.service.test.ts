import { beforeEach, describe, expect, it } from 'vitest';
import { BRANCH, makeWorld } from './fixtures';

let w: Awaited<ReturnType<typeof makeWorld>>;
beforeEach(async () => {
  w = await makeWorld();
});

const register = (over: Partial<{ name: string; phone: string; password: string }> = {}) =>
  w.customerAuth.register(BRANCH, { name: 'Bilal Khan', phone: '0333-1234567', password: 'secret123', ...over });

describe('customer registration', () => {
  it('creates an account and a matching customer record, without leaking the password hash', async () => {
    const account = await register();
    expect(account).not.toHaveProperty('passwordHash');
    expect(account).toMatchObject({ branchId: BRANCH, phone: '0333-1234567' });
    const customer = await w.customers.getCustomer(BRANCH, account.customerId);
    expect(customer).toMatchObject({ name: 'Bilal Khan', phone: '0333-1234567' });
  });

  it('links to an existing walk-in customer with the same phone instead of making a duplicate', async () => {
    const existing = await w.customers.createCustomer(BRANCH, { name: 'Bilal Khan (shop entry)', phone: '0333-9999999' });
    const account = await register({ phone: '0333-9999999' });
    expect(account.customerId).toBe(existing.id);
    expect((await w.customers.listCustomers(BRANCH, {})).filter((c) => c.phone === '0333-9999999')).toHaveLength(1);
  });

  it.each([
    ['blank name', { name: '  ' }, 'VALIDATION_FAILED', ['NAME_REQUIRED']],
    ['blank phone', { phone: '  ' }, 'VALIDATION_FAILED', ['PHONE_REQUIRED']],
    ['short password', { password: 'short1' }, 'VALIDATION_FAILED', ['WEAK_PASSWORD']],
  ] as const)('rejects: %s', async (_label, over, code, details) => {
    await expect(register(over)).rejects.toMatchObject({ code, details });
  });

  it('refuses a phone already registered', async () => {
    await register();
    await expect(register({ name: 'Someone Else' })).rejects.toMatchObject({ code: 'PHONE_TAKEN' });
  });
});

describe('customer login', () => {
  it('logs in with the right phone and password', async () => {
    const account = await register();
    const logged = await w.customerAuth.login('0333-1234567', 'secret123');
    expect(logged.id).toBe(account.id);
  });

  it('rejects a wrong password or an unregistered phone', async () => {
    await register();
    await expect(w.customerAuth.login('0333-1234567', 'wrongpass')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(w.customerAuth.login('0300-0000000', 'secret123')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('findById returns the account for a valid id and undefined otherwise', async () => {
    const account = await register();
    expect(await w.customerAuth.findById(account.id)).toMatchObject({ phone: '0333-1234567' });
    expect(await w.customerAuth.findById('nope')).toBeUndefined();
  });

  it('locks the account for 15 minutes after 5 wrong passwords, same as staff login', async () => {
    await register();
    for (let i = 0; i < 5; i++) await w.customerAuth.login('0333-1234567', 'wrong').catch(() => undefined);
    await expect(w.customerAuth.login('0333-1234567', 'secret123')).rejects.toMatchObject({ code: 'ACCOUNT_LOCKED' });
    w.clock.now = new Date(w.clock.now.getTime() + 14 * 60_000);
    await expect(w.customerAuth.login('0333-1234567', 'secret123')).rejects.toMatchObject({ code: 'ACCOUNT_LOCKED' });
    w.clock.now = new Date(w.clock.now.getTime() + 2 * 60_000);
    await expect(w.customerAuth.login('0333-1234567', 'secret123')).resolves.toBeTruthy();
  });

  it('a successful login resets the failure count', async () => {
    await register();
    for (let i = 0; i < 4; i++) await w.customerAuth.login('0333-1234567', 'wrong').catch(() => undefined);
    await w.customerAuth.login('0333-1234567', 'secret123');
    for (let i = 0; i < 4; i++) await w.customerAuth.login('0333-1234567', 'wrong').catch(() => undefined);
    await expect(w.customerAuth.login('0333-1234567', 'secret123')).resolves.toBeTruthy();
  });

  it('never leaks the lockout bookkeeping in the account view', async () => {
    const account = await register();
    expect(account).not.toHaveProperty('failedAttempts');
    expect(account).not.toHaveProperty('lockedUntil');
    const found = await w.customerAuth.findById(account.id);
    expect(found).not.toHaveProperty('failedAttempts');
    expect(found).not.toHaveProperty('lockedUntil');
  });
});
