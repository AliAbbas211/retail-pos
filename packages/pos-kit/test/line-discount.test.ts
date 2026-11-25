import { describe, expect, it } from 'vitest';
import { priceAfterPercentOff } from '../src';

describe('priceAfterPercentOff', () => {
  it('takes a round percent off the shelf price, in paisa', () => {
    expect(priceAfterPercentOff(15000, 10)).toBe(13500);
    expect(priceAfterPercentOff(15000, 5)).toBe(14250);
    expect(priceAfterPercentOff(20000, 25)).toBe(15000);
  });

  it('rounds to the nearest paisa when the percent does not divide evenly', () => {
    expect(priceAfterPercentOff(10000, 7)).toBe(9300);
    expect(priceAfterPercentOff(9999, 10)).toBe(8999); // 8999.1 rounds down
  });

  it('0% leaves the price unchanged, 100% makes it free', () => {
    expect(priceAfterPercentOff(15000, 0)).toBe(15000);
    expect(priceAfterPercentOff(15000, 100)).toBe(0);
  });
});
