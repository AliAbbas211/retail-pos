import { describe, expect, it } from 'vitest';
import { toCsv } from '../src/csv';

describe('toCsv', () => {
  it('joins cells with commas and rows with CRLF (what Excel expects)', () => {
    expect(toCsv([['Naam', 'Stock'], ['Chai', 10], ['Chini', 5]])).toBe('Naam,Stock\r\nChai,10\r\nChini,5\r\n');
  });

  it('quotes a cell that has a comma in it, so the comma is not read as a new column', () => {
    expect(toCsv([['Naam', 'Note'], ['Chai', 'bara, sasta']])).toBe('Naam,Note\r\nChai,"bara, sasta"\r\n');
  });

  it('quotes a cell with a double quote, and doubles the quote inside', () => {
    expect(toCsv([['Naam'], ['12" pipe']])).toBe('Naam\r\n"12"" pipe"\r\n');
  });

  it('quotes a cell with a newline in it', () => {
    expect(toCsv([['Note'], ['line one\nline two']])).toBe('Note\r\n"line one\nline two"\r\n');
  });

  it('turns undefined and null into an empty cell, never the word undefined/null', () => {
    expect(toCsv([['A', 'B'], [undefined, null]])).toBe('A,B\r\n,\r\n');
  });

  it('writes numbers plainly, without quotes, even zero', () => {
    expect(toCsv([['Qty'], [0], [12.5]])).toBe('Qty\r\n0\r\n12.5\r\n');
  });

  it('is an empty string for no rows at all', () => {
    expect(toCsv([])).toBe('');
  });
});
