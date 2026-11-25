import { applyDiscount, type Discount } from './discount';
import {
  DEFAULT_LOYALTY_CONFIG,
  calculateEarnedPoints,
  maxRedeemablePoints,
  pointsToValue,
  type LoyaltyConfig,
  type PeriodContext,
} from './loyalty';
import { assertPaisa, type Paisa } from './money';

export interface SaleItemInput {
  productId: string;
  name: string;
  /** Selling price per unit, in paisa. */
  unitPrice: Paisa;
  /** Purchase (cost) price per unit, in paisa. Snapshotted so profit stays correct if prices change later. */
  costPrice: Paisa;
  /** May be fractional for loose items (kg, metre). */
  quantity: number;
  /** Discount on this line (percent, or fixed amount for the whole line). */
  discount?: Discount;
}

export interface LoyaltyInput {
  /** Points the customer wants to spend on this bill. */
  redeemPoints?: number;
  /** Customer's current points balance. */
  balance?: number;
  config?: LoyaltyConfig;
  /** Needed for MONTHLY mode: this customer's spend/points so far this month. */
  period?: PeriodContext;
}

export interface SaleInput {
  items: SaleItemInput[];
  /** Applied after item discounts. */
  billDiscount?: Discount;
  /** Pass (even as `{}`) to compute loyalty points for a known customer. */
  loyalty?: LoyaltyInput;
}

export interface SaleLine {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: Paisa;
  gross: Paisa;
  discountAmount: Paisa;
  net: Paisa;
  cost: Paisa;
}

export type SaleWarning =
  | { code: 'LINE_BELOW_COST'; productId: string }
  | { code: 'BILL_BELOW_COST' };

export interface SaleResult {
  lines: SaleLine[];
  /** Sum of line grosses, before any discount. */
  subtotal: Paisa;
  itemDiscountTotal: Paisa;
  afterItemDiscount: Paisa;
  billDiscount: Paisa;
  loyaltyRedeemed: number;
  loyaltyRedeemedAmount: Paisa;
  /** Amount actually payable. */
  netTotal: Paisa;
  costTotal: Paisa;
  /** netTotal - costTotal (after all discounts). */
  profit: Paisa;
  loyaltyEarned: number;
  warnings: SaleWarning[];
}

function validateItem(item: SaleItemInput): void {
  assertPaisa(item.unitPrice, 'unitPrice');
  assertPaisa(item.costPrice, 'costPrice');
  if (item.unitPrice < 0 || item.costPrice < 0) {
    throw new RangeError('prices must not be negative');
  }
  if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
    throw new RangeError(`quantity must be greater than 0, got ${item.quantity}`);
  }
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

/**
 * Pure, deterministic bill calculation. Order of operations:
 *   1. line gross = unitPrice * quantity            (rounded to paisa)
 *   2. item discount per line
 *   3. bill discount on the sum of line nets
 *   4. loyalty points redeemed (capped by balance and bill total)
 *   5. loyalty points earned on the amount actually payable
 * Profit and margin warnings use the final payable amount.
 */
export function calculateSale(input: SaleInput): SaleResult {
  if (input.items.length === 0) throw new RangeError('a sale needs at least one item');

  const warnings: SaleWarning[] = [];

  const lines: SaleLine[] = input.items.map((item) => {
    validateItem(item);
    const gross = Math.round(item.unitPrice * item.quantity);
    const { discountAmount, net } = applyDiscount(gross, item.discount);
    const cost = Math.round(item.costPrice * item.quantity);
    if (net < cost) warnings.push({ code: 'LINE_BELOW_COST', productId: item.productId });
    return {
      productId: item.productId,
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      gross,
      discountAmount,
      net,
      cost,
    };
  });

  const subtotal = sum(lines.map((l) => l.gross));
  const itemDiscountTotal = sum(lines.map((l) => l.discountAmount));
  const afterItemDiscount = sum(lines.map((l) => l.net));

  const bill = applyDiscount(afterItemDiscount, input.billDiscount);

  const loyaltyConfig = input.loyalty?.config ?? DEFAULT_LOYALTY_CONFIG;
  const requested = input.loyalty?.redeemPoints ?? 0;
  const balance = input.loyalty?.balance ?? 0;
  const loyaltyRedeemed =
    requested > 0
      ? Math.min(requested, maxRedeemablePoints(balance, bill.net, loyaltyConfig))
      : 0;
  const loyaltyRedeemedAmount = pointsToValue(loyaltyRedeemed, loyaltyConfig);

  const netTotal = bill.net - loyaltyRedeemedAmount;
  const costTotal = sum(lines.map((l) => l.cost));
  const profit = netTotal - costTotal;

  if (netTotal < costTotal) warnings.push({ code: 'BILL_BELOW_COST' });

  const loyaltyEarned = input.loyalty
    ? calculateEarnedPoints(netTotal, loyaltyConfig, input.loyalty.period)
    : 0;

  return {
    lines,
    subtotal,
    itemDiscountTotal,
    afterItemDiscount,
    billDiscount: bill.discountAmount,
    loyaltyRedeemed,
    loyaltyRedeemedAmount,
    netTotal,
    costTotal,
    profit,
    loyaltyEarned,
    warnings,
  };
}
