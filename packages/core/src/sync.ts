/**
 * Offline sync rules that do not depend on any database: cursors and the shape of a pushed batch.
 *
 * Pull works on a change journal (one row per change, ordered by `seq`). A cursor is the last `seq` the
 * phone has seen. Rows can become visible slightly out of order (a slow transaction commits after a faster
 * one that has a higher seq), so the cursor is held back until fresh rows have had time to settle.
 */

export const MAX_SYNC_BATCH = 100;
/** Journal rows younger than this are not yet trusted to be complete, the cursor stays before them. */
export const SYNC_SETTLE_MS = 10_000;
export const SYNC_OP_TYPES = ['SALE', 'SALE_RETURN', 'CUSTOMER_PAYMENT', 'CASH_ENTRY'] as const;
export type SyncOpType = (typeof SYNC_OP_TYPES)[number];

/** `undefined`, `null` and '' mean "from the start" (0). Returns null for anything that is not a whole number >= 0. */
export function parseCursor(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return 0;
  if (typeof raw === 'number') return Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
  if (typeof raw === 'string') {
    if (!/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

export function formatCursor(seq: number): string {
  return String(seq);
}

/**
 * The cursor to give back after a pull: the newest change, or just before the oldest still-fresh change
 * (`freshSeqs` = seqs written within the settle time). Never lower than `since`.
 */
export function safeCursor(since: number, maxSeq: number, freshSeqs: number[]): number {
  const target = freshSeqs.length > 0 ? Math.min(...freshSeqs) - 1 : maxSeq;
  return Math.max(since, target);
}

const isPlainObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export type SyncOpProblem = 'OP_INVALID' | 'OP_TYPE_INVALID' | 'CLIENT_ID_INVALID' | 'PAYLOAD_INVALID';

/** Shape check of one pushed operation (not its business rules). */
export function validateOp(op: unknown): SyncOpProblem | null {
  if (!isPlainObject(op)) return 'OP_INVALID';
  if (typeof op.type !== 'string' || !(SYNC_OP_TYPES as readonly string[]).includes(op.type)) return 'OP_TYPE_INVALID';
  if (typeof op.clientId !== 'string' || op.clientId.trim().length === 0 || op.clientId.length > 100) return 'CLIENT_ID_INVALID';
  if (!isPlainObject(op.payload)) return 'PAYLOAD_INVALID';
  return null;
}

export type SyncBatchProblem = 'BATCH_INVALID' | 'BATCH_EMPTY' | 'BATCH_TOO_LARGE';

export function validateBatch(ops: unknown): SyncBatchProblem | null {
  if (!Array.isArray(ops)) return 'BATCH_INVALID';
  if (ops.length === 0) return 'BATCH_EMPTY';
  if (ops.length > MAX_SYNC_BATCH) return 'BATCH_TOO_LARGE';
  return null;
}
