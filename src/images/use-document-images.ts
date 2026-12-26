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

/**
 * Copy image manifests from the legacy `reactive-md-images` IndexedDB database
 * into `rhemlet-images` without overwriting keys that already exist in the target.
 */
export async function migrateLegacyImagesDb(idb: IDBFactory | undefined = globalThis.indexedDB): Promise<number> {
  if (!idb) return 0;
  if (typeof idb.databases === 'function') {
    try {
      const databases = await idb.databases();
      if (!databases.some(db => db.name === LEGACY_IMAGES_DB_NAME)) return 0;
    } catch {
      // Fall through to the onupgradeneeded abort guard when databases() is blocked.
    }
  }

  const legacyDb = await new Promise<IDBDatabase | null>((resolve, reject) => {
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
  if (!legacyDb) return 0;

  const entries = await new Promise<Array<{ key: IDBValidKey; value: unknown }>>((resolve, reject) => {
    const collected: Array<{ key: IDBValidKey; value: unknown }> = [];
    const tx = legacyDb.transaction(IMAGES_STORE_NAME, 'readonly');
    const request = tx.objectStore(IMAGES_STORE_NAME).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (cursor) {
        collected.push({ key: cursor.key, value: cursor.value });
        cursor.continue();
      }
    };
    tx.oncomplete = () => { legacyDb.close(); resolve(collected); };
    tx.onabort = tx.onerror = () => { legacyDb.close(); reject(tx.error); };
  });
  if (entries.length === 0) return 0;

  const targetDb = await openImagesDb(idb);
  return new Promise<number>((resolve, reject) => {
    let copied = 0;
    const tx = targetDb.transaction(IMAGES_STORE_NAME, 'readwrite');
    const store = tx.objectStore(IMAGES_STORE_NAME);
    for (const entry of entries) {
      const check = store.get(entry.key);
      check.onsuccess = () => {
        if (check.result === undefined) {
          store.put(entry.value, entry.key);
          copied += 1;
        }
      };
    }
    tx.oncomplete = () => { targetDb.close(); resolve(copied); };
    tx.onabort = tx.onerror = () => { targetDb.close(); reject(tx.error); };
  });
}

let legacyImagesMigration: Promise<void> | undefined;

function ensureLegacyImagesMigrated(): Promise<void> {
  if (!legacyImagesMigration) {
    legacyImagesMigration = migrateLegacyImagesDb(globalThis.indexedDB).then(() => undefined, () => undefined);
  }
  return legacyImagesMigration;
}

// Binary-sized resources live beside drafts in IndexedDB, not localStorage.
async function storage(key: string, value?: readonly ImageAsset[]): Promise<ImageAsset[]> {
  await ensureLegacyImagesMigrated();
  const db = await openImagesDb(indexedDB);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IMAGES_STORE_NAME, value ? 'readwrite' : 'readonly');
    const store = tx.objectStore(IMAGES_STORE_NAME);
    const operation = value ? store.put(value, key) : store.get(key);
    tx.oncomplete = () => {
      db.close();
      try { resolve(value ? [...value] : validateImageManifest(operation.result ?? [])); }
      catch (error) { reject(error); }
    };
    tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
  });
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
    storage(key).then(raw => {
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
      .then(() => storage(key, assets))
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
