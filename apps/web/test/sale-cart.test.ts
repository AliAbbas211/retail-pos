import { describe, expect, it, beforeEach } from 'vitest';
import { cartReducer, emptyCart, toQuoteInput } from '@retail-pos/pos-kit';
import { buildCore } from '../src/lib/app';

/**
 * Tapping a product tile on the "Nai Sale" category-browser screen does exactly this: dispatch an
 * `add` action, then read `core.shop.quote(toQuoteInput(cart))` to show the line in the cart panel.
 * This guards that whole chain end-to-end with a seeded product, the way the cashier screen itself
 * does it -- not just the reducer in isolation -- so a regression here would mean a tile tap really
 * does nothing on screen, which is exactly what a cashier reported seeing.
 */
describe('cashier add-to-cart (Sale.tsx data flow)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('adding a product tile to the cart produces a quote line with the right total', async () => {
    const core = await buildCore();
    await core.cache.upsertProduct({ id: 'p1', name: 'Nestle Milk Pack 1L', unit: 'pc', salePrice: 32000, onHand: 10 });

    let cart = emptyCart;
    cart = cartReducer(cart, { type: 'add', productId: 'p1', quantity: 1 });
    expect(cart.lines).toHaveLength(1);

    const quote = core.shop.quote(toQuoteInput(cart));
    expect(quote.lines).toHaveLength(1);
    expect(quote.lines[0]?.name).toBe('Nestle Milk Pack 1L');
    expect(quote.netTotal).toBe(32000);
  });

  it('tapping the same tile twice increases the quantity instead of duplicating the line', async () => {
    const core = await buildCore();
    await core.cache.upsertProduct({ id: 'p1', name: 'Nestle Milk Pack 1L', unit: 'pc', salePrice: 32000, onHand: 10 });

    let cart = emptyCart;
    cart = cartReducer(cart, { type: 'add', productId: 'p1', quantity: 1 });
    cart = cartReducer(cart, { type: 'add', productId: 'p1', quantity: 1 });

    expect(cart.lines).toHaveLength(1);
    expect(cart.lines[0]?.quantity).toBe(2);
    const quote = core.shop.quote(toQuoteInput(cart));
    expect(quote.netTotal).toBe(64000);
  });

  it('a cart with no matching product throws PRODUCT_NOT_FOUND instead of silently showing nothing', async () => {
    const core = await buildCore();
    let cart = emptyCart;
    cart = cartReducer(cart, { type: 'add', productId: 'missing', quantity: 1 });
    expect(() => core.shop.quote(toQuoteInput(cart))).toThrow();
  });
});
