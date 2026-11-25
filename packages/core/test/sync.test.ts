import { describe, expect, it } from 'vitest';
import { MAX_SYNC_BATCH, SYNC_OP_TYPES, SYNC_SETTLE_MS, formatCursor, parseCursor, safeCursor, validateBatch, validateOp } from '../src';

describe('parseCursor', () => {
  it('no cursor means "from the very start"', () => {
    expect(parseCursor(undefined)).toBe(0);
    expect(parseCursor(null)).toBe(0);
    expect(parseCursor('')).toBe(0);
  });
  it('reads whole numbers, as text or as a number', () => {
    expect(parseCursor('0')).toBe(0);
    expect(parseCursor('120')).toBe(120);
    expect(parseCursor(7)).toBe(7);
  });
  it('refuses anything else', () => {
    for (const bad of ['-1', '1.5', 'abc', '12x', ' 5', '1e3', -1, 1.5, Number.NaN, 2 ** 53, '9007199254740993', {}, [], true]) {
      expect(parseCursor(bad), String(bad)).toBeNull();
    }
  });
  it('formatCursor is the text form', () => {
    expect(formatCursor(0)).toBe('0');
    expect(formatCursor(42)).toBe('42');
    expect(parseCursor(formatCursor(42))).toBe(42);
  });
});

describe('safeCursor', () => {
  it('moves to the newest change when nothing is fresh', () => {
    expect(safeCursor(10, 50, [])).toBe(50);
  });
  it('stays put when the journal is empty or has not moved', () => {
    expect(safeCursor(0, 0, [])).toBe(0);
    expect(safeCursor(50, 50, [])).toBe(50);
  });
  it('holds back to just before the oldest fresh change, so a slow transaction that commits later is not missed', () => {
    expect(safeCursor(10, 50, [48, 49, 50])).toBe(47);
    expect(safeCursor(10, 50, [50])).toBe(49);
  });
  it('never goes backwards', () => {
    expect(safeCursor(48, 50, [48, 49, 50])).toBe(48);
    expect(safeCursor(49, 50, [20])).toBe(49);
  });
  it('the settle time is ten seconds', () => {
    expect(SYNC_SETTLE_MS).toBe(10_000);
  });
});

describe('validateOp', () => {
  const ok = { type: 'SALE', clientId: 'bill-1', payload: { items: [] } };
  it('accepts every known type', () => {
    expect(SYNC_OP_TYPES).toEqual(['SALE', 'SALE_RETURN', 'CUSTOMER_PAYMENT', 'CASH_ENTRY']);
    for (const type of SYNC_OP_TYPES) expect(validateOp({ ...ok, type })).toBeNull();
  });
  it('refuses a thing that is not an object', () => {
    for (const bad of [null, undefined, 'SALE', 5, [], true]) expect(validateOp(bad)).toBe('OP_INVALID');
  });
  it('refuses an unknown or missing type', () => {
    expect(validateOp({ ...ok, type: 'PURCHASE' })).toBe('OP_TYPE_INVALID');
    expect(validateOp({ ...ok, type: undefined })).toBe('OP_TYPE_INVALID');
    expect(validateOp({ ...ok, type: 'sale' })).toBe('OP_TYPE_INVALID');
  });
  it('needs a clientId of 1 to 100 characters', () => {
    expect(validateOp({ ...ok, clientId: '' })).toBe('CLIENT_ID_INVALID');
    expect(validateOp({ ...ok, clientId: '   ' })).toBe('CLIENT_ID_INVALID');
    expect(validateOp({ ...ok, clientId: 5 })).toBe('CLIENT_ID_INVALID');
    expect(validateOp({ ...ok, clientId: 'x'.repeat(101) })).toBe('CLIENT_ID_INVALID');
    expect(validateOp({ ...ok, clientId: 'x'.repeat(100) })).toBeNull();
  });
  it('needs a payload object', () => {
    for (const bad of [undefined, null, 'x', 5, []]) expect(validateOp({ ...ok, payload: bad })).toBe('PAYLOAD_INVALID');
    expect(validateOp({ ...ok, payload: {} })).toBeNull();
  });
});

describe('validateBatch', () => {
  it('needs a list with 1 to 100 operations', () => {
    expect(validateBatch(undefined)).toBe('BATCH_INVALID');
    expect(validateBatch('x')).toBe('BATCH_INVALID');
    expect(validateBatch({})).toBe('BATCH_INVALID');
    expect(validateBatch([])).toBe('BATCH_EMPTY');
    expect(MAX_SYNC_BATCH).toBe(100);
    expect(validateBatch(new Array(100).fill(0))).toBeNull();
    expect(validateBatch(new Array(101).fill(0))).toBe('BATCH_TOO_LARGE');
  });
});
