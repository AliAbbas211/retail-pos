import { describe, expect, it } from 'vitest';
import { errorCode, MESSAGES, say } from '../src/lib/customer/messages';

describe('say (customer)', () => {
  it('returns the Urdu and English text for a known code', () => {
    expect(say('EMPTY_ORDER', 'ur')).toBe('Cart khali hai.');
    expect(say('EMPTY_ORDER', 'en')).toBe('Your cart is empty.');
  });

  it('covers the shop-code and login-security codes added this session', () => {
    expect(say('BRANCH_NOT_FOUND', 'en')).toContain('shop');
    expect(say('ACCOUNT_LOCKED', 'en')).toContain('locked');
    expect(say('TOO_MANY_ATTEMPTS', 'en')).toContain('Too many attempts');
    expect(MESSAGES.BRANCH_NOT_FOUND).toBeDefined();
    expect(MESSAGES.ACCOUNT_LOCKED).toBeDefined();
    expect(MESSAGES.TOO_MANY_ATTEMPTS).toBeDefined();
  });

  it('falls back to a generic "Problem: CODE" / "Masla: CODE" message for an unknown code', () => {
    expect(say('NOT_A_REAL_CODE', 'en')).toBe('Problem: NOT_A_REAL_CODE');
    expect(say('NOT_A_REAL_CODE', 'ur')).toBe('Masla: NOT_A_REAL_CODE');
  });

  it('every entry in MESSAGES has both an ur and en string', () => {
    for (const [code, entry] of Object.entries(MESSAGES)) {
      expect(typeof entry.ur, `${code}.ur`).toBe('string');
      expect(typeof entry.en, `${code}.en`).toBe('string');
      expect(entry.ur.length, `${code}.ur`).toBeGreaterThan(0);
      expect(entry.en.length, `${code}.en`).toBeGreaterThan(0);
    }
  });
});

describe('errorCode (customer)', () => {
  it('reads the code off an object error', () => {
    expect(errorCode({ code: 'BRANCH_NOT_FOUND' })).toBe('BRANCH_NOT_FOUND');
  });

  it('reads the code from the message of a plain Error, before the first colon', () => {
    expect(errorCode(new Error('NETWORK: timeout'))).toBe('NETWORK');
  });

  it('falls back to UNKNOWN for anything else', () => {
    expect(errorCode('plain string')).toBe('UNKNOWN');
    expect(errorCode(undefined)).toBe('UNKNOWN');
  });
});
