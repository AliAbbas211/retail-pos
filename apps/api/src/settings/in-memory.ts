import type { LoyaltyConfig } from '@retail-pos/core';
import type { SettingsRepository } from './types';

export class InMemorySettingsRepository implements SettingsRepository {
  private loyalty = new Map<string, LoyaltyConfig>();

  snapshot() {
    return structuredClone([...this.loyalty.entries()]);
  }
  restore(s: ReturnType<InMemorySettingsRepository['snapshot']>): void {
    this.loyalty = new Map(s);
  }

  async getLoyalty(branchId: string): Promise<LoyaltyConfig | undefined> {
    const c = this.loyalty.get(branchId);
    return c && { ...c };
  }

  async saveLoyalty(branchId: string, config: LoyaltyConfig): Promise<void> {
    this.loyalty.set(branchId, { ...config });
  }
}
