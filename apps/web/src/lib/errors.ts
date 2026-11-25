import { translate, type Lang } from '@retail-pos/core';
import { STRINGS } from './i18n';

export function errorCode(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e && typeof (e as { code: unknown }).code === 'string') return (e as { code: string }).code;
  return 'UNKNOWN';
}

export function errorText(e: unknown, lang: Lang): string {
  const code = errorCode(e);
  const key = `errors.${code}`;
  return key in STRINGS ? translate(STRINGS, lang, key) : (lang === 'en' ? `Problem: ${code}` : `Masla: ${code}`);
}
