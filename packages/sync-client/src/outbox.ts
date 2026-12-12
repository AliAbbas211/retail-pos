import { MAX_SYNC_BATCH } from '@retail-pos/core';
import type { KeyValueStore, OutboxOp, PushResult, WireOp } from './types';
import { timedGet, timedSet } from './store-timeout';

const KEY = 'outbox';
const BASE_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 300_000;

/** How long to wait before sending an operation again: 5 s, 10 s, 20 s ... never more than 5 minutes. */
export function backoffMs(attempts: number): number {
  return Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS);
}

export interface ApplyOutcome {
  /** Saved on the server (CREATED) or already there (DUPLICATE): gone from the queue. */
  finished: PushResult[];
  /** Refused for a business reason: now in the review list. */
  rejected: OutboxOp[];
  /** Left waiting for another try. */
  retry: number;
}

/**
 * The phone's queue of things done while offline. Kept in order; saved to the phone after every change.
 * Nothing leaves it until the server has said CREATED or DUPLICATE (or a person discards it).
 */
export class Outbox {
  private ops: OutboxOp[] = [];

  private constructor(
    private readonly store: KeyValueStore,
    private readonly now: () => Date,
  ) {}

  static async load(store: KeyValueStore, now: () => Date = () => new Date()): Promise<Outbox> {
    const box = new Outbox(store, now);
    // A hung native storage read here (store-timeout.ts) used to block app startup forever -- this runs
    // inside createCore()'s Promise.all alongside Session/LocalCache/shop-profile loading.
    const raw = await timedGet(store, KEY);
    if (raw) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) box.ops = parsed as OutboxOp[];
      } catch {
        // a damaged file must not stop the shop: start with an empty queue
      }
    }
    return box;
  }

  private async save(): Promise<void> {
    await timedSet(this.store, KEY, JSON.stringify(this.ops));
  }

  async enqueue(op: WireOp): Promise<void> {
    if (this.ops.some((o) => o.clientId === op.clientId)) throw new Error('DUPLICATE_CLIENT_ID');
    const at = this.now().toISOString();
    this.ops.push({ ...op, createdAt: at, attempts: 0, nextAttemptAt: at, state: 'PENDING' });
    await this.save();
  }

  /** Everything still to be sent, oldest first (including what is waiting for its backoff). */
  pending(): OutboxOp[] {
    return this.ops.filter((o) => o.state === 'PENDING');
  }

  /** Refused by the server for a business reason; waits for a person. */
  review(): OutboxOp[] {
    return this.ops.filter((o) => o.state === 'REVIEW');
  }

  /**
   * The next batch: pending operations whose time has come (all of them with `force`, when a person asked), in order, at most 100. A return is held back while the bill it
   * belongs to is still waiting but is not part of this batch (the server would only answer SALE_NOT_SYNCED).
   */
  due(opts: { force?: boolean } = {}): OutboxOp[] {
    const now = this.now().getTime();
    const waiting = new Set(this.pending().map((o) => o.clientId));
    const picked: OutboxOp[] = [];
    const pickedIds = new Set<string>();
    for (const op of this.pending()) {
      if (picked.length >= MAX_SYNC_BATCH) break;
      if (!opts.force && new Date(op.nextAttemptAt).getTime() > now) continue;
      if (op.type === 'SALE_RETURN') {
        const bill = op.payload.saleClientId;
        if (typeof bill === 'string' && waiting.has(bill) && !pickedIds.has(bill)) continue;
      }
      picked.push(op);
      pickedIds.add(op.clientId);
    }
    return picked;
  }

  /** Files the server's answer for the operations that were sent. Throws (and changes nothing) if the answer does not fit. */
  async applyResults(sent: OutboxOp[], results: PushResult[]): Promise<ApplyOutcome> {
    if (results.length !== sent.length || sent.some((op, i) => results[i]?.clientId !== op.clientId)) throw new Error('RESULT_MISMATCH');

    const outcome: ApplyOutcome = { finished: [], rejected: [], retry: 0 };
    const sentIds = new Set(sent.map((o) => o.clientId));
    const waitingAfter = (clientId: string) => this.ops.some((o) => o.clientId === clientId && o.state === 'PENDING');
    const toRetry = (op: OutboxOp) => {
      op.attempts += 1;
      op.nextAttemptAt = new Date(this.now().getTime() + backoffMs(op.attempts)).toISOString();
      outcome.retry += 1;
    };

    // First the bills that went through, so a return refused moments earlier can tell whether its bill is still waiting.
    for (const r of results) {
      if (r.status === 'CREATED' || r.status === 'DUPLICATE') {
        this.ops = this.ops.filter((o) => o.clientId !== r.clientId);
        outcome.finished.push(r);
      }
    }
    for (const r of results) {
      if (r.status === 'CREATED' || r.status === 'DUPLICATE') continue;
      const op = this.ops.find((o) => o.clientId === r.clientId && o.state === 'PENDING');
      if (!op || !sentIds.has(op.clientId)) continue;
      if (r.status === 'RETRY') {
        toRetry(op);
        continue;
      }
      const bill = r.error?.code === 'SALE_NOT_SYNCED' ? r.error.details[0] : undefined;
      if (bill !== undefined && waitingAfter(bill)) {
        toRetry(op);
        continue;
      }
      op.state = 'REVIEW';
      op.error = r.error ?? { code: 'REJECTED', details: [] };
      outcome.rejected.push({ ...op });
    }
    await this.save();
    return outcome;
  }

  /** The server could not be used properly for these (error, odd answer): count a failed try and wait before the next one. */
  async backOff(sent: OutboxOp[]): Promise<void> {
    const ids = new Set(sent.map((o) => o.clientId));
    for (const op of this.ops) {
      if (op.state !== 'PENDING' || !ids.has(op.clientId)) continue;
      op.attempts += 1;
      op.nextAttemptAt = new Date(this.now().getTime() + backoffMs(op.attempts)).toISOString();
    }
    await this.save();
  }

  /** A person looked at a refused operation and wants to send it again. */
  async retryReview(clientId: string): Promise<void> {
    const op = this.ops.find((o) => o.clientId === clientId && o.state === 'REVIEW');
    if (!op) return;
    op.state = 'PENDING';
    op.attempts = 0;
    op.nextAttemptAt = this.now().toISOString();
    delete op.error;
    await this.save();
  }

  /** Throw an operation away (only for a refused one a person has decided about, or a mistake). */
  async discard(clientId: string): Promise<void> {
    this.ops = this.ops.filter((o) => o.clientId !== clientId);
    await this.save();
  }
}
