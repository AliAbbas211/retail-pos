import { describe, expect, it } from 'vitest';
import { cartReducer, emptyCart, toQuoteInput } from '@retail-pos/pos-kit';
import { buildCore } from '../src/lib/app';
import { isQuickSaleProduct, quickSaleProductInput } from '../src/lib/quick-sale';

describe('quickSaleProductInput', () => {
  it('turns a typed Rs amount into a one-off product priced at exactly that amount', () => {
    const input = quickSaleProductInput('150', 'Quick Sale');
    expect(input).toEqual({ name: 'Quick Sale', unit: 'pc', costPrice: 0, salePrice: 15000, openingStock: 1 });
  });

  it('accepts a decimal amount', () => {
    expect(quickSaleProductInput('99.50', 'Quick Sale')?.salePrice).toBe(9950);
  });

  it('rejects blank, zero, negative, or unparsable text', () => {
    for (const bad of ['', '0', '-5', 'abc']) {
      expect(quickSaleProductInput(bad, 'Quick Sale')).toBeUndefined();
    }
  });
});

/**
 * The whole point of making a one-off product instead of faking a discount on an existing one: no
 * discount is involved at all, so a cashier's discount-limit (often 0%) never blocks it, and the
 * line totals exactly the typed amount -- this guards that invariant through the real cart+quote
 * path, the way addQuickItem() in Sale.tsx actually uses it (create product, then cart 'add').
 */
describe('Quick Rs item in the cart (Sale.tsx data flow)', () => {
  it('quotes at exactly the typed amount, with no discount needed', async () => {
    const core = await buildCore();
    const input = quickSaleProductInput('250', 'Quick Sale');
    if (!input) throw new Error('expected a valid input');
    await core.cache.upsertProduct({ id: 'q1', name: input.name, unit: input.unit, salePrice: input.salePrice, onHand: input.openingStock });

    let cart = emptyCart;
    cart = cartReducer(cart, { type: 'add', productId: 'q1', quantity: 1 });
    const quote = core.shop.quote(toQuoteInput(cart));

    expect(quote.netTotal).toBe(25000);
    expect(quote.lines[0]?.discount).toBeUndefined();
  });
});

describe('isQuickSaleProduct', () => {
  it('matches only the exact name Quick Rs creates products under', () => {
    expect(isQuickSaleProduct('Quick Sale')).toBe(true);
    expect(isQuickSaleProduct('Lays Chips')).toBe(false);
    expect(isQuickSaleProduct('Quick Sale Item')).toBe(false);
    expect(isQuickSaleProduct('')).toBe(false);
  });
});
