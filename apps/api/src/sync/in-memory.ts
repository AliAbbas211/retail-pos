import type { JournalChange, JournalEntity, JournalRepository } from './types';

interface Row {
  seq: number;
  branchId: string;
  entity: JournalEntity;
  entityId: string;
  at: number;
}

/** Test double and local-dev journal. `clock` is the time rows are stamped with and "fresh" is measured against. */
export class InMemoryJournalRepository implements JournalRepository {
  private rows: Row[] = [];
  private last = 0;

  constructor(private readonly clock: () => Date = () => new Date()) {}

  snapshot() {
    return structuredClone({ rows: this.rows, last: this.last });
  }
  restore(s: ReturnType<InMemoryJournalRepository['snapshot']>): void {
    // `last` is not rolled back on purpose: like a database sequence, a seq is never handed out twice.
    this.rows = s.rows;
    this.last = Math.max(this.last, s.last);
  }

  async record(branchId: string, entity: JournalEntity, entityId: string): Promise<void> {
    this.rows.push({ seq: ++this.last, branchId, entity, entityId, at: this.clock().getTime() });
  }

  async maxSeq(branchId: string): Promise<number> {
    return this.rows.reduce((m, r) => (r.branchId === branchId ? Math.max(m, r.seq) : m), 0);
  }

  async freshSeqs(branchId: string, since: number, settleMs: number): Promise<number[]> {
    const limit = this.clock().getTime() - settleMs;
    return this.rows.filter((r) => r.branchId === branchId && r.seq > since && r.at > limit).map((r) => r.seq);
  }

  async changedSince(branchId: string, since: number): Promise<JournalChange[]> {
    const seen = new Set<string>();
    const out: JournalChange[] = [];
    for (const r of this.rows) {
      if (r.branchId !== branchId || r.seq <= since) continue;
      const key = `${r.entity}:${r.entityId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ entity: r.entity, entityId: r.entityId });
    }
    return out;
  }
}
