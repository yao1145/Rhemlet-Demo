import { readMigratingItem } from '../documents/legacy-storage-migration';

export type Language = 'en' | 'zh';
export const DEFAULT_LANGUAGE: Language = 'en';
export const LANGUAGE_STORAGE_KEY = 'rhemlet:language';

export function initialLanguage(): Language {
  const requested = new URLSearchParams(window.location?.search).get('lang');
  if (requested === 'zh' || requested === 'en') return requested;
  try {
    const saved = readMigratingItem(window.localStorage, LANGUAGE_STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch { /* Storage is optional. */ }
  const locales = navigator.languages?.length ? navigator.languages : [navigator.language];
  const locale = locales.find(value => /^(zh|en)(-|$)/i.test(value));
  return locale?.toLowerCase().startsWith('zh') ? 'zh' : DEFAULT_LANGUAGE;
}

// Only an explicit choice should override the browser on future visits.
export function rememberLanguage(language: Language) {
  try { localStorage.setItem(LANGUAGE_STORAGE_KEY, language); } catch { /* Private browsing */ }
  const url = new URL(location.href);
  if (url.searchParams.has('lang')) {
    url.searchParams.set('lang', language);
    history.replaceState(history.state, '', url);
  }
}

export function localizedLink(path: string, language: Language) {
  const url = new URL(path, location.href);
  if (new URLSearchParams(location.search).has('lang')) url.searchParams.set('lang', language);
  return url.href;
}
