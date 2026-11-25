import { describe, expect, it } from 'vitest';
import { parseReturnQuantity } from '../src';

const piece = { loose: false, max: 4 };
const kg = { loose: true, max: 2.5 };

describe('parseReturnQuantity', () => {
  it('nothing typed, or 0, means this line is not coming back', () => {
    for (const t of ['', '  ', '0', '0.0']) expect(parseReturnQuantity(t, piece)).toEqual({ qty: 0 });
  });

  it('takes a whole number up to what was left to return', () => {
    expect(parseReturnQuantity('1', piece)).toEqual({ qty: 1 });
    expect(parseReturnQuantity(' 4 ', piece)).toEqual({ qty: 4 });
  });

  it('refuses more than what is left', () => {
    expect(parseReturnQuantity('5', piece)).toEqual({ error: 'RETURN_TOO_MANY' });
    expect(parseReturnQuantity('2.6', kg)).toEqual({ error: 'RETURN_TOO_MANY' });
  });

  it('refuses a fraction for goods sold by the piece, but allows it for kg, litre and the like', () => {
    expect(parseReturnQuantity('1.5', piece)).toEqual({ error: 'QUANTITY_INVALID' });
    expect(parseReturnQuantity('1.5', kg)).toEqual({ qty: 1.5 });
    expect(parseReturnQuantity('0.250', kg)).toEqual({ qty: 0.25 });
  });

  it('refuses anything that is not a plain positive number', () => {
    for (const t of ['abc', '-1', '1,5', '1.2345', '1e2', '--']) expect(parseReturnQuantity(t, kg), t).toEqual({ error: 'QUANTITY_INVALID' });
  });
});
