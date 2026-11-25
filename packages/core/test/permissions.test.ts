import { describe, expect, it } from 'vitest';
import { PERMISSIONS, can, permissionsFor, type Permission, type Role } from '../src/permissions';

describe('can', () => {
  it('owner can do everything', () => {
    for (const p of PERMISSIONS) expect(can('OWNER', p)).toBe(true);
  });

  it('manager manages items, stock, refunds, orders and reports but not staff or settings', () => {
    const allowed: Permission[] = ['products.view', 'products.manage', 'stock.adjust', 'sales.create', 'sales.refund', 'discount.give', 'reports.view', 'orders.manage'];
    for (const p of allowed) expect(can('MANAGER', p)).toBe(true);
    expect(can('MANAGER', 'users.manage')).toBe(false);
    expect(can('MANAGER', 'settings.manage')).toBe(false);
  });

  it('cashier can only view items, bill and give discounts', () => {
    expect(permissionsFor('CASHIER').sort()).toEqual(['discount.give', 'products.view', 'sales.create']);
    expect(can('CASHIER', 'products.manage')).toBe(false);
    expect(can('CASHIER', 'stock.adjust')).toBe(false);
    expect(can('CASHIER', 'sales.refund')).toBe(false);
    expect(can('CASHIER', 'reports.view')).toBe(false);
  });

  it('an unknown role has no permissions', () => {
    expect(can('HACKER' as Role, 'products.view')).toBe(false);
    expect(permissionsFor('HACKER' as Role)).toEqual([]);
  });
});
