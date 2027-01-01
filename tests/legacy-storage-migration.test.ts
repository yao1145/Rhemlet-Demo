import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DocumentLibrary,
  LIBRARY_MODE_STORAGE_KEY,
  LIBRARY_STORAGE_KEY,
  type LibraryStorage,
} from '../src/documents/document-library';
import { loadLibrary, persistLibraryChange } from '../src/documents/document-library-storage';
import {
  LEGACY_JOURNAL_PREFIX,
  LEGACY_LIBRARY_STORAGE_KEY,
  LEGACY_MIGRATION_SENTINEL_KEY,
  migrateLegacyStorage,
} from '../src/documents/legacy-storage-migration';
import {
  SELECTION_KEY,
  THEME_STORAGE_KEY,
  clearSavedDraft,
  initialExampleId,
  initialLanguage,
  initialThemeMode,
  savedDraft,
  savedItem,
} from '../src/documents/workspace-storage';
import {
  CURRENT_IMAGES_DB_NAME,
  IMAGES_STORE_NAME,
  LEGACY_IMAGES_DB_NAME,
  migrateLegacyImagesDb,
  readDocumentImages,
} from '../src/images/use-document-images';
import { createSavedComponentStateStorage } from '../src/compilation/component-state-storage';
import { LANGUAGE_STORAGE_KEY } from '../src/ui/i18n';

class MinimalMemoryStorage implements LibraryStorage {
  readonly values = new Map<string, string>();
  failReads = false;
  failWrites = false;

  getItem(key: string): string | null {
    if (this.failReads) throw new Error('read blocked');
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('quota exceeded');
    this.values.set(key, value);
  }
}

