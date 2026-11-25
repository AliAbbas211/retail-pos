import { describe, expect, it } from 'vitest';
import { closeCashDay, summarizeCashDay, type CashDayInput } from '../src';

const empty: CashDayInput = {
  salePayments: [],
  saleRefunds: [],
  customerPayments: [],
  supplierPayments: [],
  supplierRefunds: [],
  expenses: [],
  cashIn: 0,
  cashOut: 0,
};

describe('summarizeCashDay', () => {
  it('an empty day keeps the opening cash', () => {
    const s = summarizeCashDay(50_000, empty);
    expect(s.expectedCash).toBe(50_000);
    expect(s.cashIn).toBe(0);
    expect(s.cashOut).toBe(0);
    expect(s.byMethod.CASH).toEqual({ in: 0, out: 0, net: 0 });
  });

  it('cash in the drawer = opening + cash taken - cash paid out; other methods are tracked but not in the drawer', () => {
    const s = summarizeCashDay(100_000, {
      salePayments: [{ method: 'CASH', amount: 30_000 }, { method: 'CARD', amount: 20_000 }, { method: 'EASYPAISA', amount: 5_000 }, { method: 'CASH', amount: 1_500 }],
      saleRefunds: [{ method: 'CASH', amount: 3_000 }, { method: 'CARD', amount: 2_000 }],
      customerPayments: [{ method: 'CASH', amount: 10_000 }, { method: 'BANK_TRANSFER', amount: 7_000 }],
      supplierPayments: [{ method: 'CASH', amount: 12_000 }, { method: 'BANK_TRANSFER', amount: 9_000 }],
      supplierRefunds: [{ method: 'CASH', amount: 500 }],
      expenses: [{ method: 'CASH', amount: 2_500 }, { method: 'EASYPAISA', amount: 800 }],
      cashIn: 4_000,
      cashOut: 6_000,
    });
    // in: 31_500 sales + 10_000 udhaar + 500 supplier refund + 4_000 owner put in = 46_000
    // out: 3_000 refund + 12_000 supplier + 2_500 expense + 6_000 owner took = 23_500
    expect(s.cashIn).toBe(46_000);
    expect(s.cashOut).toBe(23_500);
    expect(s.expectedCash).toBe(100_000 + 46_000 - 23_500);
    expect(s.byMethod.CASH).toEqual({ in: 46_000, out: 23_500, net: 22_500 });
    expect(s.byMethod.CARD).toEqual({ in: 20_000, out: 2_000, net: 18_000 });
    expect(s.byMethod.EASYPAISA).toEqual({ in: 5_000, out: 800, net: 4_200 });
    expect(s.byMethod.BANK_TRANSFER).toEqual({ in: 7_000, out: 9_000, net: -2_000 });
    expect(s.byMethod.JAZZCASH).toEqual({ in: 0, out: 0, net: 0 });
  });

  it('breaks the day down by reason, so the owner sees where money came from and went', () => {
    const s = summarizeCashDay(0, {
      ...empty,
      salePayments: [{ method: 'CASH', amount: 1_000 }, { method: 'CARD', amount: 500 }],
      saleRefunds: [{ method: 'CASH', amount: 100 }],
      customerPayments: [{ method: 'CASH', amount: 200 }],
      supplierPayments: [{ method: 'CASH', amount: 300 }],
      supplierRefunds: [{ method: 'CASH', amount: 50 }],
      expenses: [{ method: 'CASH', amount: 40 }, { method: 'CARD', amount: 10 }],
      cashIn: 7,
      cashOut: 9,
    });
    expect(s.totals).toEqual({ sales: 1_500, saleRefunds: 100, customerPayments: 200, supplierPayments: 300, supplierRefunds: 50, expenses: 50, ownerIn: 7, ownerOut: 9 });
  });

  it('the drawer may be told to hold a negative amount (more went out than was in): it is shown, not hidden', () => {
    const s = summarizeCashDay(1_000, { ...empty, expenses: [{ method: 'CASH', amount: 5_000 }] });
    expect(s.expectedCash).toBe(-4_000);
  });

  it('refuses amounts that are not whole non-negative paisa, and unknown methods', () => {
    expect(() => summarizeCashDay(-1, empty)).toThrow(RangeError);
    expect(() => summarizeCashDay(1.5, empty)).toThrow(RangeError);
    expect(() => summarizeCashDay(0, { ...empty, cashIn: -1 })).toThrow(RangeError);
    expect(() => summarizeCashDay(0, { ...empty, salePayments: [{ method: 'CASH', amount: 0.5 }] })).toThrow(RangeError);
    expect(() => summarizeCashDay(0, { ...empty, salePayments: [{ method: 'CASH', amount: -5 }] })).toThrow(RangeError);
    expect(() => summarizeCashDay(0, { ...empty, expenses: [{ method: 'GOLD' as never, amount: 5 }] })).toThrow(RangeError);
  });

  it('does not change what it is given', () => {
    const input: CashDayInput = { ...empty, salePayments: [{ method: 'CASH', amount: 5 }] };
    const copy = structuredClone(input);
    summarizeCashDay(0, input);
    expect(input).toEqual(copy);
  });
});

describe('closeCashDay', () => {
  it('compares the counted cash with the expected cash', () => {
    expect(closeCashDay(120_000, 120_000)).toEqual({ expectedCash: 120_000, countedCash: 120_000, variance: 0, status: 'BALANCED' });
    expect(closeCashDay(120_000, 119_500)).toEqual({ expectedCash: 120_000, countedCash: 119_500, variance: -500, status: 'SHORT' });
    expect(closeCashDay(120_000, 121_000)).toEqual({ expectedCash: 120_000, countedCash: 121_000, variance: 1_000, status: 'OVER' });
  });

  it('refuses counted cash that is not whole non-negative paisa', () => {
    expect(() => closeCashDay(1_000, -1)).toThrow(RangeError);
    expect(() => closeCashDay(1_000, 10.5)).toThrow(RangeError);
    expect(() => closeCashDay(1_000, Number.NaN)).toThrow(RangeError);
  });

  it('works when the expected cash is negative', () => {
    expect(closeCashDay(-4_000, 0)).toMatchObject({ variance: 4_000, status: 'OVER' });
  });
});
