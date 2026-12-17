import { beforeEach, describe, expect, it } from 'vitest';
import { buildCore } from '../src/lib/app';

// The Activity Log page uses the same gate as Reports.tsx (reports.view) -- a cashier must not see
// other staff members' bills, discounts or returns, only owner/manager should.
describe('ActivityLog.tsx permission gating (reports.view)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('a cashier cannot see the activity log', async () => {
    localStorage.setItem('session', JSON.stringify({ token: 'tok-1', user: { id: 'u1', name: 'Cashier', role: 'CASHIER', branchId: 'b1' } }));
    const core = await buildCore();
    expect(core.session.can('reports.view')).toBe(false);
  });

  it('a manager and an owner can both see it', async () => {
    localStorage.setItem('session', JSON.stringify({ token: 'tok-2', user: { id: 'u2', name: 'Manager', role: 'MANAGER', branchId: 'b1' } }));
    expect((await buildCore()).session.can('reports.view')).toBe(true);

    localStorage.clear();
    localStorage.setItem('session', JSON.stringify({ token: 'tok-3', user: { id: 'u3', name: 'Owner', role: 'OWNER', branchId: 'b1' } }));
    expect((await buildCore()).session.can('reports.view')).toBe(true);
  });
});
