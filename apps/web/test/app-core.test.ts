import { describe, expect, it, beforeEach } from 'vitest';
import { buildCore, DEFAULT_API_URL } from '../src/lib/app';

// The cashier flow now runs on the web app (not just the native app), so the web's
// Core must be offline-capable the same way: it needs a LocalCache/Outbox/LocalShop,
// not just the old online-only transport. This guards that rewrite.
describe('buildCore (web)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('builds an offline-capable core backed by localStorage, starting signed out', async () => {
    const core = await buildCore();

    expect(core.apiUrl).toBe(DEFAULT_API_URL);
    // Offline-sale pieces the native app already relies on, now present on web too.
    expect(core.shop).toBeDefined();
    expect(typeof core.shop.sell).toBe('function');
    expect(core.outbox).toBeDefined();
    expect(core.cache).toBeDefined();
    expect(core.client).toBeDefined();
    expect(core.catalog).toBeDefined();
    expect(core.directSale).toBeDefined();
    expect(typeof core.directSale.sell).toBe('function');

    // No one has logged in yet on a fresh browser profile.
    expect(core.session.token()).toBeUndefined();
  });

  it('reuses the token already saved in this browser, across a rebuild', async () => {
    // Mirrors what Session.login() itself writes, so a page refresh (a fresh buildCore()
    // call reading the same localStorage) must not log the cashier out mid-shift.
    localStorage.setItem(
      'session',
      JSON.stringify({ token: 'tok-123', user: { id: 'u1', name: 'Cashier', role: 'cashier', branchId: 'b1' } }),
    );

    const core = await buildCore();
    expect(core.session.token()).toBe('tok-123');
  });
});
