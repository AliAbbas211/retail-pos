import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { buildXlsxArrayBuffer } from '../src/lib/download';

describe('buildXlsxArrayBuffer', () => {
  it('round-trips header + data rows into a readable .xlsx sheet', async () => {
    const rows = [
      ['Name', 'Barcode', 'Stock', 'Sale Rate'],
      ['Cooking Oil', '12345', 10, 150],
      ['Tea', '', 0, 85.5],
    ];
    const buffer = await buildXlsxArrayBuffer('Items', rows);
    const book = XLSX.read(buffer, { type: 'array' });
    const sheet = book.Sheets[book.SheetNames[0]];
    const back = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];

    expect(back[0]).toEqual(['Name', 'Barcode', 'Stock', 'Sale Rate']);
    expect(back[1]).toEqual(['Cooking Oil', '12345', 10, 150]);
    // Numeric cells must round-trip as real numbers (not strings), so Excel can sum/sort them.
    expect(back[2][2]).toBe(0);
    expect(back[2][3]).toBe(85.5);
  });

  it('names the sheet as given', async () => {
    const buffer = await buildXlsxArrayBuffer('Items', [['a']]);
    const book = XLSX.read(buffer, { type: 'array' });
    expect(book.SheetNames).toEqual(['Items']);
  });
});
