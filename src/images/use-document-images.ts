import { useCallback, useEffect, useRef, useState } from 'react';
import { validateImageManifest, type ImageAsset } from './image-assets';

// Binary-sized resources live beside drafts in IndexedDB, not localStorage.
function storage(key: string, value?: readonly ImageAsset[]): Promise<ImageAsset[]> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('reactive-md-images', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('documents');
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Image storage is blocked.'));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('documents', value ? 'readwrite' : 'readonly');
      const store = tx.objectStore('documents');
      const operation = value ? store.put(value, key) : store.get(key);
      tx.oncomplete = () => {
        db.close();
        try { resolve(value ? [...value] : validateImageManifest(operation.result ?? [])); }
        catch (error) { reject(error); }
      };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
    };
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
