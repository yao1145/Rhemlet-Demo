export const LEGACY_STORAGE_PREFIX = 'reactive-md:';
export const CURRENT_STORAGE_PREFIX = 'rhemlet:';
export const LEGACY_MIGRATION_SENTINEL_KEY = 'rhemlet:legacy-migration:v1';

export const LEGACY_LIBRARY_STORAGE_KEY = 'reactive-md:documents:v1';
export const LEGACY_JOURNAL_PREFIX = `${LEGACY_LIBRARY_STORAGE_KEY}:write:`;
export const CURRENT_LIBRARY_STORAGE_KEY = 'rhemlet:documents:v1';
export const CURRENT_JOURNAL_PREFIX = `${CURRENT_LIBRARY_STORAGE_KEY}:write:`;

export interface LegacyStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  readonly length?: number;
  key?(index: number): string | null;
}

export interface LegacyLibraryMigrationResult {
  migrated: boolean;
  /** Non-null only when legacy library exists, target is absent, and setItem failed (read-only/quota). */
  fallbackLibraryText: string | null;
}

function safeGet(storage: LegacyStorageLike, key: string): string | null | undefined {
  try { return storage.getItem(key); } catch { return undefined; }
}

function safeSet(storage: LegacyStorageLike, key: string, value: string): boolean {
  try { storage.setItem(key, value); return true; } catch { return false; }
}

function collectLegacyKeys(storage: LegacyStorageLike, prefix: string): string[] | null {
  if (typeof storage.key !== 'function' || typeof storage.length !== 'number') return null;
  const keys: string[] = [];
  try {
    const count = storage.length;
    for (let i = 0; i < count; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
  } catch {
    return null;
  }
  return keys;
}

function readAppliedJournalIds(text: string | null | undefined): Set<string> {
  if (!text) return new Set();
  try {
    const applied = JSON.parse(text)?.checkpoint?.applied;
    return new Set(Array.isArray(applied) ? applied.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

function copyIfMissing(
  storage: LegacyStorageLike,
  legacyKey: string,
  nextKey: string,
): { copied: boolean; failed: boolean; legacyValue: string | null } {
  const legacyValue = safeGet(storage, legacyKey);
  if (legacyValue === null || legacyValue === undefined) {
    return { copied: false, failed: legacyValue === undefined, legacyValue: null };
  }
  const existing = safeGet(storage, nextKey);
  if (existing !== null) {
    return { copied: false, failed: existing === undefined, legacyValue };
  }
  const ok = safeSet(storage, nextKey, legacyValue);
  return { copied: ok, failed: !ok, legacyValue };
}

/**
 * Copy legacy library snapshot and unapplied write journal entries to `rhemlet:*` keys.
 * Does not delete legacy keys and does not write the app-wide migration sentinel, so
 * direct `loadLibrary(mockStorage, now)` calls migrate cleanly without side-effect keys.
 */
export function migrateLegacyLibraryStorage(storage: LegacyStorageLike | undefined): LegacyLibraryMigrationResult {
  if (!storage) return { migrated: false, fallbackLibraryText: null };
  if (safeGet(storage, LEGACY_MIGRATION_SENTINEL_KEY) === '1') {
    return { migrated: false, fallbackLibraryText: null };
  }

  let migrated = false;
  let fallbackLibraryText: string | null = null;

  const libraryResult = copyIfMissing(storage, LEGACY_LIBRARY_STORAGE_KEY, CURRENT_LIBRARY_STORAGE_KEY);
  if (libraryResult.copied) migrated = true;
  if (libraryResult.failed && libraryResult.legacyValue !== null && safeGet(storage, CURRENT_LIBRARY_STORAGE_KEY) === null) {
    fallbackLibraryText = libraryResult.legacyValue;
  }

  const journalKeys = collectLegacyKeys(storage, LEGACY_JOURNAL_PREFIX);
  if (journalKeys && journalKeys.length > 0) {
    const applied = readAppliedJournalIds(safeGet(storage, CURRENT_LIBRARY_STORAGE_KEY) ?? fallbackLibraryText);
    for (const legacyKey of journalKeys) {
      const id = legacyKey.slice(LEGACY_JOURNAL_PREFIX.length);
      if (applied.has(id)) continue;
      if (copyIfMissing(storage, legacyKey, `${CURRENT_JOURNAL_PREFIX}${id}`).copied) migrated = true;
    }
  }

  return { migrated, fallbackLibraryText };
}

/**
 * Non-destructive, idempotent copy-forward migration from all `reactive-md:*` keys
 * (library, write journal, drafts, preferences, component state, intro flag, etc.)
 * to their `rhemlet:*` counterparts without overwriting existing `rhemlet:*` values.
 */
export function migrateLegacyStorage(storage: LegacyStorageLike | undefined): boolean {
  if (!storage) return false;
  if (safeGet(storage, LEGACY_MIGRATION_SENTINEL_KEY) === '1') return false;

  let migrated = false;
  let hadFailure = false;

  const libraryResult = copyIfMissing(storage, LEGACY_LIBRARY_STORAGE_KEY, CURRENT_LIBRARY_STORAGE_KEY);
  if (libraryResult.copied) migrated = true;
  if (libraryResult.failed) hadFailure = true;

  const canEnumerate = typeof storage.key === 'function' && typeof storage.length === 'number';
  const legacyKeys = collectLegacyKeys(storage, LEGACY_STORAGE_PREFIX);
  if (legacyKeys) {
    const applied = readAppliedJournalIds(safeGet(storage, CURRENT_LIBRARY_STORAGE_KEY) ?? libraryResult.legacyValue);
    for (const legacyKey of legacyKeys) {
      if (legacyKey === LEGACY_LIBRARY_STORAGE_KEY) continue;
      if (legacyKey.startsWith(LEGACY_JOURNAL_PREFIX)) {
        const id = legacyKey.slice(LEGACY_JOURNAL_PREFIX.length);
        if (applied.has(id)) continue;
      }
      const nextKey = `${CURRENT_STORAGE_PREFIX}${legacyKey.slice(LEGACY_STORAGE_PREFIX.length)}`;
      const result = copyIfMissing(storage, legacyKey, nextKey);
      if (result.copied) migrated = true;
      if (result.failed) hadFailure = true;
    }
  } else if (canEnumerate) {
    hadFailure = true;
  }

  // Record completion only when enumeration succeeded and no copy failed, so
  // transient quota errors can retry on the next load.
  if (canEnumerate && !hadFailure) {
    safeSet(storage, LEGACY_MIGRATION_SENTINEL_KEY, '1');
  }

  return migrated;
}
