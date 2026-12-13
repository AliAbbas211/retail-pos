import { categoryIconKey, type IconKey } from '@retail-pos/core';
import type { CustomerProduct } from './api';

export interface CatalogSection {
  key: IconKey;
  items: CustomerProduct[];
}

/**
 * Display order for category rails on the shop home screen -- fresh/perishable stuff first (the
 * things a shopper is most likely to come back for), everyday grocery staples in the middle, and
 * the catch-all bucket last since it's the least specific.
 */
export const CATEGORY_ORDER: readonly IconKey[] = [
  'produce',
  'bakery',
  'dairy',
  'egg',
  'drink',
  'snack',
  'spice',
  'grocery',
  'household',
  'personalCare',
  'generic',
];

/**
 * Groups the catalog into category rails (Krave Mart / quick-commerce style home screen), in a
 * fixed display order, skipping any category that has no items in this shop right now. A product's
 * category is inferred from its name (the same `categoryIconKey` used everywhere else a product
 * has no photo), so this needs no backend changes and no category field on the product itself.
 */
export function buildCatalogSections(items: readonly CustomerProduct[]): CatalogSection[] {
  const byKey = new Map<IconKey, CustomerProduct[]>();
  for (const item of items) {
    const key = categoryIconKey(item.name);
    const bucket = byKey.get(key);
    if (bucket) bucket.push(item);
    else byKey.set(key, [item]);
  }
  const sections: CatalogSection[] = [];
  for (const key of CATEGORY_ORDER) {
    const bucket = byKey.get(key);
    if (bucket && bucket.length > 0) sections.push({ key, items: bucket });
  }
  return sections;
}

/** Just the categories present in this catalog, in display order -- for the category icon strip. */
export function catalogCategories(items: readonly CustomerProduct[]): IconKey[] {
  return buildCatalogSections(items).map((s) => s.key);
}
