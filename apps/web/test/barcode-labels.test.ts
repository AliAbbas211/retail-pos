import { describe, expect, it } from 'vitest';
import { expandLabels, type LabelSpec } from '../src/lib/barcode-labels';

const spec = (over: Partial<LabelSpec> = {}): LabelSpec => ({ id: 'p1', name: 'Cooking Oil', barcode: '12345', price: 15000, qty: 1, ...over });

describe('expandLabels', () => {
  it('repeats an item once per requested copy, in order', () => {
    const out = expandLabels([spec({ id: 'p1', qty: 3 }), spec({ id: 'p2', qty: 1 })]);
    expect(out.map((l) => l.id)).toEqual(['p1', 'p1', 'p1', 'p2']);
  });

  it('drops an item whose qty is zero, negative, or not a finite number', () => {
    const out = expandLabels([spec({ id: 'a', qty: 0 }), spec({ id: 'b', qty: -2 }), spec({ id: 'c', qty: NaN }), spec({ id: 'd', qty: 2 })]);
    expect(out.map((l) => l.id)).toEqual(['d', 'd']);
  });

  it('floors a fractional qty', () => {
    const out = expandLabels([spec({ id: 'e', qty: 2.9 })]);
    expect(out).toHaveLength(2);
  });
});
