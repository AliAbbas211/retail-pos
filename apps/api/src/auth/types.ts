import type { Role } from '@retail-pos/core';

export interface UserRecord {
  id: string;
  branchId: string;
  name: string;
  /** Phone number or email the person logs in with (stored lower-case). */
  identifier: string;
  passwordHash: string;
  role: Role;
  /** Cashiers only: highest discount percent allowed without approval. */
  maxDiscountPercent?: number;
  isActive: boolean;
  failedAttempts: number;
  lockedUntil?: string;
  createdAt: string;
}

/** What the API may show: never the hash or lock counters. */
export type UserView = Omit<UserRecord, 'passwordHash' | 'failedAttempts' | 'lockedUntil'>;

export interface UserRepository {
  insert(user: UserRecord): Promise<void>;
  findById(id: string): Promise<UserRecord | undefined>;
  findByIdentifier(identifier: string): Promise<UserRecord | undefined>;
  listByBranch(branchId: string): Promise<UserRecord[]>;
  save(user: UserRecord): Promise<void>;
}
