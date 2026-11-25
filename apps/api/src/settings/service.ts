import { DEFAULT_LOYALTY_CONFIG, type LoyaltyConfig } from '@retail-pos/core';
import type { UnitOfWork } from '../store';

export class SettingsError extends Error {
  readonly code = 'VALIDATION_FAILED' as const;
  constructor(public readonly details: string[]) {
    super('VALIDATION_FAILED');
    this.name = 'SettingsError';
  }
}

const isWholeNonNegative = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

export class SettingsService {
  constructor(private readonly uow: UnitOfWork) {}

  async getLoyalty(branchId: string): Promise<LoyaltyConfig> {
    return this.uow.run(async (r) => (await r.settings.getLoyalty(branchId)) ?? { ...DEFAULT_LOYALTY_CONFIG });
  }

  async setLoyalty(branchId: string, config: LoyaltyConfig): Promise<LoyaltyConfig> {
    const errors: string[] = [];
    if (typeof config.enabled !== 'boolean') errors.push('ENABLED_INVALID');
    if (config.mode !== 'PER_BILL' && config.mode !== 'MONTHLY') errors.push('MODE_INVALID');
    if (!isWholeNonNegative(config.minBillAmount)) errors.push('MIN_BILL_INVALID');
    if (!isWholeNonNegative(config.unitAmount) || config.unitAmount === 0) errors.push('UNIT_AMOUNT_INVALID');
    if (!isWholeNonNegative(config.pointsPerUnit)) errors.push('POINTS_PER_UNIT_INVALID');
    if (!isWholeNonNegative(config.redeemValuePerPoint)) errors.push('REDEEM_VALUE_INVALID');
    if (errors.length > 0) throw new SettingsError(errors);

    const clean: LoyaltyConfig = {
      enabled: config.enabled,
      mode: config.mode,
      minBillAmount: config.minBillAmount,
      unitAmount: config.unitAmount,
      pointsPerUnit: config.pointsPerUnit,
      redeemValuePerPoint: config.redeemValuePerPoint,
    };
    await this.uow.run((r) => r.settings.saveLoyalty(branchId, clean));
    return clean;
  }
}
