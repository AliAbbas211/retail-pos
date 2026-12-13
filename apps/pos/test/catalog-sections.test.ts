import { describe, expect, it } from 'vitest';
import { buildCatalogSections, catalogCategories, CATEGORY_ORDER } from '../src/lib/customer/catalog-sections';
import type { CustomerProduct } from '../src/lib/customer/api';

function product(id: string, name: string): CustomerProduct {
  return { id, branchId: 'b1', name, unit: 'pc', salePrice: 100, status: 'OK' };
}

describe('buildCatalogSections', () => {
  it('groups products into category rails by the same name-based category used elsewhere', () => {
    const items = [product('1', 'Fresh Milk'), product('2', 'Lays Chips'), product('3', 'Tomato'), product('4', 'Yogurt')];
    const sections = buildCatalogSections(items);
    const byKey = Object.fromEntries(sections.map((s) => [s.key, s.items.map((i) => i.id)]));
    expect(byKey.dairy).toEqual(['1', '4']);
    expect(byKey.snack).toEqual(['2']);
    expect(byKey.produce).toEqual(['3']);
  });

  it('omits a category with no items in this shop, instead of showing an empty rail', () => {
    const items = [product('1', 'Lays Chips')];
    const sections = buildCatalogSections(items);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.key).toBe('snack');
  });

  it('orders rails fresh/perishable first and the generic catch-all last, regardless of catalog order', () => {
    const items = [product('1', 'Random Thing'), product('2', 'Tomato'), product('3', 'Bread')];
    const sections = buildCatalogSections(items);
    expect(sections.map((s) => s.key)).toEqual(['produce', 'bakery', 'generic']);
  });

  it('never produces a category outside the known display order', () => {
    const items = [product('1', 'Soap'), product('2', 'Egg Tray'), product('3', 'Detergent Powder')];
    const sections = buildCatalogSections(items);
    for (const section of sections) {
      expect(CATEGORY_ORDER).toContain(section.key);
    }
  });

  it('returns an empty list for an empty catalog', () => {
    expect(buildCatalogSections([])).toEqual([]);
  });

  it('catalogCategories returns just the present category keys, in display order', () => {
    const items = [product('1', 'Lays Chips'), product('2', 'Tomato')];
    expect(catalogCategories(items)).toEqual(['produce', 'snack']);
  });
});
