import { describe, expect, it } from 'vitest';
import { translate, type Dictionary } from '../src/i18n';

const dict: Dictionary = {
  hello: { ur: 'Salam', en: 'Hello' },
  'nav.items': { ur: 'Items', en: 'Items' },
};

describe('translate', () => {
  it('picks the Roman Urdu text when the language is ur', () => {
    expect(translate(dict, 'ur', 'hello')).toBe('Salam');
  });

  it('picks the English text when the language is en', () => {
    expect(translate(dict, 'en', 'hello')).toBe('Hello');
  });

  it('falls back to the key itself when the key is missing from the dictionary, so a missed translation is visible rather than silently blank', () => {
    expect(translate(dict, 'en', 'nav.suppliers')).toBe('nav.suppliers');
  });

  it('works with dotted namespace-style keys', () => {
    expect(translate(dict, 'en', 'nav.items')).toBe('Items');
  });
});
