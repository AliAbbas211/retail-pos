/**
 * Bring a whole item list from Excel/CSV into the shop.
 *
 *   npx tsx tools/import-items.ts items.xlsx            -> only checks the file and shows what would happen
 *   npx tsx tools/import-items.ts items.xlsx --go       -> asks for the owner login, then adds the items
 *
 * Options: --api https://your-site/api   --sheet "Sheet name"
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import * as XLSX from 'xlsx';
import { HttpTransport, TransportError } from '../packages/sync-client/src';
import { findHeaderRow, parseItemRows, runImport } from '../packages/pos-kit/src';

const DEFAULT_API = 'https://plum-gerbil-413001.hostingersite.com/api';

const REASON: Record<string, string> = {
  NAME_MISSING: 'item ka naam khali hai',
  PRICE_INVALID: 'bechne ki qeemat khali ya ghalat hai',
  BARCODE_DAMAGED: 'barcode Excel ne bigaad diya hai (8.9E+12 jaisa); isay Text column bana kar dobara likhein',
  BARCODE_DUPLICATE: 'ye barcode file mein pehle aa chuka hai',
  COST_MISSING: 'khareed qeemat khali thi, 0 rakhi gayi',
  STOCK_IGNORED: 'stock ka number samajh nahi aaya, 0 rakha gaya',
  BARCODE_IGNORED: 'barcode 6 se 14 ankon ka nahi tha, isliye item bina barcode ke daali gayi (naam se milegi)',
  UNIT_UNKNOWN: 'unit samajh nahi aaya, "pcs" rakha gaya',
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

let reader: { rl: ReturnType<typeof createInterface>; lines: AsyncIterator<string>; muted: boolean } | undefined;

/** One question on the terminal. All questions share one reader so typed-ahead or piped answers are not lost. */
async function ask(question: string, hidden = false): Promise<string> {
  if (!reader) {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
    const state = { rl, lines: rl[Symbol.asyncIterator](), muted: false };
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s) => {
      if (!state.muted) process.stdout.write(s);
    };
    reader = state;
  }
  process.stdout.write(question);
  reader.muted = hidden;
  const next = await reader.lines.next();
  reader.muted = false;
  if (hidden) process.stdout.write('\n');
  return (next.done ? '' : next.value).trim();
}

function countBy<T>(xs: T[], key: (x: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of xs) out[key(x)] = (out[key(x)] ?? 0) + 1;
  return out;
}

async function main() {
  const file = process.argv[2];
  if (!file || file.startsWith('--')) {
    console.log('Istemal: npx tsx tools/import-items.ts <file.xlsx ya file.csv> [--go] [--api URL] [--sheet NAAM]');
    process.exit(1);
  }

  const wb = XLSX.read(readFileSync(file), { type: 'buffer' });
  const sheetName = arg('--sheet') ?? wb.SheetNames[0] ?? '';
  const sheet = wb.Sheets[sheetName];
  if (!sheet) {
    console.log(`Sheet "${sheetName}" nahi mili. Maujood sheets: ${wb.SheetNames.join(', ')}`);
    process.exit(1);
  }
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null });
  const headerRow = findHeaderRow(rows);
  if (headerRow < 0) {
    console.log('Heading wali row nahi mili. Pehli row mein "Item Name", "Barcode", "Sale Price" jaise naam hone chahiye.');
    process.exit(1);
  }

  let result;
  try {
    result = parseItemRows(rows, headerRow);
  } catch (e) {
    const code = e instanceof Error ? e.message : '';
    console.log(code === 'PRICE_COLUMN_MISSING' ? 'Bechne ki qeemat ka column nahi mila (heading "Price" ya "Sale Price" honi chahiye).' : 'Item ke naam ka column nahi mila (heading "Item Name" ya "Name" honi chahiye).');
    process.exit(1);
  }

  const { items, skipped, warnings } = result;
  console.log(`\nFile: ${file}  (sheet: ${sheetName}, heading row ${headerRow + 1})`);
  console.log(`  Theek items:        ${items.length}`);
  console.log(`  Chhoot gaye (ghalat): ${skipped.length}`);
  console.log(`  Default ke saath:   ${new Set(warnings.map((w) => w.row)).size}`);
  console.log(`  Barcode wale:       ${items.filter((i) => i.barcode).length}, bina barcode: ${items.filter((i) => !i.barcode).length}`);
  console.log('\nPehle 5 items:');
  for (const i of items.slice(0, 5)) console.log(`  ${i.name}  |  barcode ${i.barcode ?? '-'}  |  khareed Rs ${i.costPrice / 100}  |  bechna Rs ${i.salePrice / 100}  |  stock ${i.openingStock ?? 0} ${i.unit}`);

  for (const [reason, n] of Object.entries(countBy(skipped, (s) => s.reason))) console.log(`\n  ${n} rows chhoot gayi: ${REASON[reason] ?? reason}`);
  for (const [reason, n] of Object.entries(countBy(warnings, (w) => w.reason))) console.log(`  ${n} rows mein: ${REASON[reason] ?? reason}`);

  if (skipped.length || warnings.length) {
    const lines = ['row,kya hua,type', ...skipped.map((s) => `${s.row},"${REASON[s.reason]}",chhoot gayi`), ...warnings.map((w) => `${w.row},"${REASON[w.reason]}",warning`)];
    const report = file.replace(/\.[^.]+$/, '') + '-masail.csv';
    writeFileSync(report, lines.join('\n'));
    console.log(`\nMasail ki poori list: ${report}`);
  }

  if (!process.argv.includes('--go')) {
    console.log('\nAbhi kuch save nahi hua. Sab theek lage to isi command ke aakhir mein --go laga kar dobara chalayein.');
    return;
  }
  if (items.length === 0) return;

  const api = (arg('--api') ?? DEFAULT_API).replace(/\/+$/, '');
  console.log(`\nServer: ${api}`);
  const identifier = await ask('Owner ka login (phone ya email): ');
  const password = await ask('Password: ', true);

  const login = await fetch(`${api}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier, password }) });
  if (!login.ok) {
    reader?.rl.close();
    console.log(login.status === 401 ? 'Login ya password ghalat hai.' : `Login nahi hua (code ${login.status}).`);
    process.exit(1);
  }
  const token = ((await login.json()) as { token: string }).token;
  reader?.rl.close();
  const http = new HttpTransport({ baseUrl: api, getToken: () => token, timeoutMs: 60_000 });

  console.log(`${items.length} items bheji ja rahi hain...`);
  let last = 0;
  try {
    const summary = await runImport(
      items,
      {
        listExisting: async () => (await http.request('GET', '/products')) as Array<{ name: string; barcode?: string }>,
        create: async (item) => {
          await http.request('POST', '/products', item);
        },
      },
      {
        onProgress: (done, total) => {
          if (done - last >= 50 || done === total) {
            last = done;
            console.log(`  ${done} / ${total}`);
          }
        },
      },
    );
    console.log(`\nHo gaya: ${summary.created} nayi items bani, ${summary.alreadyThere} pehle se thin, ${summary.failed.length} nahi ban sakin.`);
    for (const f of summary.failed.slice(0, 20)) console.log(`  nahi bani: ${f.name} (${f.reason})`);
  } catch (e) {
    if (e instanceof TransportError && e.kind === 'AUTH') console.log('Is login ko item banane ki ijazat nahi (owner ya manager chahiye).');
    else throw e;
    process.exit(1);
  }
}

void main();
