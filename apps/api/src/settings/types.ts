import type { LoyaltyConfig } from '@retail-pos/core';

export interface SettingsRepository {
  getLoyalty(branchId: string): Promise<LoyaltyConfig | undefined>;
  saveLoyalty(branchId: string, config: LoyaltyConfig): Promise<void>;
}
