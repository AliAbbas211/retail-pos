import type { Paisa } from './money';

/**
 * The "activity log" the spec asks for ("who did bill, discount, return") is deliberately NOT a
 * separate write-side audit table: every fact it needs (who sold what, for how much, with how much
 * discount, and who processed a return) is already stored on the sale/return themselves. So this is
 * a pure, read-side VIEW over existing sales + returns, merged and time-sorted -- nothing new is
 * written anywhere, and there is nothing to get out of sync. A sale's bill discount + per-item
 * discount total both count as "discount given" on that bill; a return carries no discount field.
 */

export type ActivityType = 'SALE' | 'RETURN';

export interface ActivityEntry {
  /** ISO instant: when the bill was sold, or when the return was recorded. */
  at: string;
  type: ActivityType;
  staffId: string;
  /** The staff member's name, or their raw id if it could not be resolved (e.g. the account was later removed). */
  staffName: string;
  /** Receipt number for a sale, return number (e.g. 000001-R1) for a return. */
  refNo: string;
  amount: Paisa;
  /** Only present for a SALE: item-level + bill-level discount, combined. */
  discount?: Paisa;
}

export interface SaleActivityInput {
  soldAt: string;
  cashierId: string;
  receiptNo: string;
  netTotal: Paisa;
  itemDiscountTotal: Paisa;
  billDiscount: Paisa;
}

export interface ReturnActivityInput {
  createdAt: string;
  userId: string;
  returnNo: string;
  refundTotal: Paisa;
}

function nameOf(staffNames: Map<string, string> | Record<string, string>, id: string): string {
  const found = staffNames instanceof Map ? staffNames.get(id) : staffNames[id];
  return found ?? id;
}

/** Merges sales and returns into one activity feed, newest first. */
export function buildActivityLog(
  sales: SaleActivityInput[],
  returns: ReturnActivityInput[],
  staffNames: Map<string, string> | Record<string, string>,
): ActivityEntry[] {
  const saleEntries: ActivityEntry[] = sales.map((s) => ({
    at: s.soldAt,
    type: 'SALE',
    staffId: s.cashierId,
    staffName: nameOf(staffNames, s.cashierId),
    refNo: s.receiptNo,
    amount: s.netTotal,
    discount: s.itemDiscountTotal + s.billDiscount,
  }));
  const returnEntries: ActivityEntry[] = returns.map((x) => ({
    at: x.createdAt,
    type: 'RETURN',
    staffId: x.userId,
    staffName: nameOf(staffNames, x.userId),
    refNo: x.returnNo,
    amount: x.refundTotal,
  }));
  return [...saleEntries, ...returnEntries].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}
