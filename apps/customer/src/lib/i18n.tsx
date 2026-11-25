import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { translate, type Dictionary, type Lang } from '@retail-pos/core';
import { phoneStore } from './storage';

export type { Lang };

const KEY = 'lang';

interface LangValue {
  lang: Lang;
  setLang(lang: Lang): void;
  t(key: string): string;
}

const Ctx = createContext<LangValue | undefined>(undefined);

export function useLang(): LangValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useLang must be used inside LangProvider');
  return v;
}

/** Fills {placeholders} in a translated template with the given values. */
export function fill(template: string, vars: Record<string, string | number>): string {
  return Object.entries(vars).reduce((text, [key, val]) => text.replace(`{${key}}`, String(val)), template);
}

export function LangProvider({ children, dict }: { children: ReactNode; dict: Dictionary }) {
  const [lang, setLangState] = useState<Lang>('ur');

  useEffect(() => {
    void phoneStore.get(KEY).then((v) => {
      if (v === 'en') setLangState('en');
    });
  }, []);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    void phoneStore.set(KEY, l);
  }, []);

  const t = useCallback((key: string) => translate(dict, lang, key), [dict, lang]);

  const value = useMemo<LangValue>(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
