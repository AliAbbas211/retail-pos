import type { NewProduct } from '@retail-pos/sync-client';

export type SkipReason = 'NAME_MISSING' | 'PRICE_INVALID' | 'BARCODE_DAMAGED' | 'BARCODE_DUPLICATE';
export type WarnReason = 'COST_MISSING' | 'STOCK_IGNORED' | 'UNIT_UNKNOWN' | 'BARCODE_IGNORED';

export interface ImportResult {
  items: NewProduct[];
  /** Rows that were left out. `row` is the Excel row number (1 = first row). */
  skipped: Array<{ row: number; reason: SkipReason }>;
  /** Rows that were imported, with something filled in by default. */
  warnings: Array<{ row: number; reason: WarnReason }>;
}

const HEADINGS = {
  name: ['name', 'item', 'item name', 'product', 'product name', 'description', 'item description', 'naam', 'title'],
  barcode: ['barcode', 'bar code', 'code', 'item code', 'sku', 'upc', 'ean', 'barcode no', 'bar code no'],
  cost: ['cost', 'cost price', 'purchase price', 'purchase', 'buy price', 'buying price', 'purchase rate', 'khareed', 'cp'],
  price: ['price', 'sale price', 'selling price', 'sell price', 'retail price', 'retail', 'mrp', 'sale', 'sp', 'rate'],
  stock: ['stock', 'qty', 'quantity', 'balance', 'on hand', 'opening stock', 'stock qty', 'current stock'],
  unit: ['unit', 'uom', 'units'],
  reorder: ['reorder', 'reorder level', 'min stock', 'minimum stock', 'min qty'],
} as const;
type Field = keyof typeof HEADINGS;

const UNIT_NAMES: Record<string, string> = {
  pcs: 'PIECE', pc: 'PIECE', piece: 'PIECE', pieces: 'PIECE', nos: 'PIECE', no: 'PIECE', each: 'PIECE', unit: 'PIECE',
  pack: 'PACK', packs: 'PACK', packet: 'PACK', pkt: 'PACK', pkts: 'PACK',
  dozen: 'DOZEN', doz: 'DOZEN', dzn: 'DOZEN',
  carton: 'CARTON', ctn: 'CARTON', box: 'CARTON',
  kg: 'KG', kgs: 'KG', kilo: 'KG', kilogram: 'KG',
  g: 'GRAM', gm: 'GRAM', gms: 'GRAM', gram: 'GRAM', grams: 'GRAM',
  l: 'LITRE', ltr: 'LITRE', litre: 'LITRE', liter: 'LITRE', lt: 'LITRE',
  m: 'METRE', mtr: 'METRE', meter: 'METRE', metre: 'METRE',
};

type Cell = unknown;
const norm = (v: Cell): string => String(v ?? '').toLowerCase().replace(/[:.]/g, ' ').replace(/\s+/g, ' ').trim();
const isBlank = (v: Cell) => v === null || v === undefined || String(v).trim() === '';

function columnsOf(headerRow: Cell[]): Partial<Record<Field, number>> {
  const cols: Partial<Record<Field, number>> = {};
  headerRow.forEach((h, i) => {
    const n = norm(h);
    if (!n) return;
    for (const f of Object.keys(HEADINGS) as Field[]) {
      if (cols[f] === undefined && (HEADINGS[f] as readonly string[]).includes(n)) {
        cols[f] = i;
        return;
      }
    }
  });
  return cols;
}

/** The index of the row that holds the headings (a title or blank rows may sit above it), or -1. */
export function findHeaderRow(rows: Cell[][]): number {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cols = columnsOf(rows[i] ?? []);
    if (cols.name !== undefined && Object.keys(cols).length >= 2) return i;
  }
  return -1;
}

