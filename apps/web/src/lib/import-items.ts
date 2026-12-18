/** Turns rows of an uploaded Excel/CSV file into catalog product inputs, so the shop owner can
 * bulk-add his inventory instead of typing each item by hand. Expects the same column order the
 * Items page's own Excel export writes: name, barcode, unit, stock, cost rate (Rs), sale rate (Rs).
 * Pure and DOM-free so it's easy to unit test; the page wires it up to an actual file picker. */

export interface ImportedProduct {
  name: string;
  barcode?: string;
  unit: string;
  /** Paisa. */
  costPrice: number;
  /** Paisa. */
  salePrice: number;
  openingStock?: number;
}

export interface ImportResult {
  products: ImportedProduct[];
  /** Header row, blank rows, and any row missing a name or a positive sale rate. */
  skipped: number;
}

export function parseImportRows(rows: ReadonlyArray<ReadonlyArray<string | number | undefined>>): ImportResult {
  const products: ImportedProduct[] = [];
  let skipped = 0;

  for (const row of rows) {
    const name = String(row[0] ?? '').trim();
    const salePrice = Math.round(Number(row[5]) * 100);
    if (!name || !Number.isFinite(salePrice) || salePrice <= 0) {
      if (row.some((cell) => String(cell ?? '').trim())) skipped++; // not just a blank row
      continue;
    }
    const barcode = String(row[1] ?? '').trim() || undefined;
    const unit = String(row[2] ?? '').trim() || 'pc';
    const openingStock = Number(row[3]);
    const costPrice = Math.round(Number(row[4]) * 100);

    products.push({
      name,
      ...(barcode && { barcode }),
      unit,
      costPrice: Number.isFinite(costPrice) && costPrice >= 0 ? costPrice : 0,
      salePrice,
      ...(Number.isFinite(openingStock) && openingStock >= 0 && { openingStock }),
    });
  }

  return { products, skipped };
}
