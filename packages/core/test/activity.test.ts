import { describe, expect, it } from 'vitest';
import { buildActivityLog } from '../src/activity';

describe('buildActivityLog()', () => {
  it('turns a sale into a SALE entry with the cashier name resolved and discounts summed', () => {
    const items = buildActivityLog(
      [{ soldAt: '2026-12-01T10:00:00.000Z', cashierId: 'u1', receiptNo: '000001', netTotal: 50000, itemDiscountTotal: 2000, billDiscount: 1000 }],
      [],
      new Map([['u1', 'Kamran']]),
    );
    expect(items).toEqual([
      { at: '2026-12-01T10:00:00.000Z', type: 'SALE', staffId: 'u1', staffName: 'Kamran', refNo: '000001', amount: 50000, discount: 3000 },
    ]);
  });

  it('turns a return into a RETURN entry, with no discount field', () => {
    const items = buildActivityLog(
      [],
      [{ createdAt: '2026-12-01T11:00:00.000Z', userId: 'u2', returnNo: '000001-R1', refundTotal: 12000 }],
      new Map([['u2', 'Sana']]),
    );
    expect(items).toEqual([
      { at: '2026-12-01T11:00:00.000Z', type: 'RETURN', staffId: 'u2', staffName: 'Sana', refNo: '000001-R1', amount: 12000 },
    ]);
  });

  it('falls back to the raw id when a staff member has no resolved name (e.g. account since removed)', () => {
    const items = buildActivityLog(
      [{ soldAt: '2026-12-01T10:00:00.000Z', cashierId: 'gone', receiptNo: '000002', netTotal: 1000, itemDiscountTotal: 0, billDiscount: 0 }],
      [],
      new Map(),
    );
    expect(items[0]!.staffName).toBe('gone');
  });

  it('merges sales and returns and sorts newest first, across both kinds', () => {
    const items = buildActivityLog(
      [
        { soldAt: '2026-12-01T09:00:00.000Z', cashierId: 'u1', receiptNo: '000001', netTotal: 1000, itemDiscountTotal: 0, billDiscount: 0 },
        { soldAt: '2026-12-01T12:00:00.000Z', cashierId: 'u1', receiptNo: '000003', netTotal: 1000, itemDiscountTotal: 0, billDiscount: 0 },
      ],
      [{ createdAt: '2026-12-01T10:30:00.000Z', userId: 'u2', returnNo: '000001-R1', refundTotal: 500 }],
      new Map([['u1', 'Kamran'], ['u2', 'Sana']]),
    );
    expect(items.map((i) => i.refNo)).toEqual(['000003', '000001-R1', '000001']);
  });

  it('accepts a plain staff-name record too, not only a Map', () => {
    const items = buildActivityLog(
      [{ soldAt: '2026-12-01T10:00:00.000Z', cashierId: 'u1', receiptNo: '000001', netTotal: 1000, itemDiscountTotal: 0, billDiscount: 0 }],
      [],
      { u1: 'Kamran' },
    );
    expect(items[0]!.staffName).toBe('Kamran');
  });
});
