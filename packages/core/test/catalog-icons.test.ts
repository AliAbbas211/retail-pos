import { describe, expect, it } from 'vitest';
import { categoryIconKey, categoryPhotoUrl, nameMatchedPhotoUrl, swatchFor, vividPalette } from '../src/catalog-icons';

describe('categoryIconKey()', () => {
  it('recognises common retail categories from the product name', () => {
    expect(categoryIconKey('Lays Classic Salted Chips 48g')).toBe('snack');
    expect(categoryIconKey('Nestle Milk Pack 1L UHT')).toBe('dairy');
    expect(categoryIconKey('Coca-Cola 1.5L')).toBe('drink');
    expect(categoryIconKey('National Basmati Rice 5kg')).toBe('grocery');
    expect(categoryIconKey('Lifebuoy Soap 115g')).toBe('personalCare');
    expect(categoryIconKey('Surf Excel Powder 1kg')).toBe('household');
    expect(categoryIconKey('Shan Chicken Biryani Masala 50g')).toBe('spice');
    expect(categoryIconKey('Eggs Dozen Farm Fresh')).toBe('egg');
  });

  it('is case-insensitive', () => {
    expect(categoryIconKey('TAPAL DANEDAR TEA 190G')).toBe('spice');
  });

  it('falls back to generic for anything unrecognised', () => {
    expect(categoryIconKey('Assorted Widget')).toBe('generic');
    expect(categoryIconKey('')).toBe('generic');
  });

  it('checks rules in order, so an earlier, more specific match wins', () => {
    // "egg" is checked before "spice"/"custard" so an egg-based custard name still reads as food,
    // but this just documents that rule order is deliberate, not accidental.
    expect(categoryIconKey('Rafhan Custard Powder 275g')).toBe('spice');
  });
});

describe('swatchFor()', () => {
  it('is deterministic for the same id', () => {
    expect(swatchFor('abc-123')).toEqual(swatchFor('abc-123'));
  });

  it('picks a swatch from the given palette', () => {
    const s = swatchFor('xyz', vividPalette);
    expect(vividPalette).toContainEqual(s);
  });

  it('spreads different ids across more than one swatch', () => {
    const seen = new Set(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10'].map((id) => swatchFor(id).bg));
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe('nameMatchedPhotoUrl()', () => {
  it('uses a search term that matches the product\'s inferred category, not a random one', () => {
    expect(nameMatchedPhotoUrl('Nestle Milk Pack 1L UHT', 200, 200)).toContain('milk-carton');
    expect(nameMatchedPhotoUrl('Lifebuoy Soap 115g', 200, 200)).toContain('soap-bar');
    expect(nameMatchedPhotoUrl('Lays Classic Salted Chips 48g', 200, 200)).toContain('potato-chips');
  });

  it('is deterministic: the same name always resolves to the same photo', () => {
    const a = nameMatchedPhotoUrl('Surf Excel Powder 1kg', 300, 240);
    const b = nameMatchedPhotoUrl('Surf Excel Powder 1kg', 300, 240);
    expect(a).toBe(b);
  });

  it('gives two different products in the same category different lock ids (not all identical)', () => {
    const a = nameMatchedPhotoUrl('Nestle Milk Pack 1L', 200, 200);
    const b = nameMatchedPhotoUrl('Olpers Milk 1L', 200, 200);
    expect(a).not.toBe(b);
  });

  it('respects the requested width and height', () => {
    expect(nameMatchedPhotoUrl('National Basmati Rice 5kg', 150, 90)).toContain('/150/90/');
  });
});

describe('categoryPhotoUrl()', () => {
  it('uses the search term that matches the category, not an unrelated stock photo', () => {
    expect(categoryPhotoUrl('dairy', 320, 240)).toContain('milk-carton');
    expect(categoryPhotoUrl('personalCare', 320, 240)).toContain('soap-bar');
    expect(categoryPhotoUrl('snack', 320, 240)).toContain('potato-chips');
  });

  it('is deterministic for the same category and variant', () => {
    expect(categoryPhotoUrl('bakery', 320, 240, 0)).toBe(categoryPhotoUrl('bakery', 320, 240, 0));
  });
});
