import { MAX_SYNC_BATCH } from '@retail-pos/core';
import type { LocalCache } from './cache';
import type { Outbox } from './outbox';
import { TransportError, type OutboxOp, type PullResponse, type Transport } from './types';

export type SyncStatus = 'OK' | 'OFFLINE' | 'AUTH_REQUIRED' | 'SERVER_ERROR';

export interface SyncReport {
  status: SyncStatus;
  /** Bills and other operations the server now has (new or already there). */
  sent: number;
  /** Refused by the server for a business reason; they are in the review list. */
  rejected: OutboxOp[];
  /** Left waiting for a later try. */
  retry: number;
  /** Did fresh products/customers arrive? */
  pulled: boolean;
}

const MAX_ROUNDS = 50;

/**
 * One trip to the server: send what is waiting, then fetch what changed. Safe to call as often as you like:
 * only one runs at a time, a failure never loses anything, and sending twice never makes a bill twice (the server dedupes by clientId).
 */
export class SyncClient {
  private running: Promise<SyncReport> | undefined;

  constructor(
    private readonly transport: Transport,
    private readonly outbox: Outbox,
    private readonly cache: LocalCache,
  ) {}

  /** `force`: a person asked for it, so do not wait for the backoff of operations that failed before. */
  sync(opts: { force?: boolean } = {}): Promise<SyncReport> {
    if (!this.running) {
      this.running = this.run(opts.force === true).finally(() => {
        this.running = undefined;
      });
    }
    return this.running;
  }

  private async run(force: boolean): Promise<SyncReport> {
    const report: SyncReport = { status: 'OK', sent: 0, rejected: [], retry: 0, pulled: false };
    const stop = (status: SyncStatus): SyncReport => ({ ...report, status });

    for (let round = 0; round < MAX_ROUNDS; round++) {
      // `force` only applies to the first round: what failed again in this very sync is left for its backoff.
      const batch = this.outbox.due({ force: force && round === 0 }).slice(0, MAX_SYNC_BATCH);
      if (batch.length === 0) break;
      let response;
      try {
        response = await this.transport.push(batch.map(({ type, clientId, payload }) => ({ type, clientId, payload })));
      } catch (err) {
        const status = await this.statusOf(err, batch);
        return stop(status);
      }
      try {
        const done = await this.outbox.applyResults(batch, response.results);
        report.sent += done.finished.length;
        report.retry += done.retry;
        report.rejected.push(...done.rejected);
      } catch {
        await this.outbox.backOff(batch);
        return stop('SERVER_ERROR');
      }
    }

    try {
      await this.pull();
      report.pulled = true;
    } catch (err) {
      return stop(await this.statusOf(err, []));
    }
    return report;
  }

  private async pull(): Promise<void> {
    const since = this.cache.cursor();
    let response: PullResponse;
    try {
      response = await this.transport.pull(since);
    } catch (err) {
      // The server does not recognise our place in its history (restored database, other server): start over once.
      if (!(err instanceof TransportError && err.kind === 'CURSOR_INVALID' && since !== undefined)) throw err;
      await this.cache.resetCursor();
      response = await this.transport.pull(undefined);
    }
    await this.cache.applyPull(response);
  }

  private async statusOf(err: unknown, sent: OutboxOp[]): Promise<SyncStatus> {
    const kind = err instanceof TransportError ? err.kind : 'SERVER';
    if (kind === 'NETWORK') return 'OFFLINE';
    if (kind === 'AUTH') return 'AUTH_REQUIRED';
    if (sent.length > 0) await this.outbox.backOff(sent);
    return 'SERVER_ERROR';
  }
}
