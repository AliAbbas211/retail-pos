import { describe, expect, it } from 'vitest';
import { cartReducer, cartCount, emptyCart, toQuoteInput, type CartAction, type CartState } from '../src';

const run = (...actions: CartAction[]): CartState => actions.reduce(cartReducer, emptyCart);

describe('cart', () => {
  it('starts empty', () => {
    expect(emptyCart.lines).toEqual([]);
    expect(cartCount(emptyCart)).toBe(0);
  });

  it('adding the same product again adds to its line (scanning twice = 2 pieces)', () => {
    const c = run({ type: 'add', productId: 'a' }, { type: 'add', productId: 'b' }, { type: 'add', productId: 'a' });
    expect(c.lines).toEqual([{ productId: 'a', quantity: 2 }, { productId: 'b', quantity: 1 }]);
    expect(cartCount(c)).toBe(3);
  });

  it('can add a given quantity, including loose weight, without floating-point dust', () => {
    const c = run({ type: 'add', productId: 'a', quantity: 0.1 }, { type: 'add', productId: 'a', quantity: 0.2 });
    expect(c.lines[0]?.quantity).toBe(0.3);
  });

  it('ignores a quantity that makes no sense', () => {
    expect(run({ type: 'add', productId: 'a', quantity: 0 }).lines).toEqual([]);
    expect(run({ type: 'add', productId: 'a', quantity: -1 }).lines).toEqual([]);
    expect(run({ type: 'add', productId: 'a', quantity: NaN }).lines).toEqual([]);
  });

  it('setQuantity changes the line; zero or less removes it', () => {
    const c = run({ type: 'add', productId: 'a' }, { type: 'setQuantity', productId: 'a', quantity: 5 });
    expect(c.lines[0]?.quantity).toBe(5);
    expect(run({ type: 'add', productId: 'a' }, { type: 'setQuantity', productId: 'a', quantity: 0 }).lines).toEqual([]);
    expect(run({ type: 'setQuantity', productId: 'zzz', quantity: 3 }).lines).toEqual([]);
  });

  it('remove takes a line out', () => {
    expect(run({ type: 'add', productId: 'a' }, { type: 'add', productId: 'b' }, { type: 'remove', productId: 'a' }).lines.map((l) => l.productId)).toEqual(['b']);
  });

  it('line discount can be set and cleared', () => {
    const d = { type: 'percent' as const, value: 10 };
    const c = run({ type: 'add', productId: 'a' }, { type: 'setLineDiscount', productId: 'a', discount: d });
    expect(c.lines[0]).toEqual({ productId: 'a', quantity: 1, discount: d });
    expect(run({ type: 'add', productId: 'a' }, { type: 'setLineDiscount', productId: 'a', discount: d }, { type: 'setLineDiscount', productId: 'a', discount: undefined }).lines[0]).toEqual({ productId: 'a', quantity: 1 });
  });

  it('bill discount and customer', () => {
    const c = run({ type: 'setBillDiscount', discount: { type: 'fixed', value: 5000 } }, { type: 'setCustomer', customerId: 'c1' });
    expect(c.billDiscount).toEqual({ type: 'fixed', value: 5000 });
    expect(c.customerId).toBe('c1');
    const cleared = [{ type: 'setBillDiscount', discount: undefined }, { type: 'setCustomer', customerId: undefined }].reduce(cartReducer as never, c) as CartState;
    expect(cleared.billDiscount).toBeUndefined();
    expect(cleared.customerId).toBeUndefined();
  });

  it('clear empties everything', () => {
    expect(run({ type: 'add', productId: 'a' }, { type: 'setCustomer', customerId: 'c1' }, { type: 'clear' })).toEqual(emptyCart);
  });

  it('does not change the old state (the screen relies on that)', () => {
    const before = run({ type: 'add', productId: 'a' });
    const snapshot = JSON.stringify(before);
    cartReducer(before, { type: 'add', productId: 'a' });
    cartReducer(before, { type: 'remove', productId: 'a' });
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it('turns into what LocalShop.quote wants', () => {
    const c = run({ type: 'add', productId: 'a', quantity: 2 }, { type: 'setBillDiscount', discount: { type: 'percent', value: 5 } });
    expect(toQuoteInput(c)).toEqual({ items: [{ productId: 'a', quantity: 2 }], billDiscount: { type: 'percent', value: 5 } });
    expect(toQuoteInput(emptyCart)).toEqual({ items: [] });
  });
});

describe('setPrice (a lower price typed in at the counter)', () => {
  const withTea = cartReducer(emptyCart, { type: 'add', productId: 'tea', quantity: 3 });

  it('keeps the typed price on the line, and keeps it when the quantity changes', () => {
    const priced = cartReducer(withTea, { type: 'setPrice', productId: 'tea', unitPrice: 14000 });
    expect(priced.lines[0]?.unitPrice).toBe(14000);
    expect(cartReducer(priced, { type: 'setQuantity', productId: 'tea', quantity: 5 }).lines[0]).toMatchObject({ quantity: 5, unitPrice: 14000 });
    expect(cartReducer(priced, { type: 'add', productId: 'tea' }).lines[0]).toMatchObject({ quantity: 4, unitPrice: 14000 });
  });

  it('goes back to the shelf price when cleared', () => {
    const priced = cartReducer(withTea, { type: 'setPrice', productId: 'tea', unitPrice: 14000 });
    expect(cartReducer(priced, { type: 'setPrice', productId: 'tea', unitPrice: undefined }).lines[0]).not.toHaveProperty('unitPrice');
  });

  it('ignores a product that is not in the cart', () => {
    expect(cartReducer(withTea, { type: 'setPrice', productId: 'zzz', unitPrice: 1 })).toBe(withTea);
  });

  it('replaces a discount already on the line, so the cut is not counted twice', () => {
    const disc = cartReducer(withTea, { type: 'setLineDiscount', productId: 'tea', discount: { type: 'percent', value: 5 } });
    const priced = cartReducer(disc, { type: 'setPrice', productId: 'tea', unitPrice: 14000 });
    expect(priced.lines[0]).not.toHaveProperty('discount');
  });

  it('load replaces the whole cart in one go (bringing a held bill back onto the screen)', () => {
    const held: CartState = { lines: [{ productId: 'tea', quantity: 2 }], customerId: 'c1', billDiscount: { type: 'fixed', value: 5000 } };
    expect(cartReducer(withTea, { type: 'load', cart: held })).toEqual(held);
    expect(cartReducer(held, { type: 'load', cart: emptyCart })).toEqual(emptyCart);
  });
});

