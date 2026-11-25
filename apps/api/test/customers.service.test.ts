import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { CustomerError } from '../src/customers/service';
import { BRANCH, cash, makeWorld, owner } from './fixtures';

let w: Awaited<ReturnType<typeof makeWorld>>;

beforeEach(async () => {
  w = await makeWorld();
});

describe('createCustomer', () => {
  it('creates a customer with zero balance and zero points', async () => {
    const c = await w.customers.createCustomer(BRANCH, { name: 'Ayesha', phone: '0301-2223334', creditLimit: rs(5000) });
    expect(c).toMatchObject({ name: 'Ayesha', udhaarBalance: 0, points: 0, creditLimit: rs(5000) });
  });

  it('needs a name and a phone, and a sensible credit limit', async () => {
    await expect(w.customers.createCustomer(BRANCH, { name: ' ', phone: '1' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['NAME_REQUIRED'] });
    await expect(w.customers.createCustomer(BRANCH, { name: 'A', phone: '' })).rejects.toMatchObject({ details: ['PHONE_REQUIRED'] });
    await expect(w.customers.createCustomer(BRANCH, { name: 'A', phone: '1', creditLimit: -5 })).rejects.toMatchObject({ details: ['CREDIT_LIMIT_INVALID'] });
  });

  it('does not allow the same phone twice in a branch, but allows it in another branch', async () => {
    await expect(w.customers.createCustomer(BRANCH, { name: 'Dup', phone: '0300-1111111' })).rejects.toBeInstanceOf(CustomerError);
    await expect(w.customers.createCustomer(BRANCH, { name: 'Dup', phone: '0300-1111111' })).rejects.toMatchObject({ code: 'PHONE_TAKEN' });
    await expect(w.customers.createCustomer('branch-2', { name: 'Dup', phone: '0300-1111111' })).resolves.toBeTruthy();
  });
});

describe('listCustomers and getCustomer', () => {
  it('lists this branch only, sorted by name, searchable by name or phone', async () => {
    await w.customers.createCustomer(BRANCH, { name: 'Ayesha', phone: '0301-2223334' });
    await w.customers.createCustomer('branch-2', { name: 'Other', phone: '0302-0000000' });
    expect((await w.customers.listCustomers(BRANCH, {})).map((c) => c.name)).toEqual(['Ayesha', 'Kamran Traders']);
    expect((await w.customers.listCustomers(BRANCH, { search: 'kam' })).map((c) => c.name)).toEqual(['Kamran Traders']);
    expect((await w.customers.listCustomers(BRANCH, { search: '2223334' })).map((c) => c.name)).toEqual(['Ayesha']);
  });

  it('NOT_FOUND for an unknown id or another branch', async () => {
    await expect(w.customers.getCustomer(BRANCH, 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.customers.getCustomer('branch-2', w.kamran.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('receivePayment (Paisay lo)', () => {
  beforeEach(async () => {
    // Rs 600 bill fully on credit.
    await w.sales.createSale(owner, {
      clientId: 'c1', customerId: w.kamran.id, items: [{ productId: w.tapal.id, quantity: 4 }], payments: [], creditAmount: rs(600),
    });
  });

  it('reduces the udhaar balance', async () => {
    expect((await w.customers.getCustomer(BRANCH, w.kamran.id)).udhaarBalance).toBe(rs(600));
    const after = await w.customers.receivePayment(BRANCH, w.kamran.id, rs(250), 'CASH');
    expect(after.udhaarBalance).toBe(rs(350));
  });

  it('records the ledger with a sale entry and a negative payment entry', async () => {
    await w.customers.receivePayment(BRANCH, w.kamran.id, rs(250), 'EASYPAISA');
    const ledger = await w.customers.ledger(BRANCH, w.kamran.id);
    expect(ledger.map((e) => [e.type, e.amount, e.balance])).toEqual([
      ['SALE', rs(600), rs(600)],
      ['PAYMENT', -rs(250), rs(350)],
    ]);
  });

  it('can clear the balance exactly', async () => {
    expect((await w.customers.receivePayment(BRANCH, w.kamran.id, rs(600), 'CASH')).udhaarBalance).toBe(0);
  });

  it('refuses a payment larger than what is owed', async () => {
    await expect(w.customers.receivePayment(BRANCH, w.kamran.id, rs(601), 'CASH')).rejects.toMatchObject({ code: 'PAYMENT_EXCEEDS_BALANCE' });
  });

  it('refuses zero, negative and fractional-paisa amounts', async () => {
    for (const bad of [0, -100, 10.5]) {
      await expect(w.customers.receivePayment(BRANCH, w.kamran.id, bad, 'CASH')).rejects.toMatchObject({ code: 'PAYMENT_INVALID' });
    }
  });
});
