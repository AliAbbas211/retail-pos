import { UniqueViolationError } from '../store';
import type { UserRecord, UserRepository } from './types';

export class InMemoryUserRepository implements UserRepository {
  private users = new Map<string, UserRecord>();

  snapshot() {
    return structuredClone([...this.users.entries()]);
  }
  restore(s: ReturnType<InMemoryUserRepository['snapshot']>): void {
    this.users = new Map(s);
  }

  async insert(user: UserRecord): Promise<void> {
    for (const u of this.users.values()) if (u.identifier === user.identifier) throw new UniqueViolationError('users_identifier_uq');
    this.users.set(user.id, { ...user });
  }

  async findById(id: string): Promise<UserRecord | undefined> {
    const u = this.users.get(id);
    return u && { ...u };
  }

  async findByIdentifier(identifier: string): Promise<UserRecord | undefined> {
    for (const u of this.users.values()) if (u.identifier === identifier) return { ...u };
    return undefined;
  }

  async listByBranch(branchId: string): Promise<UserRecord[]> {
    return [...this.users.values()].filter((u) => u.branchId === branchId).map((u) => ({ ...u }));
  }

  async save(user: UserRecord): Promise<void> {
    this.users.set(user.id, { ...user });
  }
}