/** Rupees as typed in a sheet ("1,250.50", "Rs. 120", 120) to a number, or undefined. */
function toNumber(v: Cell): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  const s = String(v ?? '').replace(/rs\.?|pkr/gi, '').replace(/[,\s]/g, '');
  if (s === '' || !/^-?\d*\.?\d+$/.test(s)) return undefined;
  return Number(s);
}

type Barcode = { ok: true; value?: string } | { ok: false };
function toBarcode(v: Cell): Barcode {
  if (isBlank(v)) return { ok: true };
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 1e15 ? { ok: true, value: String(v) } : { ok: false };
  let s = String(v).trim();
  if (/^\d+(\.\d+)?e[+-]?\d+$/i.test(s)) return { ok: false };
  s = s.replace(/\.0+$/, '');
  if (/^[\d\s-]+$/.test(s)) s = s.replace(/[\s-]/g, '');
  return s ? { ok: true, value: s } : { ok: true };
}

/**
 * Turns the rows of an Excel/CSV sheet into items ready to create. Nothing is saved here: the caller shows the
 * counts first. `headerRow` is the index of the heading row (see findHeaderRow).
 */
export function parseItemRows(rows: Cell[][], headerRow: number): ImportResult {
  const cols = columnsOf(rows[headerRow] ?? []);
  if (cols.name === undefined) throw new Error('NAME_COLUMN_MISSING');
  if (cols.price === undefined) throw new Error('PRICE_COLUMN_MISSING');

  const out: ImportResult = { items: [], skipped: [], warnings: [] };
  const seen = new Set<string>();
  const cell = (r: Cell[], f: Field): Cell => (cols[f] === undefined ? undefined : r[cols[f] as number]);

  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    if (r.every(isBlank)) continue;
    const row = i + 1;
    const skip = (reason: SkipReason) => out.skipped.push({ row, reason });
    const warn = (reason: WarnReason) => out.warnings.push({ row, reason });

    const name = String(cell(r, 'name') ?? '').trim();
    if (!name) {
      skip('NAME_MISSING');
      continue;
    }
    const price = toNumber(cell(r, 'price'));
    if (price === undefined || Math.round(price * 100) <= 0) {
      skip('PRICE_INVALID');
      continue;
    }
    const barcode = toBarcode(cell(r, 'barcode'));
    if (!barcode.ok) {
      skip('BARCODE_DAMAGED');
      continue;
    }
    // The shop's system keeps real barcodes only (6 to 14 digits); any other code is dropped, the item is still added.
    let code = barcode.value;
    if (code !== undefined && !/^[0-9]{6,14}$/.test(code)) {
      out.warnings.push({ row, reason: 'BARCODE_IGNORED' });
      code = undefined;
    }
    if (code !== undefined) {
      if (seen.has(code)) {
        skip('BARCODE_DUPLICATE');
        continue;
      }
      seen.add(code);
    }

    const costRaw = cell(r, 'cost');
    const cost = toNumber(costRaw);
    if (cost === undefined || cost < 0) warn('COST_MISSING');

    const unitRaw = norm(cell(r, 'unit'));
    let unit = 'PIECE';
    if (unitRaw) {
      const u = UNIT_NAMES[unitRaw];
      if (u) unit = u;
      else warn('UNIT_UNKNOWN');
    }

    const item: NewProduct = {
      name,
      ...(code !== undefined && { barcode: code }),
      unit,
      costPrice: cost !== undefined && cost >= 0 ? Math.round(cost * 100) : 0,
      salePrice: Math.round(price * 100),
    };

    const stockRaw = cell(r, 'stock');
    if (!isBlank(stockRaw)) {
      const stock = toNumber(stockRaw);
      if (stock === undefined || stock < 0) warn('STOCK_IGNORED');
      else if (stock > 0) item.openingStock = Math.round(stock * 1000) / 1000;
    }
    const reorder = toNumber(cell(r, 'reorder'));
    if (reorder !== undefined && reorder > 0) item.reorderLevel = reorder;

    out.items.push(item);
  }
  return out;
}
