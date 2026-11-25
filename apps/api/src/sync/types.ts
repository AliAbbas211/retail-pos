export type JournalEntity = 'PRODUCT' | 'CUSTOMER';

export interface JournalChange {
  entity: JournalEntity;
  entityId: string;
}

/** The change journal that pull works from. Repositories of products and customers write into it. */
export interface JournalRepository {
  record(branchId: string, entity: JournalEntity, entityId: string): Promise<void>;
  /** Newest seq of the branch, 0 when there is none. */
  maxSeq(branchId: string): Promise<number>;
  /** Seqs after `since` that were written less than `settleMs` ago (they may still be joined by slower transactions). */
  freshSeqs(branchId: string, since: number, settleMs: number): Promise<number[]>;
  /** Distinct things changed after `since`, oldest change first. */
  changedSince(branchId: string, since: number): Promise<JournalChange[]>;
}
