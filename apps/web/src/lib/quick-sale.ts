import { parseRupees } from '@retail-pos/pos-kit';

/** Name given to every one-off product the "Quick Rs" box creates -- must match sale.quickItemName
 * in i18n.tsx (same string in both languages there, so this one constant covers both). Used to spot
 * and hide these one-off rows in the regular catalog views (Items grid, Sale product search), since
 * they're not real stock-keeping items -- just a receipt line that happens to be stored as a product. */
export const QUICK_SALE_NAME = 'Quick Sale';

/** True for a product created by the Quick Rs box, so catalog-browsing screens can filter it out. */
export function isQuickSaleProduct(name: string): boolean {
  return name === QUICK_SALE_NAME;
}

/**
 * Turns the Rs text a cashier typed into the "Quick Rs" box into the catalog.createProduct()
 * input for a one-off, no-catalog-entry item priced at exactly that amount -- or undefined if the
 * text isn't a valid positive amount. Pulled out of Sale.tsx so the parsing/validation is testable
 * without a network call (createProduct() itself still needs one).
 */
export function quickSaleProductInput(
  rsText: string,
  name: string,
): { name: string; unit: string; costPrice: number; salePrice: number; openingStock: number } | undefined {
  const paisa = parseRupees(rsText);
  if (paisa === undefined || paisa <= 0) return undefined;
  return { name, unit: 'pc', costPrice: 0, salePrice: paisa, openingStock: 1 };
}
