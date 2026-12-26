import { parseLibraryText, serializeLibrary, type LibraryLoadResult, type LibraryState } from './document-library-codec';
import { applyLibraryChange, type LibraryChange } from './document-library-merge';
import {
  CURRENT_JOURNAL_PREFIX,
  LEGACY_JOURNAL_PREFIX,
  CURRENT_LIBRARY_STORAGE_KEY,
  migrateLegacyLibraryStorage,
} from './legacy-storage-migration';

export const LIBRARY_STORAGE_KEY = CURRENT_LIBRARY_STORAGE_KEY;
const JOURNAL_PREFIX = CURRENT_JOURNAL_PREFIX;

export interface LibraryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  readonly length?: number;
  key?(index: number): string | null;
  removeItem?(key: string): void;
}

export type ScheduleCompaction = (compact: () => void) => void;

interface JournalEntry {
  clock: number;
  change: LibraryChange;
}

function readCheckpoint(text: string | null): { clock: number; applied: Set<string> } {
  try {
    const checkpoint = text ? JSON.parse(text)?.checkpoint : null;
    return {
      clock: Number.isSafeInteger(checkpoint?.clock) ? checkpoint.clock : 0,
      applied: new Set(Array.isArray(checkpoint?.applied) ? checkpoint.applied : []),
    };
  } catch {
    return { clock: 0, applied: new Set() };
  }
}

function readJournal(storage: LibraryStorage, includeLegacy: boolean): Map<string, JournalEntry> {
  const entries = new Map<string, JournalEntry>();
  if (!storage.key) return entries;
  for (let i = 0; i < (storage.length ?? 0); i += 1) {
    const key = storage.key(i);
    if (!key) continue;
    const legacy = includeLegacy && key.startsWith(LEGACY_JOURNAL_PREFIX);
    if (!legacy && !key.startsWith(JOURNAL_PREFIX)) continue;
    const id = key.slice(legacy ? LEGACY_JOURNAL_PREFIX.length : JOURNAL_PREFIX.length);
    if (legacy && entries.has(id)) continue;
    try {
      const text = storage.getItem(key);
      const entry = text ? JSON.parse(text) as JournalEntry : null;
      if (entry && Number.isSafeInteger(entry.clock) && Array.isArray(entry.change?.documents)
        && Array.isArray(entry.change?.folders)) {
        entries.set(id, entry);
      }
    } catch { /* Ignore corrupt journal records so existing drafts stay readable. */ }
  }
  return entries;
}

function read(storage: LibraryStorage, now: number) {
  // Probe the primary key first so blocked reads throw instead of looking empty.
  storage.getItem(LIBRARY_STORAGE_KEY);
  const { fallbackLibraryText, pending: migrating } = migrateLegacyLibraryStorage(storage);
  // Verify the checkpoint stayed unchanged across enumeration.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const rawText = storage.getItem(LIBRARY_STORAGE_KEY);
    const text = rawText ?? fallbackLibraryText;
    const entries = readJournal(storage, migrating);
    if (rawText !== storage.getItem(LIBRARY_STORAGE_KEY)) continue;
    const checkpoint = readCheckpoint(text);
    const loaded = parseLibraryText(text, now);
    let state: LibraryState = loaded;
    let clock = checkpoint.clock;
    const pending = [...entries]
      .filter(([id]) => !checkpoint.applied.has(id))
      .sort(([idA, a], [idB, b]) => a.clock - b.clock || idA.localeCompare(idB));
    for (const [id, entry] of pending) {
      state = applyLibraryChange(state, entry.change, id).state;
      clock = Math.max(clock, entry.clock);
    }
    return { state: { ...state, problem: loaded.problem }, clock, entries, pending, migrating };
  }
  throw new Error('The library was modified while reading its checkpoint');
}

export const loadLibrary = (storage: LibraryStorage, now: number): LibraryLoadResult => read(storage, now).state;

function compact(storage: LibraryStorage, now: number) {
  const { state, clock, entries, pending, migrating } = read(storage, now);
  // Until migration is durable, the journal itself is the deduplication record.
  if (migrating) return;
  if (pending.length > 0) {
    const snapshot = JSON.parse(serializeLibrary(state));
    storage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify({ ...snapshot, checkpoint: { clock, applied: [...entries.keys()] } }));
  }
  for (const id of entries.keys()) storage.removeItem?.(`${JOURNAL_PREFIX}${id}`);
}

export function persistLibraryChange(
  storage: LibraryStorage,
  change: LibraryChange,
  changeId: string,
  now: number,
  scheduleCompaction?: ScheduleCompaction,
) {
  const latest = read(storage, now);
  const merged = applyLibraryChange(latest.state, change, changeId);
  if (storage.key && storage.removeItem) {
    storage.setItem(`${JOURNAL_PREFIX}${changeId}`, JSON.stringify({ clock: latest.clock + 1, change } satisfies JournalEntry));
    try {
      scheduleCompaction?.(() => {
        try { compact(storage, now); } catch { /* Journal still holds the draft. */ }
      });
    } catch { /* Write is already durable without compaction. */ }
  } else {
    storage.setItem(LIBRARY_STORAGE_KEY, serializeLibrary(merged.state));
  }
  return merged;
}

export function scheduleBrowserLibraryCompaction(compactLibrary: () => void): void {
  const locks = globalThis.navigator?.locks;
  if (locks) { void locks.request(LIBRARY_STORAGE_KEY, compactLibrary).catch(() => {}); return; }
  void scheduleIndexedDbCompaction(compactLibrary).catch(() => {});
}

let checkpointDatabase: Promise<IDBDatabase> | undefined;

async function scheduleIndexedDbCompaction(compactLibrary: () => void): Promise<void> {
  checkpointDatabase ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('rhemlet-document-library', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('checkpoint'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    checkpointDatabase = undefined;
    throw error;
  });
  const database = await checkpointDatabase;
  database.transaction('checkpoint', 'readwrite').objectStore('checkpoint').get(LIBRARY_STORAGE_KEY).onsuccess = compactLibrary;
}
