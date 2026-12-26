import { useCallback, useEffect, useRef, useState } from 'react';
import { validateImageManifest, type ImageAsset } from './image-assets';

export const LEGACY_IMAGES_DB_NAME = 'reactive-md-images';
export const CURRENT_IMAGES_DB_NAME = 'rhemlet-images';
export const IMAGES_STORE_NAME = 'documents';

function openImagesDb(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = idb.open(CURRENT_IMAGES_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(IMAGES_STORE_NAME)) {
        request.result.createObjectStore(IMAGES_STORE_NAME);
      }
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Image storage is blocked.'));
    request.onsuccess = () => resolve(request.result);
  });
}

// Document keys are strings. A numeric key cannot shadow a document.
const MIGRATION_COMPLETE = 0;

async function openLegacyImagesDb(idb: IDBFactory): Promise<IDBDatabase | null> {
  if (typeof idb.databases === 'function') {
    try {
      const databases = await idb.databases();
      if (!databases.some(db => db.name === LEGACY_IMAGES_DB_NAME)) return null;
    } catch {
      // The upgrade guard below also handles browsers without database enumeration.
    }
  }
  return new Promise((resolve, reject) => {
    let missing = false;
    const request = idb.open(LEGACY_IMAGES_DB_NAME);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion === 0 || !request.result.objectStoreNames.contains(IMAGES_STORE_NAME)) {
        missing = true;
        try { request.transaction?.abort(); } catch { /* Abort prevents creating an empty phantom DB. */ }
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      if (missing || !db.objectStoreNames.contains(IMAGES_STORE_NAME)) {
        db.close();
        resolve(null);
        return;
      }
      resolve(db);
    };
    request.onerror = () => {
      if (missing) { resolve(null); return; }
      reject(request.error);
    };
    request.onblocked = () => reject(new Error('Legacy image storage is blocked.'));
  });
}

function transaction<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IMAGES_STORE_NAME, mode);
    const request = run(tx.objectStore(IMAGES_STORE_NAME));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error ?? new Error('Image transaction aborted.'));
  });
}

function readManifest(db: IDBDatabase, key: IDBValidKey): Promise<unknown> {
  return transaction(db, 'readonly', store => store.get(key));
}

/** Keep at most one legacy document's image data in memory. */
export async function migrateLegacyImagesDb(idb: IDBFactory | undefined = globalThis.indexedDB): Promise<number> {
  if (!idb) return 0;
  const legacy = await openLegacyImagesDb(idb);
  if (!legacy) return 0;
  let target: IDBDatabase | undefined;
  try {
    target = await openImagesDb(idb);
    if (await readManifest(target, MIGRATION_COMPLETE)) return 0;
    const keys = await transaction(legacy, 'readonly', store => store.getAllKeys());
    let copied = 0;
    for (const key of keys) {
      if (typeof key !== 'string') continue;
      if (await transaction(target, 'readonly', store => store.getKey(key)) !== undefined) continue;
      const value = await readManifest(legacy, key);
      if (value === undefined) continue;
      // Recheck inside the write transaction in case another tab saved meanwhile.
      const existing = await transaction(target, 'readwrite', store => {
        const check = store.getKey(key);
        check.onsuccess = () => {
          if (check.result === undefined) store.put(value, key);
        };
        return check;
      });
      if (existing === undefined) copied++;
    }
    await transaction(target, 'readwrite', store => store.put(true, MIGRATION_COMPLETE));
    return copied;
  } finally {
    legacy.close();
    target?.close();
  }
}

let legacyImagesMigration: Promise<number> | undefined;

async function ensureMigration(): Promise<boolean> {
  legacyImagesMigration ??= migrateLegacyImagesDb();
  const migration = legacyImagesMigration;
  try {
    await migration;
    return true;
  } catch {
    if (legacyImagesMigration === migration) legacyImagesMigration = undefined;
    return false;
  }
}

export async function readDocumentImages(key: string): Promise<ImageAsset[]> {
  const migrated = await ensureMigration();
  const db = await openImagesDb(indexedDB);
  try {
    const current = await readManifest(db, key);
    if (current !== undefined || migrated) return validateImageManifest(current ?? []);
  } finally {
    db.close();
  }

  // A different document may have exhausted quota. Read this bucket directly
  // from the old DB until the migration can complete.
  const legacy = await openLegacyImagesDb(indexedDB);
  if (!legacy) return [];
  try {
    return validateImageManifest(await readManifest(legacy, key) ?? []);
  } finally {
    legacy.close();
  }
}

async function writeDocumentImages(key: string, assets: readonly ImageAsset[]) {
  await ensureMigration();
  const db = await openImagesDb(indexedDB);
  try {
    await transaction(db, 'readwrite', store => store.put(assets, key));
  } finally {
    db.close();
  }
}

const EMPTY_ASSETS: ImageAsset[] = [];

export function useDocumentImages(key: string) {
  const [state, setState] = useState<{ key: string; assets: ImageAsset[]; ready: boolean }>({
    key, assets: EMPTY_ASSETS, ready: false,
  });
  const [storageError, setStorageError] = useState(false);
  const currentKey = useRef(key);
  currentKey.current = key;
  const cache = useRef(new Map<string, ImageAsset[]>());
  const writes = useRef(Promise.resolve());

  const commit = useCallback((targetKey: string, assets: ImageAsset[]) => {
    setState(prev => prev.key === targetKey && prev.ready && prev.assets === assets
      ? prev
      : { key: targetKey, assets, ready: true });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStorageError(false);
    const cached = cache.current.get(key);
    if (cached) { commit(key, cached); return; }
    readDocumentImages(key).then(raw => {
      if (cancelled) return;
      const assets = raw.length === 0 ? EMPTY_ASSETS : raw;
      cache.current.set(key, assets);
      commit(key, assets);
    }).catch(() => {
      if (cancelled) return;
      commit(key, EMPTY_ASSETS);
      setStorageError(true);
    });
    return () => { cancelled = true; };
  }, [key, commit]);

  // Seed newly created/imported docs synchronously to avoid an extra empty lookup.
  const seedEmpty = useCallback((targetKey: string) => {
    const assets = cache.current.get(targetKey) ?? EMPTY_ASSETS;
    if (!cache.current.has(targetKey)) cache.current.set(targetKey, assets);
    commit(targetKey, assets);
  }, [commit]);

  const replace = useCallback((raw: ImageAsset[]) => {
    if (currentKey.current !== key) return;
    const assets = raw.length === 0 ? EMPTY_ASSETS : raw;
    cache.current.set(key, assets);
    setState({ key, assets, ready: true });
    writes.current = writes.current
      .then(() => writeDocumentImages(key, assets))
      .then(() => { if (currentKey.current === key) setStorageError(false); })
      .catch(() => { if (currentKey.current === key) setStorageError(true); });
  }, [key]);

  return {
    assets: state.key === key ? state.assets : EMPTY_ASSETS,
    ready: state.key === key && state.ready,
    replace,
    seedEmpty,
    storageError,
  };
}
