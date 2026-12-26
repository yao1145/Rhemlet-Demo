import { readMigratingItem, removeMigratingItem } from '../documents/legacy-storage-migration';
import type { LocalDocument, LocalNode } from '@rhemlet/engine';
import { createLocalBrowserStateStorage } from '@rhemlet/engine/runtime/browser';

const STORAGE_PREFIX = 'rhemlet:component-state:';
const SAVABLE_COMPONENTS = new Set(['game-2048', 'tetris']);
export const COMPONENT_STATE_WRITE_DELAY = 200;

export const componentStateStorageKey = (documentId: string): string => `${STORAGE_PREFIX}${documentId}`;

/** Unavailable storage falls back to in-memory state. */
export function createSavedComponentStateStorage(documentId: string) {
  try {
    const store = globalThis.localStorage;
    if (!store) return undefined;
    return createLocalBrowserStateStorage({
      documentId, keyPrefix: STORAGE_PREFIX,
      storage: {
        getItem: key => readMigratingItem(store, key),
        setItem: (key, value) => store.setItem(key, value),
        removeItem: key => removeMigratingItem(store, key),
      },
    });
  } catch { return undefined; }
}

function isSavable(node: LocalNode): boolean {
  return node.name !== undefined && SAVABLE_COMPONENTS.has(node.name) && node.attrs?.['save-progress'] !== 'false';
}

export function savableComponentNodes(document: LocalDocument): LocalNode[] {
  const result: LocalNode[] = [];
  function collect(nodes: readonly LocalNode[]) {
    for (const node of nodes) {
      if (isSavable(node)) result.push(node);
      if (node.children) collect(node.children);
    }
  }
  collect(document.nodes);
  return result;
}

function containsSavable(nodes: readonly LocalNode[]): boolean {
  for (const node of nodes) {
    if (isSavable(node) || (node.children && containsSavable(node.children))) return true;
  }
  return false;
}

export const hasSavableComponents = (document: LocalDocument): boolean => containsSavable(document.nodes);
