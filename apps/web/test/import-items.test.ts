import { describe, expect, it } from 'vitest';
import { parseImportRows } from '../src/lib/import-items';

describe('parseImportRows', () => {
  it('skips the header row and parses valid data rows', () => {
    const { products, skipped } = parseImportRows([
      ['Name', 'Barcode', 'Unit', 'Stock', 'Cost Rate', 'Sale Rate'],
      ['Lays Chips', '1234567890123', 'pc', 10, 50, 70],
      ['Loose Rice', '', 'kg', 25, 120.5, 150],
    ]);
    expect(skipped).toBe(1);
    expect(products).toEqual([
      { name: 'Lays Chips', barcode: '1234567890123', unit: 'pc', costPrice: 5000, salePrice: 7000, openingStock: 10 },
      { name: 'Loose Rice', unit: 'kg', costPrice: 12050, salePrice: 15000, openingStock: 25 },
    ]);
  });

  it('skips rows with no name or no positive sale rate, and ignores a fully blank row', () => {
    const { products, skipped } = parseImportRows([
      ['', '', '', '', '', ''], // fully blank -- not counted as "skipped"
      ['No Price Item', '', 'pc', 5, 10, 0], // has a name but no positive sale rate
      ['', '', 'pc', '', '', 40], // has a sale rate but no name
    ]);
    expect(products).toHaveLength(0);
    expect(skipped).toBe(2);
  });

  it('defaults unit to "pc" and cost to 0 when left blank', () => {
    const { products } = parseImportRows([['Mystery Item', '', '', '', '', 25]]);
    expect(products).toEqual([{ name: 'Mystery Item', unit: 'pc', costPrice: 0, salePrice: 2500, openingStock: 0 }]);
  });
});
