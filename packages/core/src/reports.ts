import type { Paisa } from './money';

/**
 * Reports. Pure rules; the services only collect the rows of a period and hand them in.
 *
 *  - Days are shop days (UTC+5 by default). A bill counts on the day it was sold, a return on the day it was made.
 *  - net sales = what bills came to - money handed back on returns.
 *  - cost = cost of the goods sold - cost of the goods that went back ON THE SHELF. Damaged goods that went back
 *    are a loss: the money goes back but their cost stays in.
 *  - profit = net sales - cost.
 */

const OFFSET_MINUTES = 300;
const MAX_DAYS = 366;
const DAY_MS = 86_400_000;

export interface ReportSale {
  /** When the bill was made (ISO). */
  soldAt: string;
  netTotal: Paisa;
  costTotal: Paisa;
  /** Item discounts + bill discount. */
  discounts: Paisa;
}

export interface ReportReturn {
  /** When the return was made (ISO). */
  createdAt: string;
  /** Money handed back (udhaar cancelled + cash). */
  refundTotal: Paisa;
  /** Cost of the returned goods that went back on the shelf. */
  restockedCost: Paisa;
}

export interface DayReport {
  date: string;
  bills: number;
  returns: number;
  grossSales: Paisa;
  discounts: Paisa;
  refunds: Paisa;
  netSales: Paisa;
  cost: Paisa;
  profit: Paisa;
}

export interface SalesReport {
  days: DayReport[];
  totals: Omit<DayReport, 'date'> & { averageBill: Paisa };
}

function parseDay(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new RangeError(`not a date (YYYY-MM-DD): ${date}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) throw new RangeError(`not a real date: ${date}`);
  return ms;
}

const shopDate = (iso: string): string => new Date(new Date(iso).getTime() + OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);

export function salesByDay(from: string, to: string, sales: ReportSale[], returns: ReportReturn[]): SalesReport {
  const start = parseDay(from);
  const end = parseDay(to);
  if (end < start) throw new RangeError('from is after to');
  const count = (end - start) / DAY_MS + 1;
  if (count > MAX_DAYS) throw new RangeError(`range is longer than ${MAX_DAYS} days`);

  const byDate = new Map<string, DayReport>();
  const days: DayReport[] = [];
  for (let i = 0; i < count; i++) {
    const date = new Date(start + i * DAY_MS).toISOString().slice(0, 10);
    const day: DayReport = { date, bills: 0, returns: 0, grossSales: 0, discounts: 0, refunds: 0, netSales: 0, cost: 0, profit: 0 };
    byDate.set(date, day);
    days.push(day);
  }
  for (const s of sales) {
    const day = byDate.get(shopDate(s.soldAt));
    if (!day) continue;
    day.bills += 1;
    day.grossSales += s.netTotal;
    day.discounts += s.discounts;
    day.cost += s.costTotal;
  }
  for (const r of returns) {
    const day = byDate.get(shopDate(r.createdAt));
    if (!day) continue;
    day.returns += 1;
    day.refunds += r.refundTotal;
    day.cost -= r.restockedCost;
  }
  const totals = { bills: 0, returns: 0, grossSales: 0, discounts: 0, refunds: 0, netSales: 0, cost: 0, profit: 0 };
  for (const d of days) {
    d.netSales = d.grossSales - d.refunds;
    d.profit = d.netSales - d.cost;
    for (const k of Object.keys(totals) as Array<keyof typeof totals>) totals[k] += d[k];
  }
  return { days, totals: { ...totals, averageBill: totals.bills > 0 ? Math.round(totals.grossSales / totals.bills) : 0 } };
}

// ------------------------------------------------------------------ best sellers

export interface ReportLine {
  productId: string;
  name: string;
  quantity: number;
  /** Value of the line after its own discount. */
  net: Paisa;
  cost: Paisa;
}

export interface ReportReturnedLine {
  productId: string;
  quantity: number;
}

export type TopBy = 'quantity' | 'revenue' | 'profit';

export interface ProductSales {
  productId: string;
  name: string;
  soldQuantity: number;
  returnedQuantity: number;
  netQuantity: number;
  revenue: Paisa;
  cost: Paisa;
  profit: Paisa;
}

const milli = (q: number): number => Math.round(q * 1000);
/** Plain character order (not locale order), so every backend sorts ties the same way. */
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Best sellers. Revenue and cost are the sold lines' values; goods that came back reduce them in proportion to the
 * quantity. Bill-level discounts and loyalty points are not split over the lines, so a product's profit here is an
 * item-level figure (the day report above is exact).
 */
export function topProducts(lines: ReportLine[], returned: ReportReturnedLine[], by: TopBy, limit: number): ProductSales[] {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError(`limit must be a whole number, 1 or more, got ${limit}`);
  const sold = new Map<string, { name: string; qty: number; net: number; cost: number; back: number }>();
  for (const l of lines) {
    const p = sold.get(l.productId) ?? { name: l.name, qty: 0, net: 0, cost: 0, back: 0 };
    p.qty += milli(l.quantity);
    p.net += l.net;
    p.cost += l.cost;
    sold.set(l.productId, p);
  }
  for (const r of returned) {
    const p = sold.get(r.productId);
    if (!p) throw new RangeError(`returned goods that were never sold: ${r.productId}`);
    p.back += milli(r.quantity);
    if (p.back > p.qty) throw new RangeError(`more returned than sold: ${r.productId}`);
  }

  const rows: ProductSales[] = [...sold.entries()].map(([productId, p]) => {
    const netMilli = p.qty - p.back;
    const revenue = p.qty === 0 ? 0 : Math.round((p.net * netMilli) / p.qty);
    const cost = p.qty === 0 ? 0 : Math.round((p.cost * netMilli) / p.qty);
    return { productId, name: p.name, soldQuantity: p.qty / 1000, returnedQuantity: p.back / 1000, netQuantity: netMilli / 1000, revenue, cost, profit: revenue - cost };
  });
  const key: Record<TopBy, (p: ProductSales) => number> = { quantity: (p) => p.netQuantity, revenue: (p) => p.revenue, profit: (p) => p.profit };
  rows.sort((a, b) => key[by](b) - key[by](a) || byText(a.name, b.name) || byText(a.productId, b.productId));
  return rows.slice(0, limit);
}

// ------------------------------------------------------------------ stock value

export interface StockItem {
  onHand: number;
  costPrice: Paisa;
  salePrice: Paisa;
}

export interface StockValue {
  products: number;
  inStock: number;
  outOfStock: number;
  units: number;
  /** What the stock on the shelf cost us. */
  costValue: Paisa;
  /** What it brings at the selling price. */
  retailValue: Paisa;
  potentialProfit: Paisa;
}

export function stockValue(items: StockItem[]): StockValue {
  let inStock = 0;
  let unitsMilli = 0;
  let costValue = 0;
  let retailValue = 0;
  for (const i of items) {
    if (!(i.onHand > 0)) continue;
    inStock += 1;
    unitsMilli += milli(i.onHand);
    costValue += Math.round(i.onHand * i.costPrice);
    retailValue += Math.round(i.onHand * i.salePrice);
  }
  return { products: items.length, inStock, outOfStock: items.length - inStock, units: unitsMilli / 1000, costValue, retailValue, potentialProfit: retailValue - costValue };
}
