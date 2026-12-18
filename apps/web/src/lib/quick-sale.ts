import { parseRupees } from '@retail-pos/pos-kit';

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
