import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/service';
import { BootstrapError, createFirstOwner } from '../src/db/bootstrap';
import { createTestDatabase, type TestDatabase } from './pg-helper';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => db.close());
beforeEach(async () => db.reset());

const input = { branchName: 'Al-Madina General Store', name: 'Owner', identifier: 'Owner@Shop.pk', password: 'Str0ngPass!' };
const count = async (table: string) => Number((await db.store.pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

describe('createFirstOwner', () => {
  it('creates the shop (branch) and its owner, who can then log in', async () => {
    const { branchId, userId } = await createFirstOwner(db.store.pool, db.store.uow, input);
    expect(branchId).toBeTruthy();
    expect(userId).toBeTruthy();
    expect(await count('branches')).toBe(1);

    const user = await new AuthService(db.store.uow, () => new Date()).login('owner@shop.pk', input.password);
    expect(user.role).toBe('OWNER');
    expect(user.branchId).toBe(branchId);
  });

  it('refuses to run twice, so nobody can add a second owner by accident', async () => {
    await createFirstOwner(db.store.pool, db.store.uow, input);
    await expect(createFirstOwner(db.store.pool, db.store.uow, { ...input, identifier: 'other@shop.pk' })).rejects.toMatchObject({
      code: 'ALREADY_SET_UP',
    });
    expect(await count('branches')).toBe(1);
  });

  it('leaves no empty shop behind when the owner details are wrong', async () => {
    await expect(createFirstOwner(db.store.pool, db.store.uow, { ...input, password: 'weak' })).rejects.toBeInstanceOf(Error);
    expect(await count('branches')).toBe(0);
    expect(await count('users')).toBe(0);
  });

  it('needs a shop name', async () => {
    await expect(createFirstOwner(db.store.pool, db.store.uow, { ...input, branchName: '  ' })).rejects.toBeInstanceOf(BootstrapError);
  });
});
