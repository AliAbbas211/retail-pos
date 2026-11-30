import { describe, expect, it } from 'vitest';
import { errorCode, errorText } from '../src/lib/errors';

describe('errorCode', () => {
  it('reads the code off an object error', () => {
    expect(errorCode({ code: 'VALIDATION_FAILED' })).toBe('VALIDATION_FAILED');
  });

  it('falls back to UNKNOWN for anything without a string code', () => {
    expect(errorCode(new Error('boom'))).toBe('UNKNOWN');
    expect(errorCode('just a string')).toBe('UNKNOWN');
    expect(errorCode(null)).toBe('UNKNOWN');
    expect(errorCode(undefined)).toBe('UNKNOWN');
    expect(errorCode({ code: 42 })).toBe('UNKNOWN');
  });
});

describe('errorText', () => {
  it('translates a known error code into the given language', () => {
    expect(errorText({ code: 'VALIDATION_FAILED' }, 'en')).not.toContain('errors.VALIDATION_FAILED');
    expect(typeof errorText({ code: 'VALIDATION_FAILED' }, 'ur')).toBe('string');
  });

  it('falls back to a generic "Problem: CODE" message for an unknown code', () => {
    expect(errorText({ code: 'TOTALLY_MADE_UP' }, 'en')).toBe('Problem: TOTALLY_MADE_UP');
    expect(errorText({ code: 'TOTALLY_MADE_UP' }, 'ur')).toBe('Masla: TOTALLY_MADE_UP');
  });
});
