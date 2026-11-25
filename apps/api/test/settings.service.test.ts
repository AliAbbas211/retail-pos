import { describe, expect, it } from 'vitest';
import { DEFAULT_LOYALTY_CONFIG, rs } from '@retail-pos/core';
import { createMemoryStore } from '../src/store';
import { SettingsService } from '../src/settings/service';

const make = () => new SettingsService(createMemoryStore().uow);

describe('loyalty settings', () => {
  it('start as the defaults (PER_BILL, Rs 10,000)', async () => {
    expect(await make().getLoyalty('b1')).toEqual(DEFAULT_LOYALTY_CONFIG);
  });

  it('can be changed by the owner to MONTHLY and read back', async () => {
    const s = make();
    const saved = await s.setLoyalty('b1', { ...DEFAULT_LOYALTY_CONFIG, mode: 'MONTHLY', minBillAmount: rs(20_000) });
    expect(saved.mode).toBe('MONTHLY');
    expect((await s.getLoyalty('b1')).minBillAmount).toBe(rs(20_000));
  });

  it('is kept per branch', async () => {
    const s = make();
    await s.setLoyalty('b1', { ...DEFAULT_LOYALTY_CONFIG, enabled: false });
    expect((await s.getLoyalty('b2')).enabled).toBe(true);
  });

  it('rejects a bad mode and bad numbers with error codes', async () => {
    const s = make();
    await expect(s.setLoyalty('b1', { ...DEFAULT_LOYALTY_CONFIG, mode: 'WEEKLY' as never })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['MODE_INVALID'] });
    await expect(s.setLoyalty('b1', { ...DEFAULT_LOYALTY_CONFIG, unitAmount: 0 })).rejects.toMatchObject({ details: ['UNIT_AMOUNT_INVALID'] });
    await expect(s.setLoyalty('b1', { ...DEFAULT_LOYALTY_CONFIG, minBillAmount: -1 })).rejects.toMatchObject({ details: ['MIN_BILL_INVALID'] });
    await expect(s.setLoyalty('b1', { ...DEFAULT_LOYALTY_CONFIG, pointsPerUnit: 1.5 })).rejects.toMatchObject({ details: ['POINTS_PER_UNIT_INVALID'] });
    await expect(s.setLoyalty('b1', { ...DEFAULT_LOYALTY_CONFIG, redeemValuePerPoint: -1 })).rejects.toMatchObject({ details: ['REDEEM_VALUE_INVALID'] });
  });
});
