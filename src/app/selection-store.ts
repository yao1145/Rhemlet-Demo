import { useCallback, useSyncExternalStore } from 'react';

export interface SelectionStore {
  get(): number;
  set(offset: number): void;
  subscribe(listener: () => void): () => void;
}

const noopSubscribe = () => () => {};
const getInactiveOffset = () => 0;

/**
 * Lightweight external store for the editor cursor offset.
 * Keeping selection updates outside App state avoids re-rendering the
 * workbench chrome when the cursor moves or when the Outline tab is hidden.
 */
export function createSelectionStore(initial = 0): SelectionStore {
  let offset = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => offset,
    set(next: number) {
      if (next === offset) return;
      offset = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export function useSelectionOffset(store: SelectionStore | undefined, active: boolean): number {
  const subscribe = useCallback(
    (listener: () => void) => (active && store ? store.subscribe(listener) : noopSubscribe()),
    [store, active],
  );
  const getSnapshot = useCallback(
    () => (active && store ? store.get() : getInactiveOffset()),
    [store, active],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getInactiveOffset);
}
