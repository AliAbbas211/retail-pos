import { describe, expect, it } from 'vitest';
import { findHeaderRow, parseItemRows } from '../src';

const grid = (...rows: unknown[][]) => rows;

describe('findHeaderRow', () => {
  it('skips a title above the headings', () => {
    const rows = grid(['My Shop Stock List'], [], ['Item Name', 'Barcode', 'Sale Price'], ['Tea', 1, 2]);
    expect(findHeaderRow(rows)).toBe(2);
  });
  it('gives up when no row looks like headings', () => {
    expect(findHeaderRow(grid(['a', 'b'], ['c', 'd']))).toBe(-1);
  });
});

describe('parseItemRows', () => {
  const head = ['Item Name', 'Barcode', 'Purchase Price', 'Sale Price', 'Qty', 'Unit'];

  it('reads names, barcodes, prices in rupees (turned to paisa), stock and units', () => {
    const r = parseItemRows(grid(head, ['Pine Cigarettes', 88006703, 280, '320.50', 20, 'Pkt'], ['Sugar', '', '1,200', 'Rs. 1,400', '12.5', 'kg']), 0);
    expect(r.skipped).toEqual([]);
    expect(r.items).toEqual([
      { name: 'Pine Cigarettes', barcode: '88006703', unit: 'PACK', costPrice: 28000, salePrice: 32050, openingStock: 20 },
      { name: 'Sugar', unit: 'KG', costPrice: 120000, salePrice: 140000, openingStock: 12.5 },
    ]);
  });

  it('knows common heading names in any case and spacing', () => {
    const r = parseItemRows(grid(['  PRODUCT ', 'bar code', 'COST', 'selling price', 'Stock'], ['Tea', '8964000111', 100, 120, 5]), 0);
    expect(r.items[0]).toMatchObject({ name: 'Tea', barcode: '8964000111', costPrice: 10000, salePrice: 12000, openingStock: 5 });
  });

  it('defaults to pieces, no stock, and warns when the cost is missing', () => {
    const r = parseItemRows(grid(['Name', 'Price'], ['Biscuit', 50]), 0);
    expect(r.items).toEqual([{ name: 'Biscuit', unit: 'PIECE', costPrice: 0, salePrice: 5000 }]);
    expect(r.warnings).toEqual([{ row: 2, reason: 'COST_MISSING' }]);
  });

  it('skips rows with no name or no usable sale price, saying which row and why', () => {
    const r = parseItemRows(grid(head, ['', 1, 1, 1, 1, 'pcs'], ['Free thing', 1, 1, 0, 1, 'pcs'], ['Odd', 1, 1, 'abc', 1, 'pcs'], ['Good', 1, 1, 5, 1, 'pcs']), 0);
    expect(r.items.map((i) => i.name)).toEqual(['Good']);
    expect(r.skipped).toEqual([
      { row: 2, reason: 'NAME_MISSING' },
      { row: 3, reason: 'PRICE_INVALID' },
      { row: 4, reason: 'PRICE_INVALID' },
    ]);
  });

  it('catches a barcode that Excel turned into scientific notation instead of saving a wrong one', () => {
    const r = parseItemRows(grid(head, ['Cola', '8.96400E+12', 1, 2, 1, 'pcs'], ['Water', 8964000123456, 1, 2, 1, 'pcs']), 0);
    expect(r.skipped).toEqual([{ row: 2, reason: 'BARCODE_DAMAGED' }]);
    expect(r.items[0]?.barcode).toBe('8964000123456');
  });

  it('keeps only the first of a barcode used twice in the file', () => {
    const r = parseItemRows(grid(head, ['A', '11111111', 1, 2, 1, 'pcs'], ['B', '11111111', 1, 2, 1, 'pcs']), 0);
    expect(r.items.map((i) => i.name)).toEqual(['A']);
    expect(r.skipped).toEqual([{ row: 3, reason: 'BARCODE_DUPLICATE' }]);
  });

  it('turns a barcode stored as a decimal number (123.0) into plain digits', () => {
    const r = parseItemRows(grid(head, ['A', '12345678.0', 1, 2, 1, 'pcs']), 0);
    expect(r.items[0]?.barcode).toBe('12345678');
  });

  it('ignores completely empty rows without reporting them', () => {
    const r = parseItemRows(grid(head, [], [null, null, null], ['A', '', 1, 2, 1, 'pcs']), 0);
    expect(r.items).toHaveLength(1);
    expect(r.skipped).toEqual([]);
  });

  it('treats a negative or odd stock as zero stock with a warning, never as negative stock', () => {
    const r = parseItemRows(grid(head, ['A', '', 1, 2, -3, 'pcs']), 0);
    expect(r.items[0]).not.toHaveProperty('openingStock');
    expect(r.warnings).toEqual([{ row: 2, reason: 'STOCK_IGNORED' }]);
  });

  it('reports the unknown unit as a warning and uses pieces', () => {
    const r = parseItemRows(grid(head, ['A', '', 1, 2, 1, 'bottle']), 0);
    expect(r.items[0]?.unit).toBe('PIECE');
    expect(r.warnings).toEqual([{ row: 2, reason: 'UNIT_UNKNOWN' }]);
  });

  it('throws a clear error when the sale price or name heading is not found', () => {
    expect(() => parseItemRows(grid(['Foo', 'Bar'], ['a', 'b']), 0)).toThrow('NAME_COLUMN_MISSING');
    expect(() => parseItemRows(grid(['Name', 'Bar'], ['a', 'b']), 0)).toThrow('PRICE_COLUMN_MISSING');
  });

  it('imports an item whose code is not a 6-14 digit barcode (a shop-made code like 125 or AB-12) without the barcode, with a warning', () => {
    const r = parseItemRows(grid(head, ['Loose thing', '125', 1, 2, 1, 'pcs'], ['Coded', 'AB-12', 1, 2, 1, 'pcs']), 0);
    expect(r.items.map((i) => i.barcode)).toEqual([undefined, undefined]);
    expect(r.items).toHaveLength(2);
    expect(r.warnings).toEqual([{ row: 2, reason: 'BARCODE_IGNORED' }, { row: 3, reason: 'BARCODE_IGNORED' }]);
  });
});
