import { beforeEach, describe, expect, it } from 'vitest';
import { PASSWORD, buildTestApp, type TestContext } from './helpers';

let ctx: TestContext;

beforeEach(async () => {
  ctx = await buildTestApp();
});

describe('POST /auth/login', () => {
  it('returns a token and the user, never the hash', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/auth/login', payload: { identifier: 'owner@shop.pk', password: PASSWORD } });
    expect(res.statusCode).toBe(200);
    expect(res.json().token).toEqual(expect.any(String));
    expect(res.json().user).toMatchObject({ role: 'OWNER', branchId: 'branch-1' });
    expect(res.body).not.toContain('passwordHash');
  });

  it('401 for a wrong password', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/auth/login', payload: { identifier: 'owner@shop.pk', password: 'wrong' } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('INVALID_CREDENTIALS');
  });

  it('423 once the account is locked', async () => {
    for (let i = 0; i < 5; i++) {
      await ctx.app.inject({ method: 'POST', url: '/auth/login', payload: { identifier: 'owner@shop.pk', password: 'bad' } });
    }
    const res = await ctx.app.inject({ method: 'POST', url: '/auth/login', payload: { identifier: 'owner@shop.pk', password: PASSWORD } });
    expect(res.statusCode).toBe(423);
  });

  it('400 when fields are missing', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/auth/login', payload: { identifier: 'owner@shop.pk' } });
    expect(res.statusCode).toBe(400);
  });
});

describe('GET /auth/me', () => {
  it('returns the signed-in user', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/auth/me', headers: await ctx.as('cashier') });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ role: 'CASHIER', permissions: ['products.view', 'sales.create', 'discount.give'] });
  });

  it('401 without a token or with a bad one', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/auth/me' })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: 'Bearer abc.def.ghi' } })).statusCode).toBe(401);
  });

  it('401 after the user is deactivated, even with an old token', async () => {
    const headers = await ctx.as('cashier');
    const staff = (await ctx.app.inject({ method: 'GET', url: '/users', headers: await ctx.as('owner') })).json();
    const cashier = staff.find((u: { role: string }) => u.role === 'CASHIER');
    await ctx.app.inject({ method: 'PATCH', url: `/users/${cashier.id}/active`, headers: await ctx.as('owner'), payload: { isActive: false } });
    expect((await ctx.app.inject({ method: 'GET', url: '/auth/me', headers })).statusCode).toBe(401);
  });
});

describe('staff endpoints', () => {
  const newCashier = { name: 'Bilal', identifier: 'bilal@shop.pk', password: PASSWORD, role: 'CASHIER', maxDiscountPercent: 5 };

  it('owner can add staff into their own branch', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/users', headers: await ctx.as('owner'), payload: newCashier });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: 'Bilal', role: 'CASHIER', branchId: 'branch-1', maxDiscountPercent: 5 });
  });

  it('manager and cashier get 403 on staff endpoints', async () => {
    for (const who of ['manager', 'cashier'] as const) {
      expect((await ctx.app.inject({ method: 'POST', url: '/users', headers: await ctx.as(who), payload: newCashier })).statusCode).toBe(403);
      expect((await ctx.app.inject({ method: 'GET', url: '/users', headers: await ctx.as(who) })).statusCode).toBe(403);
    }
  });

  it('409 for a login that is already used, 400 for a weak password', async () => {
    const headers = await ctx.as('owner');
    await ctx.app.inject({ method: 'POST', url: '/users', headers, payload: newCashier });
    expect((await ctx.app.inject({ method: 'POST', url: '/users', headers, payload: newCashier })).statusCode).toBe(409);
    expect((await ctx.app.inject({ method: 'POST', url: '/users', headers, payload: { ...newCashier, identifier: 'x@shop.pk', password: '123' } })).statusCode).toBe(400);
  });

  it('owner cannot deactivate themselves', async () => {
    const headers = await ctx.as('owner');
    const me = (await ctx.app.inject({ method: 'GET', url: '/auth/me', headers })).json();
    const res = await ctx.app.inject({ method: 'PATCH', url: `/users/${me.id}/active`, headers, payload: { isActive: false } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('CANNOT_DEACTIVATE_SELF');
  });

  it('owner of another branch cannot see or change this branch’s staff', async () => {
    const other = await ctx.as('otherBranchOwner');
    const list = (await ctx.app.inject({ method: 'GET', url: '/users', headers: other })).json();
    expect(list.map((u: { branchId: string }) => u.branchId)).toEqual(['branch-2']);
    const staff = (await ctx.app.inject({ method: 'GET', url: '/users', headers: await ctx.as('owner') })).json();
    const res = await ctx.app.inject({ method: 'PATCH', url: `/users/${staff[0].id}/active`, headers: other, payload: { isActive: false } });
    expect(res.statusCode).toBe(404);
  });
});
