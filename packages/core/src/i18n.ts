/** The two languages the apps can show their own text in. */
export type Lang = 'ur' | 'en';

/** One entry's text in both languages. */
export interface Translation {
  ur: string;
  en: string;
}

export type Dictionary = Record<string, Translation>;

/**
 * Looks up `key` in `dict` and returns its text for `lang`. A key that isn't in the dictionary
 * comes back as the key itself, so a missed translation shows up on screen instead of going blank.
 */
export function translate(dict: Dictionary, lang: Lang, key: string): string {
  return dict[key]?.[lang] ?? key;
}