class FullMemoryStorage extends MinimalMemoryStorage {
  get length() { return this.values.size; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  clear() { this.values.clear(); }
}

interface FakeDbStore {
  data: Map<IDBValidKey, unknown>;
}

interface FakeDbRecord {
  version: number;
  stores: Map<string, FakeDbStore>;
}

function createFakeIndexedDb(options: {
  initial?: Record<string, Record<string, Record<string, unknown>>>;
  supportsDatabases?: boolean;
  databasesThrows?: boolean;
  failWrites?: boolean;
} = {}) {
  const registry = new Map<string, FakeDbRecord>();
  const abortedOpens: string[] = [];
  const openedNames: string[] = [];

  for (const [dbName, stores] of Object.entries(options.initial ?? {})) {
    const storeMap = new Map<string, FakeDbStore>();
    for (const [storeName, records] of Object.entries(stores)) {
      storeMap.set(storeName, { data: new Map(Object.entries(records)) });
    }
    registry.set(dbName, { version: 1, stores: storeMap });
  }

  const factory = {
    databases: options.supportsDatabases === false
      ? undefined
      : async () => {
        if (options.databasesThrows) throw new Error('databases blocked');
        return [...registry.entries()].map(([name, db]) => ({ name, version: db.version }));
      },
    open(name: string, version?: number) {
      openedNames.push(name);
      const request: Record<string, unknown> = {
        result: undefined,
        error: null,
        transaction: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };

      queueMicrotask(() => {
        const existed = registry.has(name);
        const existing = registry.get(name);
        const oldVersion = existing?.version ?? 0;
        const targetVersion = version ?? (existing?.version || 1);
        const record: FakeDbRecord = existing ?? { version: targetVersion, stores: new Map() };
        let aborted = false;

        const makeDb = () => ({
          name,
          version: targetVersion,
          objectStoreNames: {
            contains: (storeName: string) => record.stores.has(storeName),
          },
          createObjectStore: (storeName: string) => {
            if (!record.stores.has(storeName)) record.stores.set(storeName, { data: new Map() });
            return {};
          },
          close: () => {},
          transaction: (storeName: string, mode: IDBTransactionMode) => {
            const storeRecord = record.stores.get(storeName);
            if (!storeRecord) throw new Error(`Missing store ${storeName}`);
            let pending = 0;
            let finished = false;
            const tx: Record<string, unknown> = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              abort: () => {
                aborted = true;
                abortedOpens.push(name);
              },
            };
            const finishIfIdle = () => {
              if (finished || pending > 0) return;
              finished = true;
              queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
            };
            const track = (work: () => { result?: unknown; fire: () => void }) => {
              pending += 1;
              const req: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null };
              queueMicrotask(() => {
                const outcome = work();
                req.result = outcome.result;
                outcome.fire();
                (req.onsuccess as (() => void) | null)?.();
                pending -= 1;
                finishIfIdle();
              });
              return req;
            };
            const objectStore = {
              get: (key: IDBValidKey) => track(() => ({
                result: storeRecord.data.get(key),
                fire: () => {},
              })),
              put: (value: unknown, key: IDBValidKey) => {
                if (mode !== 'readwrite') throw new Error('Readonly transaction');
                return track(() => ({
                  result: key,
                  fire: () => {
                    if (options.failWrites) {
                      finished = true;
                      tx.error = new Error('quota exceeded');
                      (tx.onabort as (() => void) | null)?.();
                    } else {
                      storeRecord.data.set(key, value);
                    }
                  },
                }));
              },
              getAllKeys: () => track(() => ({
                result: [...storeRecord.data.keys()],
                fire: () => {},
              })),
              getKey: (key: IDBValidKey) => track(() => ({
                result: storeRecord.data.has(key) ? key : undefined,
                fire: () => {},
              })),
            };
            tx.objectStore = () => objectStore;
            return tx;
          },
        });

        const db = makeDb();
        request.result = db;

        if (!existed || (version !== undefined && version > oldVersion)) {
          const upgradeTx = {
            abort: () => {
              aborted = true;
              abortedOpens.push(name);
            },
          };
          request.transaction = upgradeTx;
          (request.onupgradeneeded as ((event: { oldVersion: number; newVersion: number }) => void) | null)?.({
            oldVersion,
            newVersion: targetVersion,
          });
          request.transaction = null;
          if (aborted) {
            request.error = new Error('AbortError');
            (request.onerror as (() => void) | null)?.();
            return;
          }
          record.version = targetVersion;
          registry.set(name, record);
        }

        (request.onsuccess as (() => void) | null)?.();
      });

      return request;
    },
  } as unknown as IDBFactory;

  return {
    factory,
    registry,
    openedNames,
    abortedOpens,
    hasDb: (name: string) => registry.has(name),
    getRecord: (dbName: string, storeName: string, key: string) =>
      registry.get(dbName)?.stores.get(storeName)?.data.get(key),
  };
}

