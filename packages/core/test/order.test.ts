import { describe, expect, it } from 'vitest';
import { calculateOrder, canTransition, validateOrderLimits, type OrderItemInput, type OrderLimitContext } from '../src/order';
import { rs } from '../src/money';

const item = (over: Partial<OrderItemInput> = {}): OrderItemInput => ({
  productId: 'p1',
  name: 'Item',
  unitPrice: rs(100),
  quantity: 1,
  ...over,
});

describe('calculateOrder()', () => {
  it('sums line totals, item count and subtotal', () => {
    const r = calculateOrder([
      item({ productId: 'a', name: 'Tapal Danedar 100gm', unitPrice: rs(150), quantity: 4 }),
      item({ productId: 'b', name: 'Daal 2kg', unitPrice: rs(111), quantity: 6 }),
    ]);
    expect(r.lines.map((l) => l.lineTotal)).toEqual([rs(600), rs(666)]);
    expect(r.subtotal).toBe(rs(1_266));
    expect(r.itemCount).toBe(10);
  });

  it('supports fractional quantities for loose items', () => {
    const r = calculateOrder([item({ unitPrice: rs(240), quantity: 0.5 })]);
    expect(r.lines[0]?.lineTotal).toBe(rs(120));
  });

  it('rejects an empty order', () => {
    expect(() => calculateOrder([])).toThrow();
  });

  it('rejects non-positive quantity or non-integer paisa price', () => {
    expect(() => calculateOrder([item({ quantity: 0 })])).toThrow();
    expect(() => calculateOrder([item({ quantity: -1 })])).toThrow();
    expect(() => calculateOrder([item({ unitPrice: 10.5 })])).toThrow();
  });
});

describe('validateOrderLimits()', () => {
  const limitCtx = (over: Partial<OrderLimitContext> = {}): OrderLimitContext => ({
    productId: 'p1',
    alreadyBoughtToday: 0,
    ...over,
  });

  it('passes when there is no limit on the product', () => {
    const r = validateOrderLimits([item({ quantity: 50 })], [limitCtx()]);
    expect(r.valid).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it('rejects a quantity over a PER_ORDER limit', () => {
    const r = validateOrderLimits(
      [item({ quantity: 6 })],
      [limitCtx({ limit: { quantity: 5, period: 'PER_ORDER' } })],
    );
    expect(r.valid).toBe(false);
    expect(r.errors).toEqual([{ code: 'PURCHASE_LIMIT_EXCEEDED', productId: 'p1', allowed: 5 }]);
  });

  it('subtracts what was already bought today for a PER_DAY limit', () => {
    const ok = validateOrderLimits(
      [item({ quantity: 2 })],
      [limitCtx({ limit: { quantity: 5, period: 'PER_DAY' }, alreadyBoughtToday: 3 })],
    );
    expect(ok.valid).toBe(true);

    const exceeded = validateOrderLimits(
      [item({ quantity: 3 })],
      [limitCtx({ limit: { quantity: 5, period: 'PER_DAY' }, alreadyBoughtToday: 3 })],
    );
    expect(exceeded.valid).toBe(false);
    expect(exceeded.errors).toEqual([{ code: 'PURCHASE_LIMIT_EXCEEDED', productId: 'p1', allowed: 2 }]);
  });

  it('flags a non-positive quantity directly, without needing a limit', () => {
    const r = validateOrderLimits([item({ quantity: 0 })], [limitCtx()]);
    expect(r.valid).toBe(false);
    expect(r.errors).toEqual([{ code: 'QUANTITY_INVALID', productId: 'p1' }]);
  });

  it('checks each line against its own product context', () => {
    const r = validateOrderLimits(
      [item({ productId: 'a', quantity: 10 }), item({ productId: 'b', quantity: 1 })],
      [limitCtx({ productId: 'a', limit: { quantity: 5, period: 'PER_ORDER' } }), limitCtx({ productId: 'b' })],
    );
    expect(r.valid).toBe(false);
    expect(r.errors).toEqual([{ code: 'PURCHASE_LIMIT_EXCEEDED', productId: 'a', allowed: 5 }]);
  });
});

describe('canTransition()', () => {
  it('allows the normal lifecycle', () => {
    expect(canTransition('PENDING', 'ACCEPTED')).toBe(true);
    expect(canTransition('ACCEPTED', 'READY')).toBe(true);
    expect(canTransition('READY', 'COMPLETED')).toBe(true);
  });

  it('allows rejecting or cancelling while still pending/accepted/ready', () => {
    expect(canTransition('PENDING', 'REJECTED')).toBe(true);
    expect(canTransition('PENDING', 'CANCELLED')).toBe(true);
    expect(canTransition('ACCEPTED', 'CANCELLED')).toBe(true);
    expect(canTransition('READY', 'CANCELLED')).toBe(true);
  });

  it('rejects moving backwards or skipping a step', () => {
    expect(canTransition('ACCEPTED', 'PENDING')).toBe(false);
    expect(canTransition('PENDING', 'READY')).toBe(false);
    expect(canTransition('PENDING', 'COMPLETED')).toBe(false);
  });

  it('is final once completed, rejected or cancelled', () => {
    expect(canTransition('COMPLETED', 'PENDING')).toBe(false);
    expect(canTransition('REJECTED', 'ACCEPTED')).toBe(false);
    expect(canTransition('CANCELLED', 'ACCEPTED')).toBe(false);
  });
});
