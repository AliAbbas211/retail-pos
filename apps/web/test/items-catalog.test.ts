import { describe, expect, it, beforeEach } from 'vitest';
import { categoryIconKey } from '@retail-pos/core';
import { buildCore } from '../src/lib/app';

// Items.tsx (Manage Items) groups the catalog by category in a sidebar -- exactly the grouping
// categoryIconKey() already provides. This guards that grouping products.manage permission gating
// the page relies on, the two things the component can't get wrong without breaking the "Manage
// Dishes"-style redesign (sidebar category counts, and who gets the "+ Add New Item" tile).
describe('Items.tsx data flow (category grouping + permission gating)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('groups seeded products into the same categories the sidebar renders', async () => {
    const core = await buildCore();
    await core.cache.upsertProduct({ id: 'p1', name: 'Nestle Milk Pack 1L', unit: 'pc', salePrice: 32000, onHand: 10 });
    await core.cache.upsertProduct({ id: 'p2', name: 'Olpers Milk 1L', unit: 'pc', salePrice: 31000, onHand: 10 });
    await core.cache.upsertProduct({ id: 'p3', name: 'Lifebuoy Soap 115g', unit: 'pc', salePrice: 9000, onHand: 10 });

    const all = core.cache.products();
    const counts = new Map<string, number>();
    for (const p of all) {
      const key = categoryIconKey(p.name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(counts.get('dairy')).toBe(2);
    expect(counts.get('personalCare')).toBe(1);

    const dairyOnly = all.filter((p) => categoryIconKey(p.name) === 'dairy');
    expect(dairyOnly.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
  });

  it('a search term narrows the list the same way the page\'s search box does', async () => {
    const core = await buildCore();
    await core.cache.upsertProduct({ id: 'p1', name: 'Nestle Milk Pack 1L', unit: 'pc', salePrice: 32000, onHand: 10 });
    await core.cache.upsertProduct({ id: 'p2', name: 'Lifebuoy Soap 115g', unit: 'pc', salePrice: 9000, onHand: 10 });

    const results = core.cache.search('soap');
    expect(results.map((p) => p.id)).toEqual(['p2']);
  });

  it('keeps a purchase limit on a product through the cache, so the edit form can show it (a box/carton item limited to N per order)', async () => {
    const core = await buildCore();
    await core.cache.upsertProduct({ id: 'p1', name: 'Ghee Carton (12 tins)', unit: 'CARTON', salePrice: 560000, onHand: 4, purchaseLimit: { quantity: 5, period: 'PER_ORDER' } });
    const saved = core.cache.products().find((p) => p.id === 'p1');
    expect(saved?.purchaseLimit).toEqual({ quantity: 5, period: 'PER_ORDER' });
  });

  it('a cashier cannot manage items, but an owner can (gates the "+ Add New Item" tile)', async () => {
    localStorage.setItem('session', JSON.stringify({ token: 'tok-1', user: { id: 'u1', name: 'Cashier', role: 'CASHIER', branchId: 'b1' } }));
    const cashierCore = await buildCore();
    expect(cashierCore.session.can('products.view')).toBe(true);
    expect(cashierCore.session.can('products.manage')).toBe(false);

    localStorage.clear();
    localStorage.setItem('session', JSON.stringify({ token: 'tok-2', user: { id: 'u2', name: 'Owner', role: 'OWNER', branchId: 'b1' } }));
    const ownerCore = await buildCore();
    expect(ownerCore.session.can('products.manage')).toBe(true);
  });
});
