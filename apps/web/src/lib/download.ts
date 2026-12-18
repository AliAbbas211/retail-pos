/**
 * Saves CSV text as a file download in the browser. A UTF-8 BOM is prefixed so Excel reads
 * Urdu/Roman-Urdu item names correctly instead of turning them into garbled characters.
 */
export function downloadCsv(filename: string, csv: string): void {
  downloadBlob(filename, new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' }));
}

/** Saves any Blob as a file download in the browser (used for CSV and real .xlsx exports alike). */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Builds a real .xlsx workbook (one sheet) from a header row + data rows, using the `xlsx`
 * package loaded on demand -- it's only needed for this one export button, so it shouldn't bloat
 * the main bundle every cashier downloads just to ring up a sale. Split out from downloadXlsx so
 * the byte-building logic is testable without a browser's Blob/URL/DOM.
 */
export async function buildXlsxArrayBuffer(sheetName: string, rows: readonly (readonly (string | number)[])[]): Promise<ArrayBuffer> {
  const XLSX = await import('xlsx');
  const sheet = XLSX.utils.aoa_to_sheet(rows as (string | number)[][]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  return XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}

export async function downloadXlsx(filename: string, sheetName: string, rows: readonly (readonly (string | number)[])[]): Promise<void> {
  const data = await buildXlsxArrayBuffer(sheetName, rows);
  downloadBlob(filename, new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
}
