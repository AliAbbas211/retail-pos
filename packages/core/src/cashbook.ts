import type { Paisa } from './money';

/**
 * Cash book (rozana ka hisaab) and daily closing. Pure rules; the services collect the day's rows and store the result.
 *
 *  - The drawer holds CASH only. Card / Easypaisa / JazzCash / bank money is tracked per method but never counted in the drawer.
 *  - Money in: what customers paid for bills, udhaar they paid back, cash the supplier handed back, cash the owner put in.
 *  - Money out: cash refunded to customers, payments to suppliers, expenses (kharcha), cash the owner took out.
 *  - Expected cash = opening cash + cash in - cash out. At closing the counted cash is compared with it.
 */

export type CashMethod = 'CASH' | 'CARD' | 'EASYPAISA' | 'JAZZCASH' | 'BANK_TRANSFER';
const METHODS: readonly CashMethod[] = ['CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER'];

export interface MethodAmount {
  method: CashMethod;
  amount: Paisa;
}

/** Everything that moved money on one shop day, already filtered to that day by the service. */
export interface CashDayInput {
  /** What customers paid for bills of the day. */
  salePayments: MethodAmount[];
  /** Money handed back to customers for returns. */
  saleRefunds: MethodAmount[];
  /** Udhaar paid back by customers. */
  customerPayments: MethodAmount[];
  /** Paid to suppliers. */
  supplierPayments: MethodAmount[];
  /** Handed back to us by suppliers (maal wapsi). */
  supplierRefunds: MethodAmount[];
  expenses: MethodAmount[];
  /** Cash the owner put into the drawer. */
  cashIn: Paisa;
  /** Cash the owner took out of the drawer. */
  cashOut: Paisa;
}

export interface MethodTotals {
  in: Paisa;
  out: Paisa;
  net: Paisa;
}

export interface CashDaySummary {
  byMethod: Record<CashMethod, MethodTotals>;
  totals: {
    sales: Paisa;
    saleRefunds: Paisa;
    customerPayments: Paisa;
    supplierPayments: Paisa;
    supplierRefunds: Paisa;
    expenses: Paisa;
    ownerIn: Paisa;
    ownerOut: Paisa;
  };
  openingCash: Paisa;
  /** Cash that came into the drawer today. */
  cashIn: Paisa;
  /** Cash that left the drawer today. */
  cashOut: Paisa;
  /** What should be in the drawer now. */
  expectedCash: Paisa;
}

const isPaisa = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;
const sum = (xs: MethodAmount[]): number => xs.reduce((a, x) => a + x.amount, 0);

function check(rows: MethodAmount[], label: string): void {
  for (const r of rows) {
    if (!METHODS.includes(r.method)) throw new RangeError(`${label}: unknown payment method ${String(r.method)}`);
    if (!isPaisa(r.amount)) throw new RangeError(`${label}: amount must be whole paisa, 0 or more, got ${r.amount}`);
  }
}

export function summarizeCashDay(openingCash: Paisa, day: CashDayInput): CashDaySummary {
  if (!isPaisa(openingCash)) throw new RangeError(`openingCash must be whole paisa, 0 or more, got ${openingCash}`);
  if (!isPaisa(day.cashIn)) throw new RangeError(`cashIn must be whole paisa, 0 or more, got ${day.cashIn}`);
  if (!isPaisa(day.cashOut)) throw new RangeError(`cashOut must be whole paisa, 0 or more, got ${day.cashOut}`);
  const groups = { salePayments: day.salePayments, saleRefunds: day.saleRefunds, customerPayments: day.customerPayments, supplierPayments: day.supplierPayments, supplierRefunds: day.supplierRefunds, expenses: day.expenses };
  for (const [label, rows] of Object.entries(groups)) check(rows, label);

  const byMethod = Object.fromEntries(METHODS.map((m) => [m, { in: 0, out: 0, net: 0 }])) as Record<CashMethod, MethodTotals>;
  for (const r of [...day.salePayments, ...day.customerPayments, ...day.supplierRefunds]) byMethod[r.method].in += r.amount;
  for (const r of [...day.saleRefunds, ...day.supplierPayments, ...day.expenses]) byMethod[r.method].out += r.amount;
  // The owner's own cash movements are always cash.
  byMethod.CASH.in += day.cashIn;
  byMethod.CASH.out += day.cashOut;
  for (const m of METHODS) byMethod[m].net = byMethod[m].in - byMethod[m].out;

  return {
    byMethod,
    totals: {
      sales: sum(day.salePayments),
      saleRefunds: sum(day.saleRefunds),
      customerPayments: sum(day.customerPayments),
      supplierPayments: sum(day.supplierPayments),
      supplierRefunds: sum(day.supplierRefunds),
      expenses: sum(day.expenses),
      ownerIn: day.cashIn,
      ownerOut: day.cashOut,
    },
    openingCash,
    cashIn: byMethod.CASH.in,
    cashOut: byMethod.CASH.out,
    expectedCash: openingCash + byMethod.CASH.net,
  };
}

export interface CashClosing {
  expectedCash: Paisa;
  countedCash: Paisa;
  /** counted - expected: negative = cash is missing (short), positive = more than expected (over). */
  variance: Paisa;
  status: 'BALANCED' | 'SHORT' | 'OVER';
}

export function closeCashDay(expectedCash: Paisa, countedCash: Paisa): CashClosing {
  if (!Number.isInteger(expectedCash)) throw new RangeError(`expectedCash must be whole paisa, got ${expectedCash}`);
  if (!isPaisa(countedCash)) throw new RangeError(`countedCash must be whole paisa, 0 or more, got ${countedCash}`);
  const variance = countedCash - expectedCash;
  return { expectedCash, countedCash, variance, status: variance === 0 ? 'BALANCED' : variance < 0 ? 'SHORT' : 'OVER' };
}
