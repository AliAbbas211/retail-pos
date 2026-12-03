import { translate } from '@retail-pos/core';
import { useLang as useAppLang, fill, type Lang } from '../i18n';
import { STRINGS as CUSTOMER_STRINGS } from './strings';

export type { Lang };
export { fill };

/**
 * Customer screens share the app's single language toggle (one setting,
 * not two), but look words up in the customer dictionary instead of the
 * staff one, since some keys (e.g. `login.appName`) exist in both dicts
 * with different text.
 */
export function useLang() {
  const { lang, setLang } = useAppLang();
  const t = (key: string) => translate(CUSTOMER_STRINGS, lang, key);
  return { lang, setLang, t };
}
