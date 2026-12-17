// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { emptyCart } from '@retail-pos/pos-kit';
import { holdBill, listHeldBills, removeHeldBill } from '../src/lib/held-bills';

describe('held bills (set a sale aside to serve the next customer, come back to it later)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('starts empty', () => {
    expect(listHeldBills()).toEqual([]);
  });

  it('holding a bill gives it an id and the time it was held, and it shows up in the list', () => {
    const held = holdBill({ cart: { lines: [{ productId: 'tea', quantity: 2 }] }, discKind: 'fixed', discText: '' });
    expect(held.id).toBeTruthy();
    expect(held.heldAt).toBeTruthy();
    expect(listHeldBills()).toHaveLength(1);
    expect(listHeldBills()[0]?.cart.lines).toEqual([{ productId: 'tea', quantity: 2 }]);
  });

  it('keeps the bill-discount text and the customer label, so resuming looks exactly as it did', () => {
    holdBill({ cart: { lines: [{ productId: 'tea', quantity: 1 }], customerId: 'c1' }, discKind: 'percent', discText: '10', customerLabel: 'Imran (0300...)' });
    const [bill] = listHeldBills();
    expect(bill?.discKind).toBe('percent');
    expect(bill?.discText).toBe('10');
    expect(bill?.customerLabel).toBe('Imran (0300...)');
  });

  it('newest held bill shows first', () => {
    const first = holdBill({ cart: emptyCart, discKind: 'fixed', discText: '' });
    const second = holdBill({ cart: emptyCart, discKind: 'fixed', discText: '' });
    expect(listHeldBills().map((b) => b.id)).toEqual([second.id, first.id]);
  });

  it('resuming (or discarding) removes it from the list, and leaves the others untouched', () => {
    const a = holdBill({ cart: emptyCart, discKind: 'fixed', discText: '' });
    const b = holdBill({ cart: emptyCart, discKind: 'fixed', discText: '' });
    removeHeldBill(a.id);
    expect(listHeldBills().map((x) => x.id)).toEqual([b.id]);
  });

  it('survives being read back after a restart (same browser storage)', () => {
    holdBill({ cart: { lines: [{ productId: 'rice', quantity: 5 }] }, discKind: 'fixed', discText: '' });
    // A fresh read from the same storage, simulating a page reload.
    expect(listHeldBills()[0]?.cart.lines[0]?.productId).toBe('rice');
  });

  it('ignores corrupted storage instead of throwing', () => {
    localStorage.setItem('heldBills', 'not json');
    expect(listHeldBills()).toEqual([]);
  });
});
