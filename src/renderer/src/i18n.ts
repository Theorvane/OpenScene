import { useSyncExternalStore } from 'react';

import { translations } from './translations';

export const LANGUAGE_STORAGE_KEY = 'openscene.language';
export const SUPPORTED_LANGUAGES = ['ko', 'en'] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];

function readLanguage(): Language {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(LANGUAGE_STORAGE_KEY) === 'en' ? 'en' : 'ko';
  } catch {
    return 'ko';
  }
}

const listeners = new Set<() => void>();
let language = readLanguage();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setDocumentLanguage(next: Language): void {
  if (typeof document !== 'undefined') document.documentElement.lang = next;
}

export function bootstrapLanguage(): void {
  language = readLanguage();
  setDocumentLanguage(language);
}

export function setLanguage(next: Language): void {
  if (language === next) return;
  language = next;
  setDocumentLanguage(next);
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
  } catch {
    // The running app still uses the selected language.
  }
  for (const listener of listeners) listener();
}

export function translate(message: string, locale: Language, values?: Readonly<Record<string, string | number>>): string {
  const template = translations[message]?.[locale] ?? message;
  return values === undefined ? template : template.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match));
}

export function useI18n() {
  const locale = useSyncExternalStore(subscribe, () => language, () => 'ko' as const);
  return {
    language: locale,
    setLanguage,
    t: (message: string, values?: Readonly<Record<string, string | number>>) => translate(message, locale, values)
  };
}
