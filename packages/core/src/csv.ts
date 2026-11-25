/** One cell of a CSV row. */
export type CsvCell = string | number | undefined | null;

const needsQuoting = (text: string): boolean => text.includes(',') || text.includes('"') || text.includes('\n') || text.includes('\r');

function cellText(cell: CsvCell): string {
  if (cell === undefined || cell === null) return '';
  const text = String(cell);
  return needsQuoting(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Rows of cells into RFC-4180-ish CSV text: comma-separated, CRLF line endings (what Excel
 * expects), a cell quoted only when it needs it. `undefined`/`null` become an empty cell.
 */
export function toCsv(rows: readonly (readonly CsvCell[])[]): string {
  return rows.map((row) => row.map(cellText).join(',')).reduce((all, line) => all + line + '\r\n', '');
}
