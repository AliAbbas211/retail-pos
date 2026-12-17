import { describe, expect, it, beforeEach } from 'vitest';
import { canTransition, type OrderStatus } from '@retail-pos/core';
import { buildCore } from '../src/lib/app';
import { actionsFor } from '../src/pages/Orders';

const ALL_STATUSES: OrderStatus[] = ['PENDING', 'ACCEPTED', 'READY', 'COMPLETED', 'REJECTED', 'CANCELLED'];

// Orders.tsx only shows an action button when the server would actually accept that transition --
// a mismatch here would mean a staff member sees a button that silently fails (or is missing a
// button for a move they should be able to make). This checks actionsFor() against core's own
// canTransition(), the same rule the server enforces, for every status.
describe('Orders.tsx actionsFor() matches core.canTransition() exactly', () => {
  for (const status of ALL_STATUSES) {
    it(`${status}: every shown action is a transition the server allows, and no allowed one is missing`, () => {
      const shown = actionsFor(status).map((a) => a.to);
      const allowed = ALL_STATUSES.filter((to) => canTransition(status, to));
      expect(shown.sort()).toEqual(allowed.sort());
    });
  }
});

describe('Orders.tsx permission gating (orders.manage)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('a cashier cannot manage the online-order queue', async () => {
    localStorage.setItem('session', JSON.stringify({ token: 'tok-1', user: { id: 'u1', name: 'Cashier', role: 'CASHIER', branchId: 'b1' } }));
    const core = await buildCore();
    expect(core.session.can('orders.manage')).toBe(false);
  });

  it('a manager and an owner can both manage it', async () => {
    localStorage.setItem('session', JSON.stringify({ token: 'tok-2', user: { id: 'u2', name: 'Manager', role: 'MANAGER', branchId: 'b1' } }));
    const managerCore = await buildCore();
    expect(managerCore.session.can('orders.manage')).toBe(true);

    localStorage.clear();
    localStorage.setItem('session', JSON.stringify({ token: 'tok-3', user: { id: 'u3', name: 'Owner', role: 'OWNER', branchId: 'b1' } }));
    const ownerCore = await buildCore();
    expect(ownerCore.session.can('orders.manage')).toBe(true);
  });
});
