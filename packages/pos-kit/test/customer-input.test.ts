import { describe, expect, it } from 'vitest';
import { customerPrefill } from '../src';

describe('customerPrefill', () => {
  it('puts a typed phone number in the phone box', () => {
    expect(customerPrefill('0300 1111111')).toEqual({ name: '', phone: '0300 1111111' });
    expect(customerPrefill('+92-300-1111111')).toEqual({ name: '', phone: '+92-300-1111111' });
  });

  it('puts typed words in the name box', () => {
    expect(customerPrefill('  Kamran Traders ')).toEqual({ name: 'Kamran Traders', phone: '' });
  });

  it('leaves both empty for nothing, and does not mistake a short number for a phone', () => {
    expect(customerPrefill('')).toEqual({ name: '', phone: '' });
    expect(customerPrefill('   ')).toEqual({ name: '', phone: '' });
    expect(customerPrefill('12')).toEqual({ name: '12', phone: '' });
  });

  it('keeps a name that has digits in it as a name', () => {
    expect(customerPrefill('Shop 5')).toEqual({ name: 'Shop 5', phone: '' });
  });
});
