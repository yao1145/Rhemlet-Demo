import { DEFAULT_EXAMPLE_ID, resolveExampleId } from '../content/examples';
import { DEFAULT_LANGUAGE, LANGUAGE_STORAGE_KEY, type Language } from '../ui/i18n';
import { LIBRARY_MODE_STORAGE_KEY, type LibraryMode } from './document-library';
import { LEGACY_MIGRATION_SENTINEL_KEY, migrateLegacyStorage } from './legacy-storage-migration';

const SOURCE_PREFIX = 'rhemlet:local:source:';
export const SELECTION_KEY = 'rhemlet:selection';
export const THEME_STORAGE_KEY = 'rhemlet:theme';

/** An explicit light/dark choice wins; otherwise follow the browser preference. */
export type ThemeMode = 'light' | 'dark' | 'system';

export function browserStorage(): Storage | undefined {
  try { return window.localStorage; } catch { return undefined; }
}

export function savedItem(key: string) {
  try {
    const storage = browserStorage();
    if (!storage) return undefined;
    migrateLegacyStorage(storage);
    const current = storage.getItem(key);
    if (current !== null || storage.getItem(LEGACY_MIGRATION_SENTINEL_KEY) === '1') return current;
    return storage.getItem(key.replace(/^rhemlet:/, 'reactive-md:'));
  } catch { return undefined; }
}

export const initialLanguage = (): Language => savedItem(LANGUAGE_STORAGE_KEY) === 'zh' ? 'zh' : DEFAULT_LANGUAGE;

export function initialThemeMode(): ThemeMode {
  const saved = savedItem(THEME_STORAGE_KEY);
  return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
}

export function initialExampleId() {
  const requested = new URLSearchParams(window.location.search).get('example');
  return resolveExampleId(requested) ?? resolveExampleId(savedItem(SELECTION_KEY)) ?? DEFAULT_EXAMPLE_ID;
}

const draftKey = (language: Language, id: string) => `${SOURCE_PREFIX}${language}:${id}`;
const legacyDraftKey = (id: string) => `${SOURCE_PREFIX}${id}`;

export function savedDraft(id: string, language: Language): string | null {
  return savedItem(draftKey(language, id)) ?? (language === 'en' ? savedItem(legacyDraftKey(id)) ?? null : null);
}

export function clearSavedDraft(id: string, language: Language) {
  try {
    const storage = browserStorage();
    if (!storage) return;
    const keys = [draftKey(language, id)];
    if (language === 'en') keys.push(legacyDraftKey(id));
    for (const key of keys) {
      if (storage.getItem(LEGACY_MIGRATION_SENTINEL_KEY) !== '1') {
        storage.removeItem(key.replace(/^rhemlet:/, 'reactive-md:'));
      }
      storage.removeItem(key);
    }
  } catch { /* optional storage */ }
}

export function writeDraft(storage: Storage, language: Language, id: string, text: string) {
  storage.setItem(draftKey(language, id), text);
  if (language === 'en') storage.setItem(legacyDraftKey(id), text);
  storage.setItem(SELECTION_KEY, id);
}

export function writeLibraryMode(mode: LibraryMode) {
  try { browserStorage()?.setItem(LIBRARY_MODE_STORAGE_KEY, mode); } catch { /* optional storage */ }
}
