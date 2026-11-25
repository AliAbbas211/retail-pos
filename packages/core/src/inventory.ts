import type { Paisa } from './money';

export type Unit = 'PIECE' | 'KG' | 'GRAM' | 'LITRE' | 'METRE' | 'DOZEN' | 'PACK' | 'CARTON';

/** Units that can be sold loose, so fractional quantities make sense. */
const LOOSE_UNITS: ReadonlySet<Unit> = new Set(['KG', 'GRAM', 'LITRE', 'METRE']);

export const isLooseUnit = (unit: Unit): boolean => LOOSE_UNITS.has(unit);

/** Round to 3 decimals (matches Decimal(12,3) in the database) so 0.1 + 0.2 stays 0.3. */
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** On-hand stock = sum of all movements (in positive, out negative). */
export function stockOnHand(movements: ReadonlyArray<{ quantity: number }>): number {
  return round3(movements.reduce((total, m) => total + m.quantity, 0));
}

export type StockStatus = 'OK' | 'LOW' | 'OUT';

export function stockStatus(onHand: number, reorderLevel?: number): StockStatus {
  if (onHand <= 0) return 'OUT';
  if (reorderLevel !== undefined && onHand <= reorderLevel) return 'LOW';
  return 'OK';
}

/** Profit per unit and margin as a percentage of the selling price (one decimal). */
export function unitProfit(costPrice: Paisa, salePrice: Paisa): { profit: Paisa; marginPercent: number } {
  const profit = salePrice - costPrice;
  const marginPercent = salePrice === 0 ? 0 : Math.round((profit / salePrice) * 1000) / 10;
  return { profit, marginPercent };
}

export type LimitPeriod = 'PER_ORDER' | 'PER_DAY';

/** Most one customer may buy of an item, e.g. 5 per bill even when 50 are in stock. */
export interface PurchaseLimit {
  quantity: number;
  period: LimitPeriod;
}

/**
 * How many more the customer may buy now. `alreadyBoughtToday` only matters for PER_DAY.
 * No limit means unlimited.
 */
export function remainingAllowance(limit: PurchaseLimit | undefined, alreadyBoughtToday: number): number {
  if (!limit) return Number.POSITIVE_INFINITY;
  if (limit.period === 'PER_ORDER') return limit.quantity;
  return Math.max(0, round3(limit.quantity - alreadyBoughtToday));
}

export interface ProductInput {
  name: string;
  barcode?: string;
  unit: Unit;
  costPrice: Paisa;
  salePrice: Paisa;
  openingStock?: number;
  reorderLevel?: number;
  purchaseLimit?: PurchaseLimit;
}

export type ProductError =
  | 'NAME_REQUIRED'
  | 'BARCODE_INVALID'
  | 'COST_INVALID'
  | 'PRICE_INVALID'
  | 'STOCK_INVALID'
  | 'REORDER_INVALID'
  | 'LIMIT_INVALID';

export type ProductWarning = 'SALE_BELOW_COST';

export interface ProductValidation {
  valid: boolean;
  errors: ProductError[];
  warnings: ProductWarning[];
}

const isWholePaisa = (n: number): boolean => Number.isInteger(n) && n >= 0;
const isQuantity = (n: number): boolean => Number.isFinite(n) && n >= 0;

export function validateProductInput(input: ProductInput): ProductValidation {
  const errors: ProductError[] = [];
  const warnings: ProductWarning[] = [];

  if (input.name.trim().length === 0) errors.push('NAME_REQUIRED');
  if (input.barcode !== undefined && !/^[0-9]{6,14}$/.test(input.barcode)) errors.push('BARCODE_INVALID');
  if (!isWholePaisa(input.costPrice)) errors.push('COST_INVALID');
  if (!isWholePaisa(input.salePrice)) errors.push('PRICE_INVALID');

  if (input.openingStock !== undefined) {
    const fractionalOk = isLooseUnit(input.unit);
    if (!isQuantity(input.openingStock) || (!fractionalOk && !Number.isInteger(input.openingStock))) {
      errors.push('STOCK_INVALID');
    }
  }
  if (input.reorderLevel !== undefined && !isQuantity(input.reorderLevel)) errors.push('REORDER_INVALID');

  const limit = input.purchaseLimit;
  if (limit !== undefined) {
    const periodOk = limit.period === 'PER_ORDER' || limit.period === 'PER_DAY';
    const qtyOk =
      Number.isFinite(limit.quantity) &&
      limit.quantity > 0 &&
      (isLooseUnit(input.unit) || Number.isInteger(limit.quantity));
    if (!periodOk || !qtyOk) errors.push('LIMIT_INVALID');
  }

  if (isWholePaisa(input.costPrice) && isWholePaisa(input.salePrice) && input.salePrice < input.costPrice) {
    warnings.push('SALE_BELOW_COST');
  }

  return { valid: errors.length === 0, errors, warnings };
}
