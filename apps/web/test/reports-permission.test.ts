import { describe, expect, it, beforeEach } from 'vitest';
import { buildCore } from '../src/lib/app';

// Reports.tsx (new "Reports" nav item + page) gates itself entirely on 'reports.view', the same
// permission the existing Dashboard already uses. This guards that gate for every role, since a
// cashier seeing shop-wide sales/profit figures would be a real information leak, not just a UI bug.
describe('Reports.tsx permission gating (reports.view)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('a cashier cannot see reports', async () => {
    localStorage.setItem('session', JSON.stringify({ token: 'tok-1', user: { id: 'u1', name: 'Cashier', role: 'CASHIER', branchId: 'b1' } }));
    const core = await buildCore();
    expect(core.session.can('reports.view')).toBe(false);
  });

  it('a manager and an owner can both see reports', async () => {
    localStorage.setItem('session', JSON.stringify({ token: 'tok-2', user: { id: 'u2', name: 'Manager', role: 'MANAGER', branchId: 'b1' } }));
    const managerCore = await buildCore();
    expect(managerCore.session.can('reports.view')).toBe(true);

    localStorage.clear();
    localStorage.setItem('session', JSON.stringify({ token: 'tok-3', user: { id: 'u3', name: 'Owner', role: 'OWNER', branchId: 'b1' } }));
    const ownerCore = await buildCore();
    expect(ownerCore.session.can('reports.view')).toBe(true);
  });
});
