import { describe, expect, it } from 'vitest';
import { unitLabel } from '../src/lib/units';

describe('unitLabel', () => {
  it('maps known unit codes to their short label', () => {
    expect(unitLabel('PIECE')).toBe('pcs');
    expect(unitLabel('KG')).toBe('kg');
    expect(unitLabel('GRAM')).toBe('g');
    expect(unitLabel('LITRE')).toBe('L');
    expect(unitLabel('METRE')).toBe('m');
    expect(unitLabel('DOZEN')).toBe('dozen');
    expect(unitLabel('PACK')).toBe('pack');
    expect(unitLabel('CARTON')).toBe('carton');
  });

  it('lowercases an unknown unit instead of crashing', () => {
    expect(unitLabel('BOX')).toBe('box');
    expect(unitLabel('ROLL')).toBe('roll');
  });
});
