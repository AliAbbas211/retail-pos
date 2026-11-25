import { describe, expect, it } from 'vitest';
import { parseQuantity, parseRupees, planPayment } from '../src';

describe('parseRupees', () => {
  it.each([
    ['150', 15000],
    ['150.5', 15050],
    ['150.50', 15050],
    ['0.05', 5],
    ['1,200', 120000],
    ['  75 ', 7500],
    ['0', 0],
    ['.5', 50],
  ])('%s -> %s paisa', (text, paisa) => expect(parseRupees(text)).toBe(paisa));

  it.each(['', '  ', 'abc', '-5', '1.234', '1.2.3', '1e3', 'Rs 5', '--', ',', '.'])('refuses %j', (text) => expect(parseRupees(text)).toBeUndefined());

  it('does not lose paisa to floating point (19.99 is 1999)', () => {
    expect(parseRupees('19.99')).toBe(1999);
    expect(parseRupees('1.15')).toBe(115);
  });
});

describe('parseQuantity', () => {
  it.each([
    ['2', 2],
    ['1.5', 1.5],
    ['0.250', 0.25],
    [' 3 ', 3],
  ])('%s -> %s', (text, q) => expect(parseQuantity(text)).toBe(q));
  it.each(['', '0', '-1', 'x', '1.2345', '1,5'])('refuses %j', (text) => expect(parseQuantity(text)).toBeUndefined());
});

describe('planPayment', () => {
  it('nothing typed means the customer pays exactly the bill', () => {
    expect(planPayment({ netTotal: 4600, method: 'CASH', customerSelected: false })).toEqual({ ok: true, payments: [{ method: 'CASH', amount: 4600 }], credit: 0, change: 0 });
  });
  it('cash over the bill gives change', () => {
    expect(planPayment({ netTotal: 4600, method: 'CASH', received: 5000, customerSelected: false })).toEqual({ ok: true, payments: [{ method: 'CASH', amount: 4600 }], credit: 0, change: 400 });
  });
  it('a card or wallet cannot be overpaid', () => {
    expect(planPayment({ netTotal: 4600, method: 'CARD', received: 5000, customerSelected: false })).toEqual({ ok: false, error: 'OVERPAID' });
  });
  it('paying less puts the rest on udhaar, if there is a customer', () => {
    expect(planPayment({ netTotal: 4600, method: 'CASH', received: 1000, customerSelected: true })).toEqual({ ok: true, payments: [{ method: 'CASH', amount: 1000 }], credit: 3600, change: 0 });
  });
  it('paying nothing with a customer is a full udhaar bill', () => {
    expect(planPayment({ netTotal: 4600, method: 'CASH', received: 0, customerSelected: true })).toEqual({ ok: true, payments: [], credit: 4600, change: 0 });
  });
  it('paying less without a customer is refused', () => {
    expect(planPayment({ netTotal: 4600, method: 'CASH', received: 1000, customerSelected: false })).toEqual({ ok: false, error: 'CUSTOMER_REQUIRED' });
  });
  it('refuses a received amount that is not a valid amount of money', () => {
    expect(planPayment({ netTotal: 4600, method: 'CASH', received: -1, customerSelected: true })).toEqual({ ok: false, error: 'AMOUNT_INVALID' });
    expect(planPayment({ netTotal: 4600, method: 'CASH', received: 10.5, customerSelected: true })).toEqual({ ok: false, error: 'AMOUNT_INVALID' });
  });
  it('a bill of nothing needs no payment', () => {
    expect(planPayment({ netTotal: 0, method: 'CASH', customerSelected: false })).toEqual({ ok: true, payments: [], credit: 0, change: 0 });
  });
});
