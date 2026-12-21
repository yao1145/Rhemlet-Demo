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
    key,
    assets: EMPTY_ASSETS,
    ready: false,
  });
  const [storageError, setStorageError] = useState(false);
  const currentKey = useRef(key);
  currentKey.current = key;
  const cache = useRef(new Map<string, ImageAsset[]>());
  const writes = useRef(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    setStorageError(false);
    if (cache.current.has(key)) {
      const cached = cache.current.get(key)!;
      setState(previous => (
        previous.key === key && previous.ready && previous.assets === cached
          ? previous
          : { key, assets: cached, ready: true }
      ));
      return;
    }
    storage(key).then(rawAssets => {
      if (cancelled) return;
      const assets = rawAssets.length === 0 ? EMPTY_ASSETS : rawAssets;
      cache.current.set(key, assets);
      setState(previous => (
        previous.key === key && previous.ready && previous.assets === assets
          ? previous
          : { key, assets, ready: true }
      ));
    }).catch(() => {
      if (cancelled) return;
      setState(previous => (
        previous.key === key && previous.ready && previous.assets === EMPTY_ASSETS
          ? previous
          : { key, assets: EMPTY_ASSETS, ready: true }
      ));
      setStorageError(true);
    });
    return () => { cancelled = true; };
  }, [key]);

  // Newly created or imported documents start with no stored images. Seeding
  // the cache inside the same commit avoids an empty IndexedDB lookup and a
  // late root re-render while progressive preview rendering is finishing.
  const seedEmpty = useCallback((targetKey: string) => {
    if (!cache.current.has(targetKey)) {
      cache.current.set(targetKey, EMPTY_ASSETS);
    }
    const assets = cache.current.get(targetKey)!;
    setState(previous => (
      previous.key === targetKey && previous.ready && previous.assets === assets
        ? previous
        : { key: targetKey, assets, ready: true }
    ));
  }, []);

  const replace = useCallback((rawAssets: ImageAsset[]) => {
    if (currentKey.current !== key) return;
    const assets = rawAssets.length === 0 ? EMPTY_ASSETS : rawAssets;
    cache.current.set(key, assets);
    setState({ key, assets, ready: true });
    writes.current = writes.current.then(() => storage(key, assets)).then(() => {
      if (currentKey.current === key) setStorageError(false);
    }).catch(() => {
      if (currentKey.current === key) setStorageError(true);
    });
  }, [key]);

  return {
    assets: state.key === key ? state.assets : EMPTY_ASSETS,
    ready: state.key === key && state.ready,
    replace,
    seedEmpty,
    storageError,
  };
}
