import { assertPaisa, rs, type Paisa } from './money';

/**
 * Loyalty rules. Defaults match the agreed brief: customers earn points on bills
 * of Rs 10,000 and above. Everything is configurable per shop.
 *
 * The shop owner chooses the `mode` in settings:
 *  - PER_BILL: a bill qualifies when the amount actually payable (after all discounts
 *    and after any points redeemed on that bill) is >= minBillAmount.
 *  - MONTHLY: the customer's payable spend is added up over the calendar month. Once the
 *    month total reaches minBillAmount, the WHOLE month spend earns points (catch-up),
 *    and every later bill that month earns its own share.
 *  - Points = floor(spend / unitAmount) * pointsPerUnit.
 *  - Each point redeems for `redeemValuePerPoint` paisa.
 */
export type LoyaltyMode = 'PER_BILL' | 'MONTHLY';

export interface LoyaltyConfig {
  enabled: boolean;
  mode: LoyaltyMode;
  /** Threshold: per bill (PER_BILL) or per month total (MONTHLY). */
  minBillAmount: Paisa;
  unitAmount: Paisa;
  pointsPerUnit: number;
  redeemValuePerPoint: Paisa;
}

export const DEFAULT_LOYALTY_CONFIG: LoyaltyConfig = {
  enabled: true,
  mode: 'PER_BILL',
  minBillAmount: rs(10_000),
  unitAmount: rs(100), // 1 point per Rs 100 ...
  pointsPerUnit: 1,
  redeemValuePerPoint: rs(1), // ... and 1 point = Rs 1
};

/**
 * What the customer has already done in the current period (MONTHLY mode only).
 * Callers compute it from completed sales (net of returns) and the points ledger.
 */
export interface PeriodContext {
  /** Payable spend in this period BEFORE the bill being calculated. */
  spendBefore: Paisa;
  /** Points already earned in this period (EARN minus REVERSAL). */
  pointsEarnedInPeriod: number;
}

/** Total points a period spend is entitled to (0 below the threshold). */
export function periodEntitlement(
  totalSpend: Paisa,
  config: LoyaltyConfig = DEFAULT_LOYALTY_CONFIG,
): number {
  assertPaisa(totalSpend, 'spend');
  if (totalSpend < config.minBillAmount) return 0;
  return Math.floor(totalSpend / config.unitAmount) * config.pointsPerUnit;
}

/**
 * Points earned by one bill. `payableTotal` is the amount actually payable.
 * PER_BILL ignores `period`; MONTHLY uses it (defaults to "first bill of the month").
 */
export function calculateEarnedPoints(
  payableTotal: Paisa,
  config: LoyaltyConfig = DEFAULT_LOYALTY_CONFIG,
  period?: PeriodContext,
): number {
  assertPaisa(payableTotal, 'payable total');
  if (payableTotal < 0) throw new RangeError(`payable total must not be negative, got ${payableTotal}`);
  if (!config.enabled) return 0;

  if (config.mode === 'PER_BILL') return periodEntitlement(payableTotal, config);

  const spendBefore = period?.spendBefore ?? 0;
  const alreadyEarned = period?.pointsEarnedInPeriod ?? 0;
  assertPaisa(spendBefore, 'spendBefore');
  return Math.max(0, periodEntitlement(spendBefore + payableTotal, config) - alreadyEarned);
}

/**
 * Signed correction for MONTHLY mode: entitlement for the period's current net spend
 * minus points already earned. Positive = grant, negative = reverse (e.g. after a return).
 */
export function reconcilePeriodPoints(
  periodSpend: Paisa,
  pointsEarnedInPeriod: number,
  config: LoyaltyConfig = DEFAULT_LOYALTY_CONFIG,
): number {
  if (!config.enabled) return 0;
  return periodEntitlement(periodSpend, config) - pointsEarnedInPeriod;
}

/**
 * Calendar-month window containing `date`, in shop time. Default offset is Pakistan (UTC+5, no DST).
 * `start` is inclusive, `endExclusive` is the first instant of the next month.
 */
export function periodBounds(
  date: Date,
  utcOffsetMinutes = 300,
): { start: Date; endExclusive: Date } {
  const shift = utcOffsetMinutes * 60_000;
  const local = new Date(date.getTime() + shift);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  return {
    start: new Date(Date.UTC(y, m, 1) - shift),
    endExclusive: new Date(Date.UTC(y, m + 1, 1) - shift),
  };
}

function assertPoints(points: number): void {
  if (!Number.isInteger(points) || points < 0) {
    throw new RangeError(`points must be a non-negative integer, got ${points}`);
  }
}

export function pointsToValue(points: number, config: LoyaltyConfig = DEFAULT_LOYALTY_CONFIG): Paisa {
  assertPoints(points);
  return points * config.redeemValuePerPoint;
}

/** Most points a customer can spend on this bill: bounded by balance and by the bill total. */
export function maxRedeemablePoints(
  balance: number,
  billTotal: Paisa,
  config: LoyaltyConfig = DEFAULT_LOYALTY_CONFIG,
): number {
  if (!config.enabled || billTotal <= 0 || balance <= 0) return 0;
  return Math.min(balance, Math.floor(billTotal / config.redeemValuePerPoint));
}

/**
 * Points to take back when part of a bill is refunded. Proportional to the
 * refunded share, rounded up (in the shop's favour), never more than was earned.
 */
export function pointsToReverseOnReturn(input: {
  earnedPoints: number;
  billNet: Paisa;
  refundedAmount: Paisa;
}): number {
  const { earnedPoints, billNet, refundedAmount } = input;
  if (earnedPoints <= 0 || billNet <= 0 || refundedAmount <= 0) return 0;
  const refunded = Math.min(refundedAmount, billNet);
  const reversed = Math.floor((earnedPoints * refunded + billNet - 1) / billNet); // integer ceil
  return Math.min(earnedPoints, reversed);
}
