import type { PushTokenRecord, PushTokenRepository } from './types';

export class InMemoryPushTokenRepository implements PushTokenRepository {
  private tokens: PushTokenRecord[] = [];

  snapshot() {
    return structuredClone(this.tokens);
  }
  restore(s: ReturnType<InMemoryPushTokenRepository['snapshot']>): void {
    this.tokens = s;
  }

  async upsert(rec: PushTokenRecord) {
    const i = this.tokens.findIndex((t) => t.token === rec.token);
    if (i >= 0) this.tokens[i] = structuredClone(rec);
    else this.tokens.push(structuredClone(rec));
  }

  async listByCustomer(branchId: string, customerId: string) {
    return this.tokens.filter((t) => t.branchId === branchId && t.customerId === customerId).map((t) => structuredClone(t));
  }
}
