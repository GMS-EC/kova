import { useCallback } from 'react';
import { EN } from './en';
import { useStore } from '../store/useStore';

export type Language = 'es' | 'en';
export type TranslationKey = keyof typeof EN;

const EN_DICT: Record<string, string> = EN;

function interpolate(text: string, params?: Record<string, string | number>): string {
  if (!params) return text;
  let out = text;
  for (const [k, v] of Object.entries(params)) {
    out = out.replaceAll(`{${k}}`, String(v));
  }
  return out;
}

export function translateDynamic(
  text: string,
  lang: Language,
  params?: Record<string, string | number>
): string {
  const out = lang === 'en' ? EN_DICT[text] ?? text : text;
  return interpolate(out, params);
}

export function translate(
  text: TranslationKey,
  lang: Language,
  params?: Record<string, string | number>
): string {
  return translateDynamic(text, lang, params);
}

export function tDynamic(text: string, params?: Record<string, string | number>): string {
  return translateDynamic(text, useStore.getState().language, params);
}

export function tStatic(text: TranslationKey, params?: Record<string, string | number>): string {
  return translate(text, useStore.getState().language, params);
}

export function useI18n() {
  const language = useStore((s) => s.language);
  const setLanguage = useStore((s) => s.setLanguage);
  const t = useCallback(
    (text: TranslationKey, params?: Record<string, string | number>) =>
      translate(text, language, params),
    [language]
  );
  return { lang: language, setLang: setLanguage, t };
}
