import { describe, expect, it } from 'vitest';
import { buildOrderNote } from '../src/lib/customer/order-note';

describe('buildOrderNote', () => {
  it('is just the fulfillment label when the customer left no note', () => {
    expect(buildOrderNote('Delivery', '')).toBe('Delivery');
    expect(buildOrderNote('Pickup', '   ')).toBe('Pickup');
  });

  it('prefixes the label onto a typed note, trimmed', () => {
    expect(buildOrderNote('Delivery', '  Ring the bell twice  ')).toBe('Delivery: Ring the bell twice');
  });
});