describe('legacy storage migration', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('document library migration', () => {
    it('migrates reactive-md:documents:v1 via loadLibrary on a minimal storage without key()', () => {
      const storage = new MinimalMemoryStorage();
      const legacy = {
        version: 2,
        selectedId: 'doc-1',
        documents: [
          { id: 'doc-1', name: 'Notes', source: '# Legacy notes', folderId: null, trashedAt: null, createdAt: 10, updatedAt: 20 },
        ],
        folders: [],
      };
      storage.values.set(LEGACY_LIBRARY_STORAGE_KEY, JSON.stringify(legacy));

      const loaded = loadLibrary(storage, 100);
      expect(loaded.problem).toBeNull();
      expect(loaded.selectedId).toBe('doc-1');
      expect(loaded.documents).toEqual(legacy.documents);

      expect(storage.values.get(LIBRARY_STORAGE_KEY)).toBe(JSON.stringify(legacy));
      expect(storage.values.get(LEGACY_LIBRARY_STORAGE_KEY)).toBe(JSON.stringify(legacy));
      expect(storage.values.has(LEGACY_MIGRATION_SENTINEL_KEY)).toBe(false);
    });

    it('migrates legacy library plus pending write journal entries and returns merged edits', () => {
      const storage = new FullMemoryStorage();
      const legacy = {
        version: 2,
        selectedId: 'doc-1',
        documents: [
          { id: 'doc-1', name: 'Report', source: 'v1', folderId: null, trashedAt: null, createdAt: 10, updatedAt: 20 },
        ],
        folders: [],
      };
      const journal = {
        clock: 1,
        change: {
          documents: [{
            before: legacy.documents[0],
            after: { ...legacy.documents[0], source: 'v2 pending journal', updatedAt: 30 },
          }],
          folders: [],
          selectedId: 'doc-1',
        },
      };
      storage.values.set(LEGACY_LIBRARY_STORAGE_KEY, JSON.stringify(legacy));
      storage.values.set(`${LEGACY_JOURNAL_PREFIX}write-1`, JSON.stringify(journal));

      const loaded = loadLibrary(storage, 100);
      expect(loaded.documents).toEqual([
        expect.objectContaining({ id: 'doc-1', name: 'Report', source: 'v2 pending journal' }),
      ]);
      expect(storage.values.has(LIBRARY_STORAGE_KEY)).toBe(true);
      expect(storage.values.has(`${LIBRARY_STORAGE_KEY}:write:write-1`)).toBe(true);
      expect(storage.values.has(`${LEGACY_JOURNAL_PREFIX}write-1`)).toBe(true);
    });

    it('does not overwrite an existing rhemlet:documents:v1 library with legacy data', () => {
      const storage = new FullMemoryStorage();
      const oldLib = {
        version: 2,
        selectedId: 'old-doc',
        documents: [{ id: 'old-doc', name: 'Old', source: 'old', folderId: null, trashedAt: null, createdAt: 1, updatedAt: 1 }],
        folders: [],
      };
      const newLib = {
        version: 2,
        selectedId: 'new-doc',
        documents: [{ id: 'new-doc', name: 'New', source: 'new', folderId: null, trashedAt: null, createdAt: 2, updatedAt: 2 }],
        folders: [],
      };
      storage.values.set(LEGACY_LIBRARY_STORAGE_KEY, JSON.stringify(oldLib));
      storage.values.set(LIBRARY_STORAGE_KEY, JSON.stringify(newLib));

      const loaded = loadLibrary(storage, 100);
      expect(loaded.selectedId).toBe('new-doc');
      expect(loaded.documents).toEqual(newLib.documents);
      expect(storage.values.get(LIBRARY_STORAGE_KEY)).toBe(JSON.stringify(newLib));
    });

    it('does not re-copy a legacy journal entry already recorded in checkpoint.applied', () => {
      const storage = new FullMemoryStorage();
      const checkpointed = {
        version: 2,
        selectedId: 'doc-1',
        documents: [{ id: 'doc-1', name: 'Compacted', source: 'final', folderId: null, trashedAt: null, createdAt: 1, updatedAt: 5 }],
        folders: [],
        checkpoint: { clock: 2, applied: ['already-done'] },
      };
      const staleJournal = {
        clock: 1,
        change: {
          documents: [{
            after: { id: 'doc-1', name: 'Stale', source: 'stale', folderId: null, trashedAt: null, createdAt: 1, updatedAt: 2 },
          }],
          folders: [],
          selectedId: 'doc-1',
        },
      };
      storage.values.set(LIBRARY_STORAGE_KEY, JSON.stringify(checkpointed));
      storage.values.set(`${LEGACY_JOURNAL_PREFIX}already-done`, JSON.stringify(staleJournal));

      const loaded = loadLibrary(storage, 100);
      expect(loaded.documents).toEqual(checkpointed.documents);
      expect(storage.values.has(`${LIBRARY_STORAGE_KEY}:write:already-done`)).toBe(false);
    });

    it('reads legacy documents even when storage writes fail (read-only / quota)', () => {
      const storage = new MinimalMemoryStorage();
      const legacy = {
        version: 2,
        selectedId: 'doc-ro',
        documents: [{ id: 'doc-ro', name: 'ReadOnly', source: 'kept', folderId: null, trashedAt: null, createdAt: 1, updatedAt: 1 }],
        folders: [],
      };
      storage.values.set(LEGACY_LIBRARY_STORAGE_KEY, JSON.stringify(legacy));
      storage.failWrites = true;

      const loaded = loadLibrary(storage, 100);
      expect(loaded.documents).toEqual(legacy.documents);
      expect(loaded.selectedId).toBe('doc-ro');
      expect(storage.values.has(LIBRARY_STORAGE_KEY)).toBe(false);
    });

    it('reads a journal-only document when quota blocks all migration writes', () => {
      const storage = new FullMemoryStorage();
      const doc = { id: 'doc', name: 'Draft', source: 'from journal', folderId: null, trashedAt: null, createdAt: 1, updatedAt: 1 };
      storage.values.set(LEGACY_JOURNAL_PREFIX + 'create', JSON.stringify({
        clock: 1, change: { documents: [{ after: doc }], folders: [], selectedId: doc.id },
      }));
      storage.failWrites = true;
      expect(loadLibrary(storage, 2).documents).toEqual([doc]);
      storage.failWrites = false;
      expect(loadLibrary(storage, 3).documents).toEqual([doc]);
    });

    it('does not replay a deleted document after two compactions and a failed draft copy', () => {
      const storage = new FullMemoryStorage();
      const doc = { id: 'doc', name: 'Draft', source: 'first', folderId: null, trashedAt: null, createdAt: 1, updatedAt: 1 };
      storage.values.set(LEGACY_JOURNAL_PREFIX + 'create', JSON.stringify({
        clock: 1, change: { documents: [{ after: doc }], folders: [], selectedId: doc.id },
      }));
      storage.values.set('reactive-md:local:source:en:welcome', 'large draft');
      const put = storage.setItem.bind(storage);
      storage.setItem = (key, value) => {
        if (key.endsWith(':welcome')) throw new Error('quota');
        put(key, value);
      };
      migrateLegacyStorage(storage);
      expect(storage.getItem(LEGACY_MIGRATION_SENTINEL_KEY)).toBeNull();
      const edited = { ...doc, source: 'edited' };
      persistLibraryChange(storage, { documents: [{ before: doc, after: edited }], folders: [] }, 'edit', 2, run => run());
      persistLibraryChange(storage, { documents: [{ before: edited }], folders: [] }, 'delete', 3, run => run());
      storage.setItem = put;
      migrateLegacyStorage(storage);
      expect(loadLibrary(storage, 4).documents).toEqual([]);
    });

    it('still surfaces blocked reads as unavailable in DocumentLibrary', () => {
      const storage = new MinimalMemoryStorage();
      storage.failReads = true;
      const library = new DocumentLibrary({ storage: () => storage, now: () => 0, createId: () => 'x' });
      expect(library.getSnapshot().problem).toBe('unavailable');
      expect(library.getSnapshot().saveStatus).toBe('failed');
    });

    it('migrates legacy documents before persistLibraryChange writes a new change', () => {
      const storage = new MinimalMemoryStorage();
      const legacy = {
        version: 2,
        selectedId: 'doc-1',
        documents: [{ id: 'doc-1', name: 'Existing', source: 'keep me', folderId: null, trashedAt: null, createdAt: 1, updatedAt: 1 }],
        folders: [],
      };
      storage.values.set(LEGACY_LIBRARY_STORAGE_KEY, JSON.stringify(legacy));

      const added = { id: 'doc-2', name: 'Added', source: 'new', folderId: null, trashedAt: null, createdAt: 2, updatedAt: 2 };
      const merged = persistLibraryChange(storage, {
        documents: [{ after: added }],
        folders: [],
        selectedId: 'doc-2',
      }, 'change-1', 2);

      expect(merged.state.documents.map(doc => doc.id)).toEqual(['doc-1', 'doc-2']);
      const reloaded = loadLibrary(storage, 3);
      expect(reloaded.documents.map(doc => doc.id)).toEqual(['doc-1', 'doc-2']);
    });
  });

  describe('drafts, preferences, and component state migration', () => {
    it('migrates drafts, preferences, component state, and arbitrary reactive-md:* keys without overwriting newer values', () => {
      const storage = new FullMemoryStorage();
      storage.values.set('reactive-md:local:source:en:welcome', '# EN draft');
      storage.values.set('reactive-md:local:source:zh:proposal', '# 中文草稿');
      storage.values.set('reactive-md:local:source:inputs', '# Legacy draft');
      storage.values.set('reactive-md:theme', 'dark');
      storage.values.set('reactive-md:language', 'zh');
      storage.values.set('reactive-md:selection', 'proposal');
      storage.values.set('reactive-md:documents:mode', 'documents');
      storage.values.set('reactive-md:component-state:doc-1', '{"format":"rhemlet-component-state/v1"}');
      storage.values.set('reactive-md:intro-seen', '1');
      storage.values.set('unrelated:key', 'untouched');

      // Existing rhemlet:* keys must NOT be overwritten.
      storage.values.set(THEME_STORAGE_KEY, 'light');
      storage.values.set('rhemlet:local:source:en:welcome', '# Newer EN draft');

      expect(migrateLegacyStorage(storage)).toBe(true);

      expect(storage.values.get(THEME_STORAGE_KEY)).toBe('light');
      expect(storage.values.get('rhemlet:local:source:en:welcome')).toBe('# Newer EN draft');
      expect(storage.values.get('rhemlet:local:source:zh:proposal')).toBe('# 中文草稿');
      expect(storage.values.get('rhemlet:local:source:inputs')).toBe('# Legacy draft');
      expect(storage.values.get(LANGUAGE_STORAGE_KEY)).toBe('zh');
      expect(storage.values.get(SELECTION_KEY)).toBe('proposal');
      expect(storage.values.get(LIBRARY_MODE_STORAGE_KEY)).toBe('documents');
      expect(storage.values.get('rhemlet:component-state:doc-1')).toBe('{"format":"rhemlet-component-state/v1"}');
      expect(storage.values.get('rhemlet:intro-seen')).toBe('1');
      expect(storage.values.get('unrelated:key')).toBe('untouched');
      expect(storage.values.get(LEGACY_MIGRATION_SENTINEL_KEY)).toBe('1');

      // Legacy keys remain intact for rollback safety.
      expect(storage.values.get('reactive-md:local:source:zh:proposal')).toBe('# 中文草稿');

      // Sentinel prevents subsequent re-migration after clearing a migrated key.
      storage.values.delete('rhemlet:local:source:zh:proposal');
      expect(migrateLegacyStorage(storage)).toBe(false);
      expect(storage.values.has('rhemlet:local:source:zh:proposal')).toBe(false);
    });

    it('does not write the sentinel when a copy fails so migration can retry', () => {
      const storage = new FullMemoryStorage();
      storage.values.set('reactive-md:theme', 'dark');
      storage.failWrites = true;

      expect(migrateLegacyStorage(storage)).toBe(false);
      expect(storage.values.has(LEGACY_MIGRATION_SENTINEL_KEY)).toBe(false);

      storage.failWrites = false;
      expect(migrateLegacyStorage(storage)).toBe(true);
      expect(storage.values.get(THEME_STORAGE_KEY)).toBe('dark');
      expect(storage.values.get(LEGACY_MIGRATION_SENTINEL_KEY)).toBe('1');
    });

    it('reads known keys without retrying the entire copy on every preference read at quota', () => {
      const storage = new FullMemoryStorage();
      storage.setItem('reactive-md:theme', 'dark');
      storage.setItem('reactive-md:language', 'zh');
      storage.failWrites = true;
      migrateLegacyStorage(storage); // The single attempt at application startup.
      const copy = vi.spyOn(storage, 'setItem');
      const enumerate = vi.spyOn(storage, 'key');
      vi.stubGlobal('window', { localStorage: storage });
      expect(initialThemeMode()).toBe('dark');
      expect(initialLanguage()).toBe('zh');
      expect(enumerate).not.toHaveBeenCalled();
      expect(copy).not.toHaveBeenCalled();
      expect(storage.getItem(LEGACY_MIGRATION_SENTINEL_KEY)).toBeNull();
    });

    it('leaves migration pending if enumeration is blocked but individual keys remain readable', () => {
      const storage = new FullMemoryStorage();
      storage.setItem('reactive-md:theme', 'dark');
      Object.defineProperty(storage, 'length', { get() { throw new Error('enumeration denied'); } });
      expect(() => migrateLegacyStorage(storage)).not.toThrow();
      expect(storage.getItem(LEGACY_MIGRATION_SENTINEL_KEY)).toBeNull();
      vi.stubGlobal('window', { localStorage: storage });
      expect(initialThemeMode()).toBe('dark');
    });

    it('reads a draft at quota and respects a clear before migration can retry', () => {
      const storage = new FullMemoryStorage();
      storage.values.set('reactive-md:local:source:en:welcome', '# Saved');
      storage.failWrites = true;
      vi.stubGlobal('window', { localStorage: storage });
      expect(savedDraft('welcome', 'en')).toBe('# Saved');
      clearSavedDraft('welcome', 'en');
      storage.failWrites = false;
      expect(savedDraft('welcome', 'en')).toBeNull();
    });

    it('restores game progress even when the upgrade cannot copy it, and keeps a reset cleared', () => {
      const storage = new FullMemoryStorage();
      const key = 'component-state:example:games:en';
      const saved = JSON.stringify({ format: 'reactive-md-component-state-document/v1', records: {} });
      storage.setItem('reactive-md:' + key, saved);
      storage.failWrites = true;
      migrateLegacyStorage(storage);
      vi.stubGlobal('localStorage', storage);
      const game = createSavedComponentStateStorage('example:games:en')!;
      expect(game.read()).toBe(saved);
      expect(storage.getItem('rhemlet:' + key)).toBeNull();
      storage.failWrites = false;
      storage.setItem('rhemlet:' + key, 'newer progress');
      expect(game.read()).toBe('newer progress');
      game.remove();
      migrateLegacyStorage(storage);
      expect(game.read()).toBeNull();
    });

    it('reads legacy values through workspace-storage helpers and respects cleared drafts', () => {
      const storage = new FullMemoryStorage();
      storage.values.set('reactive-md:theme', 'dark');
      storage.values.set('reactive-md:language', 'zh');
      storage.values.set('reactive-md:selection', 'inputs');
      storage.values.set('reactive-md:local:source:zh:inputs', '# Saved ZH');
      storage.values.set('reactive-md:local:source:en:welcome', '# Saved EN');
      storage.values.set('reactive-md:local:source:welcome', '# Legacy EN');

      vi.stubGlobal('window', { localStorage: storage, location: { search: '' } });

      expect(initialThemeMode()).toBe('dark');
      expect(initialLanguage()).toBe('zh');
      expect(initialExampleId()).toBe('controls-and-layout');
      expect(savedDraft('inputs', 'zh')).toBe('# Saved ZH');
      expect(savedDraft('welcome', 'en')).toBe('# Saved EN');
      expect(savedItem(LIBRARY_MODE_STORAGE_KEY)).toBeNull();

      clearSavedDraft('welcome', 'en');
      expect(savedDraft('welcome', 'en')).toBeNull();
    });
  });

  describe('IndexedDB image migration', () => {
    it('copies image manifests from reactive-md-images to rhemlet-images without overwriting existing entries', async () => {
      const legacyHero = [{ url: 'assets/legacy.png', mime: 'image/png', size: 12, dataUrl: 'data:image/png;base64,AA==' }];
      const newerHero = [{ url: 'assets/newer.png', mime: 'image/png', size: 12, dataUrl: 'data:image/png;base64,BB==' }];
      const cleared: unknown[] = [];
      const legacyOnly = [{ url: 'assets/only.png', mime: 'image/png', size: 12, dataUrl: 'data:image/png;base64,CC==' }];

      const fake = createFakeIndexedDb({
        initial: {
          [LEGACY_IMAGES_DB_NAME]: {
            [IMAGES_STORE_NAME]: {
              'en:welcome': legacyHero,
              'zh:proposal': legacyHero,
              'document:doc-1': legacyOnly,
            },
          },
          [CURRENT_IMAGES_DB_NAME]: {
            [IMAGES_STORE_NAME]: {
              'en:welcome': newerHero,
              'zh:proposal': cleared,
            },
          },
        },
      });

      const copied = await migrateLegacyImagesDb(fake.factory);
      expect(copied).toBe(1);
      expect(fake.getRecord(CURRENT_IMAGES_DB_NAME, IMAGES_STORE_NAME, 'en:welcome')).toEqual(newerHero);
      expect(fake.getRecord(CURRENT_IMAGES_DB_NAME, IMAGES_STORE_NAME, 'zh:proposal')).toEqual(cleared);
      expect(fake.getRecord(CURRENT_IMAGES_DB_NAME, IMAGES_STORE_NAME, 'document:doc-1')).toEqual(legacyOnly);
      // Simulate a page reload with a completed migration.
      fake.registry.get(LEGACY_IMAGES_DB_NAME)?.stores.get(IMAGES_STORE_NAME)?.data.set('late', legacyHero);
      expect(await migrateLegacyImagesDb(fake.factory)).toBe(0);
      expect(fake.getRecord(CURRENT_IMAGES_DB_NAME, IMAGES_STORE_NAME, 'late')).toBeUndefined();
      // Legacy DB stays intact.
      expect(fake.getRecord(LEGACY_IMAGES_DB_NAME, IMAGES_STORE_NAME, 'document:doc-1')).toEqual(legacyOnly);
    });

    it('reads a legacy image after a quota abort and retries when space is available', async () => {
      const assets = [{
        url: 'assets/hero.png', name: 'hero.png', size: 8, mime: 'image/png',
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      }];
      const options = {
        failWrites: true,
        initial: {
          [LEGACY_IMAGES_DB_NAME]: { [IMAGES_STORE_NAME]: { first: assets, second: assets, cleared: assets } },
          [CURRENT_IMAGES_DB_NAME]: { [IMAGES_STORE_NAME]: { cleared: [] } },
        },
      };
      const fake = createFakeIndexedDb(options);
      vi.stubGlobal('indexedDB', fake.factory);
      expect(await readDocumentImages('second')).toEqual(assets);
      expect(await readDocumentImages('cleared')).toEqual([]);
      expect(fake.getRecord(CURRENT_IMAGES_DB_NAME, IMAGES_STORE_NAME, 'second')).toBeUndefined();
      options.failWrites = false;
      expect(await readDocumentImages('second')).toEqual(assets);
      expect(fake.getRecord(CURRENT_IMAGES_DB_NAME, IMAGES_STORE_NAME, 'second')).toEqual(assets);
    });

    it('skips opening reactive-md-images when indexedDB.databases() reports it absent', async () => {
      const fake = createFakeIndexedDb({ supportsDatabases: true });
      const copied = await migrateLegacyImagesDb(fake.factory);
      expect(copied).toBe(0);
      expect(fake.openedNames).toEqual([]);
      expect(fake.hasDb(LEGACY_IMAGES_DB_NAME)).toBe(false);
    });

    it('aborts creation and leaves no phantom DB when databases() is unavailable and legacy DB is absent', async () => {
      const fake = createFakeIndexedDb({ supportsDatabases: false });
      const copied = await migrateLegacyImagesDb(fake.factory);
      expect(copied).toBe(0);
      expect(fake.abortedOpens).toEqual([LEGACY_IMAGES_DB_NAME]);
      expect(fake.hasDb(LEGACY_IMAGES_DB_NAME)).toBe(false);
    });

    it('aborts cleanly if legacy DB exists without a documents store', async () => {
      const fake = createFakeIndexedDb({
        supportsDatabases: true,
        initial: {
          [LEGACY_IMAGES_DB_NAME]: { 'other-store': { a: [1] } },
        },
      });
      const copied = await migrateLegacyImagesDb(fake.factory);
      expect(copied).toBe(0);
      expect(fake.hasDb(CURRENT_IMAGES_DB_NAME)).toBe(false);
    });

    it('returns 0 gracefully when indexedDB is unavailable', async () => {
      expect(await migrateLegacyImagesDb(undefined)).toBe(0);
    });
  });
});
