import { TransportError, type NewProduct } from '@retail-pos/sync-client';

export interface ImportApi {
  /** Items already on the server (to skip them). */
  listExisting(): Promise<Array<{ name: string; barcode?: string }>>;
  create(item: NewProduct): Promise<void>;
}

export interface ImportOptions {
  concurrency?: number;
  retryDelayMs?: number;
  onProgress?: (done: number, total: number) => void;
}

export interface ImportSummary {
  created: number;
  alreadyThere: number;
  failed: Array<{ name: string; reason: string }>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends the items to the server a few at a time. Safe to run again after an interruption: what is already there
 * is skipped (by barcode, or by name when there is no barcode), so nothing doubles.
 */
export async function runImport(items: NewProduct[], api: ImportApi, opts: ImportOptions = {}): Promise<ImportSummary> {
  const existing = await api.listExisting();
  const haveBarcode = new Set(existing.flatMap((e) => (e.barcode ? [e.barcode] : [])));
  const haveName = new Set(existing.map((e) => e.name.trim().toLowerCase()));

  const summary: ImportSummary = { created: 0, alreadyThere: 0, failed: [] };
  const queue: NewProduct[] = [];
  const namesInFile = new Set<string>();
  for (const it of items) {
    const key = it.name.trim().toLowerCase();
    const there = it.barcode ? haveBarcode.has(it.barcode) : haveName.has(key) || namesInFile.has(key);
    if (there) {
      summary.alreadyThere++;
      continue;
    }
    if (!it.barcode) namesInFile.add(key);
    queue.push(it);
  }

  let done = summary.alreadyThere;
  const total = items.length;
  let fatal: unknown;
  let next = 0;

  async function worker(): Promise<void> {
    while (fatal === undefined) {
      const it = queue[next++];
      if (!it) return;
      for (let attempt = 1; ; attempt++) {
        try {
          await api.create(it);
          summary.created++;
          break;
        } catch (e) {
          if (e instanceof TransportError && e.kind === 'BAD_REQUEST' && e.message === 'BARCODE_TAKEN') {
            summary.alreadyThere++;
            break;
          }
          if (e instanceof TransportError && e.kind === 'AUTH') {
            fatal = e;
            return;
          }
          const retryable = e instanceof TransportError && (e.kind === 'NETWORK' || e.kind === 'SERVER');
          if (retryable && attempt < 3) {
            await sleep((opts.retryDelayMs ?? 1000) * attempt);
            continue;
          }
          summary.failed.push({ name: it.name, reason: e instanceof Error ? e.message : String(e) });
          break;
        }
      }
      opts.onProgress?.(++done, total);
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  if (fatal !== undefined) throw fatal;
  return summary;
}
