export const LEGACY_STORAGE_PREFIX = 'reactive-md:';
export const CURRENT_STORAGE_PREFIX = 'rhemlet:';
export const LEGACY_MIGRATION_SENTINEL_KEY = 'rhemlet:legacy-migration:v1';

const LIBRARY_MIGRATION_KEY = 'rhemlet:library-migration:v1';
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

type MigratingReader = Pick<Storage, 'getItem'>;
type MigratingRemover = Pick<Storage, 'getItem' | 'removeItem'>;

function pendingLegacyKey(storage: MigratingReader, key: string): string | undefined {
  if (key.startsWith(CURRENT_STORAGE_PREFIX) && storage.getItem(LEGACY_MIGRATION_SENTINEL_KEY) !== '1') {
    return LEGACY_STORAGE_PREFIX + key.slice(CURRENT_STORAGE_PREFIX.length);
  }
}

/** Copying can fail at quota. Prefer the new value, then read the old namespace in place. */
export function readMigratingItem(storage: MigratingReader, key: string): string | null {
  const current = storage.getItem(key);
  if (current !== null) return current;
  const legacy = pendingLegacyKey(storage, key);
  return legacy === undefined ? null : storage.getItem(legacy);
}

/** A retry must not resurrect an explicit reset made while migration was incomplete. */
export function removeMigratingItem(storage: MigratingRemover, key: string): void {
  const legacy = pendingLegacyKey(storage, key);
  if (legacy !== undefined) storage.removeItem(legacy);
  storage.removeItem(key);
}

export interface LegacyLibraryMigrationResult {
  migrated: boolean;
  pending: boolean;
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
  const keys: string[] = [];
  try {
    const count = storage.length;
    if (typeof count !== 'number' || typeof storage.key !== 'function') return null;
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
 * Record completion separately from drafts and preferences so compaction is safe.
 */
export function migrateLegacyLibraryStorage(storage: LegacyStorageLike | undefined): LegacyLibraryMigrationResult {
  const result: LegacyLibraryMigrationResult = { migrated: false, pending: false, fallbackLibraryText: null };
  if (!storage || safeGet(storage, LEGACY_MIGRATION_SENTINEL_KEY) === '1'
    || safeGet(storage, LIBRARY_MIGRATION_KEY) === '1') return result;

  const library = copyIfMissing(storage, LEGACY_LIBRARY_STORAGE_KEY, CURRENT_LIBRARY_STORAGE_KEY);
  result.migrated = library.copied;
  result.pending = library.failed;
  if (library.failed && safeGet(storage, CURRENT_LIBRARY_STORAGE_KEY) === null) {
    result.fallbackLibraryText = library.legacyValue;
  }
  // Non-enumerable hosts store a direct snapshot with no journal. A throwing
  // accessor is a transient failure, not proof that the journal is empty.
  try { if (!storage.key) return result; } catch { return { ...result, pending: true }; }
  const journalKeys = collectLegacyKeys(storage, LEGACY_JOURNAL_PREFIX);
  if (!journalKeys) return { ...result, pending: true };
  if (journalKeys.length === 0 && library.legacyValue === null) return result;

  const applied = readAppliedJournalIds(safeGet(storage, CURRENT_LIBRARY_STORAGE_KEY) ?? library.legacyValue);
  for (const legacyKey of journalKeys) {
    const id = legacyKey.slice(LEGACY_JOURNAL_PREFIX.length);
    if (applied.has(id)) continue;
    const journal = copyIfMissing(storage, legacyKey, CURRENT_JOURNAL_PREFIX + id);
    result.migrated ||= journal.copied;
    result.pending ||= journal.failed;
  }
  // Compaction drops old journal IDs. Mark the library independently so a
  // failed draft or preference cannot cause those operations to be replayed.
  if (!result.pending) result.pending = !safeSet(storage, LIBRARY_MIGRATION_KEY, '1');
  return result;
}

/**
 * Non-destructive, idempotent copy-forward migration from all `reactive-md:*` keys
 * (library, write journal, drafts, preferences, component state, intro flag, etc.)
 * to their `rhemlet:*` counterparts without overwriting existing `rhemlet:*` values.
 */
export function migrateLegacyStorage(storage: LegacyStorageLike | undefined): boolean {
  if (!storage) return false;
  if (safeGet(storage, LEGACY_MIGRATION_SENTINEL_KEY) === '1') return false;

  const library = migrateLegacyLibraryStorage(storage);
  let migrated = library.migrated;
  let hadFailure = library.pending;

  const legacyKeys = collectLegacyKeys(storage, LEGACY_STORAGE_PREFIX);
  if (legacyKeys) {
    for (const legacyKey of legacyKeys) {
      if (legacyKey === LEGACY_LIBRARY_STORAGE_KEY || legacyKey.startsWith(LEGACY_JOURNAL_PREFIX)) continue;
      const nextKey = `${CURRENT_STORAGE_PREFIX}${legacyKey.slice(LEGACY_STORAGE_PREFIX.length)}`;
      const result = copyIfMissing(storage, legacyKey, nextKey);
      if (result.copied) migrated = true;
      if (result.failed) hadFailure = true;
    }
  }

  // Record completion only when enumeration succeeded and no copy failed, so
  // transient quota errors can retry on the next load.
  if (legacyKeys && !hadFailure) {
    safeSet(storage, LEGACY_MIGRATION_SENTINEL_KEY, '1');
  }

  return migrated;
}
