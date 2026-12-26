import {
  activeDocuments, documentInTrash, folderInTrash, normalizeDocumentName, normalizeFolderName,
  type LibraryDocument, type LibraryFolder, type LibraryLoadResult, type LibraryProblem, type LibraryState,
} from './document-library-codec';
import { makeLibraryChange } from './document-library-merge';
import { loadLibrary, persistLibraryChange, type LibraryStorage, type ScheduleCompaction } from './document-library-storage';

const DEFAULT_SAVE_DELAY = 500;

export type LibraryMode = 'example' | 'documents';
export type LibrarySaveStatus = 'saved' | 'saving' | 'failed';
type TimerHandle = ReturnType<typeof setTimeout>;

export {
  activeDocuments, activeFolders, documentInTrash, folderInTrash,
  normalizeDocumentName, normalizeFolderName, parseLibraryText, readStoredLibrary,
  serializeLibrary, trashedRoots, LIBRARY_VERSION, MAX_DOCUMENT_NAME_LENGTH, MAX_FOLDER_NAME_LENGTH,
} from './document-library-codec';
export type { LibraryDocument, LibraryFolder, LibraryLoadResult, LibraryProblem, LibraryState } from './document-library-codec';
export { LIBRARY_STORAGE_KEY, scheduleBrowserLibraryCompaction } from './document-library-storage';
export type { LibraryStorage } from './document-library-storage';

/** Remembers whether the Playground was last showing the personal library. */
export const LIBRARY_MODE_STORAGE_KEY = 'reactive-md:documents:mode';

const emptyLoad = (): LibraryLoadResult => ({ documents: [], folders: [], selectedId: null, problem: 'unavailable' });

export interface LibrarySnapshot extends LibraryState {
  saveStatus: LibrarySaveStatus;
  problem: LibraryProblem;
}

export interface DocumentLibraryOptions {
  storage?: () => LibraryStorage | undefined;
  now?: () => number;
  createId?: () => string;
  saveDelay?: number;
  setTimer?: (callback: () => void, delay: number) => TimerHandle;
  clearTimer?: (handle: TimerHandle) => void;
  scheduleCompaction?: ScheduleCompaction;
}

/** Pick a readable file stem for exports, replacing characters rejected by file systems. */
export const documentFileStem = (name: string): string =>
  name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').replace(/^[.\s-]+|[.\s-]+$/g, '') || 'document';

/** Return `desired`, or the first free `desired (2)`, `desired (3)` variant. */
export function uniqueDocumentName(existing: readonly string[], desired: string): string {
  const base = normalizeDocumentName(desired) ?? 'Document';
  if (!existing.includes(base)) return base;
  let suffix = 2;
  while (existing.includes(`${base} (${suffix})`)) suffix += 1;
  return `${base} (${suffix})`;
}

const defaultCreateId = (): string =>
  typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export class DocumentLibrary {
  private documents: readonly LibraryDocument[];
  private folders: readonly LibraryFolder[];
  private selectedId: string | null;
  private saveStatus: LibrarySaveStatus;
  private problem: LibraryProblem;
  private dirty = false;
  private timer: TimerHandle | null = null;
  private listeners = new Set<() => void>();
  private snapshot: LibrarySnapshot;
  private baseline: LibraryState;

  private readonly storage: () => LibraryStorage | undefined;
  private readonly now: () => number;
  private readonly createId: () => string;
  private readonly saveDelay: number;
  private readonly setTimer: (callback: () => void, delay: number) => TimerHandle;
  private readonly clearTimer: (handle: TimerHandle) => void;
  private readonly scheduleCompaction?: ScheduleCompaction;

  constructor(options: DocumentLibraryOptions = {}) {
    this.storage = options.storage ?? (() => undefined);
    this.now = options.now ?? (() => Date.now());
    this.createId = options.createId ?? defaultCreateId;
    this.saveDelay = Math.max(0, options.saveDelay ?? DEFAULT_SAVE_DELAY);
    this.setTimer = options.setTimer ?? ((cb, delay) => setTimeout(cb, delay));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));
    this.scheduleCompaction = options.scheduleCompaction;

    const loaded = this.load();
    this.documents = loaded.documents;
    this.folders = loaded.folders;
    this.selectedId = loaded.selectedId;
    this.problem = loaded.problem;
    this.saveStatus = loaded.problem === 'unavailable' ? 'failed' : 'saved';
    this.snapshot = this.makeSnapshot();
    this.baseline = this.snapshot;
  }

  getSnapshot = (): LibrarySnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getDocument = (id: string | null): LibraryDocument | null => id ? this.documents.find(d => d.id === id) ?? null : null;
  getFolder = (id: string | null): LibraryFolder | null => id ? this.folders.find(f => f.id === id) ?? null : null;

  createDocument(input: { name: string; source?: string; folderId?: string | null }): LibraryDocument | null {
    const name = normalizeDocumentName(input.name);
    const folderId = input.folderId ?? null;
    if (!name || !this.isActiveParent(folderId)) return null;
    return this.appendDocument(name, input.source ?? '', folderId);
  }

  createFolder(input: { name: string; parentId?: string | null }): LibraryFolder | null {
    const parentId = input.parentId ?? null;
    if (!this.isActiveParent(parentId)) return null;
    const siblings = this.folders.filter(f => f.parentId === parentId).map(f => f.name);
    const name = uniqueDocumentName(siblings, normalizeFolderName(input.name) ?? 'Folder');
    const now = this.now();
    const folder: LibraryFolder = { id: this.makeId('folder'), name, parentId, trashedAt: null, createdAt: now, updatedAt: now };
    this.commit(() => { this.folders = [...this.folders, folder]; });
    return folder;
  }

  select(id: string): LibraryDocument | null {
    const document = this.getDocument(id);
    if (!document) return null;
    if (this.selectedId === id) return document;
    this.flush();
    if (!this.getDocument(id)) return null;
    this.selectedId = id;
    this.persistNow();
    return this.getDocument(this.selectedId);
  }

  rename(id: string, name: string): boolean {
    const normalized = normalizeDocumentName(name);
    const doc = this.getDocument(id);
    if (!doc || !normalized) return false;
    if (doc.name !== normalized) { this.patchDoc(id, { name: normalized }); this.schedule(); }
    return true;
  }

  renameFolder(id: string, name: string): boolean {
    const normalized = normalizeFolderName(name);
    const folder = this.getFolder(id);
    if (!folder || !normalized) return false;
    if (folder.name !== normalized) { this.patchFolder(id, { name: normalized }); this.schedule(); }
    return true;
  }

  moveDocument(id: string, folderId: string | null): boolean {
    const doc = this.getDocument(id);
    if (!doc || doc.folderId === folderId || !this.isActiveParent(folderId)) return false;
    return this.commit(() => this.patchDoc(id, { folderId }));
  }

  moveFolder(id: string, parentId: string | null): boolean {
    const folder = this.getFolder(id);
    if (!folder || folder.parentId === parentId || id === parentId || !this.isActiveParent(parentId)) return false;
    if (parentId && this.descendantFolderIds(id).has(parentId)) return false;
    return this.commit(() => this.patchFolder(id, { parentId }));
  }

  duplicate(id: string, name: string): LibraryDocument | null {
    const source = this.getDocument(id);
    const normalized = normalizeDocumentName(name);
    if (!source || !normalized) return null;
    return this.appendDocument(normalized, source.source, this.activeFolderOrNull(source.folderId));
  }

  trashDocument(id: string): boolean {
    const doc = this.getDocument(id);
    if (!doc || doc.trashedAt !== null) return false;
    const nextSelected = this.selectedId === id ? this.selectionAfterRemoving(new Set([id])) : this.selectedId;
    return this.commit(() => {
      this.patchDoc(id, { trashedAt: this.now() });
      if (this.selectedId === id) this.selectedId = nextSelected;
    });
  }

  trashFolder(id: string): boolean {
    const folder = this.getFolder(id);
    if (!folder || folder.trashedAt !== null) return false;
    return this.commit(() => {
      this.patchFolder(id, { trashedAt: this.now() });
      const selected = this.getDocument(this.selectedId);
      if (selected && documentInTrash(selected, this.folders)) this.selectedId = this.nextActiveDocumentId();
    });
  }

  restoreDocument(id: string): boolean {
    const doc = this.getDocument(id);
    if (!doc || doc.trashedAt === null) return false;
    return this.commit(() => this.patchDoc(id, { trashedAt: null, folderId: this.activeFolderOrNull(doc.folderId) }));
  }

  restoreFolder(id: string): boolean {
    const folder = this.getFolder(id);
    if (!folder || folder.trashedAt === null) return false;
    return this.commit(() => this.patchFolder(id, { trashedAt: null, parentId: this.activeFolderOrNull(folder.parentId) }));
  }

  deleteDocument(id: string): boolean {
    if (!this.getDocument(id)) return false;
    const nextSelected = this.selectedId === id ? this.selectionAfterRemoving(new Set([id])) : this.selectedId;
    return this.commit(() => {
      this.documents = this.documents.filter(d => d.id !== id);
      if (this.selectedId === id) this.selectedId = nextSelected;
    });
  }

  deleteFolder(id: string): boolean {
    if (!this.getFolder(id)) return false;
    const removed = this.descendantFolderIds(id);
    return this.commit(() => {
      this.documents = this.documents.filter(d => !d.folderId || !removed.has(d.folderId));
      this.folders = this.folders.filter(f => !removed.has(f.id));
      if (!this.getDocument(this.selectedId)) this.selectedId = this.nextActiveDocumentId();
    });
  }

  emptyTrash(): boolean {
    const trashedFolders = new Set(
      this.folders.filter(f => f.trashedAt !== null).flatMap(f => [...this.descendantFolderIds(f.id)]),
    );
    const hasTrashedDocs = this.documents.some(d => d.trashedAt !== null || (d.folderId !== null && trashedFolders.has(d.folderId)));
    if (!hasTrashedDocs && trashedFolders.size === 0) return false;
    return this.commit(() => {
      this.documents = this.documents.filter(d => d.trashedAt === null && (!d.folderId || !trashedFolders.has(d.folderId)));
      this.folders = this.folders.filter(f => !trashedFolders.has(f.id));
      if (!this.getDocument(this.selectedId)) this.selectedId = this.nextActiveDocumentId();
    });
  }

  remove(id: string): boolean { return this.deleteDocument(id); }

  updateSource(id: string, source: string): boolean {
    const doc = this.getDocument(id);
    if (!doc || doc.source === source) return false;
    this.patchDoc(id, { source });
    this.schedule();
    return true;
  }

  flush(): boolean {
    this.cancelTimer();
    return !this.dirty ? (this.saveStatus === 'failed' ? this.write(true) : true) : this.write(false);
  }

  retry(): boolean { return this.write(true); }

  dispose(): void { this.cancelTimer(); this.listeners.clear(); }

  private appendDocument(name: string, source: string, folderId: string | null): LibraryDocument {
    const now = this.now();
    const document: LibraryDocument = { id: this.makeId('document'), name, source, folderId, trashedAt: null, createdAt: now, updatedAt: now };
    this.commit(() => { this.documents = [...this.documents, document]; this.selectedId = document.id; });
    return document;
  }

  private commit(mutate: () => void): true {
    this.flush();
    mutate();
    this.persistNow();
    return true;
  }

  private persistNow(): void { this.dirty = true; this.write(); }

  private patchDoc(id: string, patch: Partial<LibraryDocument>): void {
    this.documents = this.documents.map(item => item.id === id ? { ...item, ...patch, updatedAt: this.now() } : item);
  }

  private patchFolder(id: string, patch: Partial<LibraryFolder>): void {
    this.folders = this.folders.map(item => item.id === id ? { ...item, ...patch, updatedAt: this.now() } : item);
  }

  private isActiveParent(folderId: string | null): boolean {
    if (!folderId) return true;
    const folder = this.getFolder(folderId);
    return Boolean(folder && !folderInTrash(folder, this.folders));
  }

  private activeFolderOrNull(folderId: string | null): string | null {
    const folder = folderId ? this.getFolder(folderId) : null;
    return folder && !folderInTrash(folder, this.folders) ? folder.id : null;
  }

  private nextActiveDocumentId(): string | null {
    return activeDocuments({ documents: this.documents, folders: this.folders, selectedId: null })[0]?.id ?? null;
  }

  private selectionAfterRemoving(removedIds: ReadonlySet<string>): string | null {
    const selectedIndex = this.selectedId ? this.documents.findIndex(d => d.id === this.selectedId) : -1;
    const candidates = this.documents.filter(d => !removedIds.has(d.id) && !documentInTrash(d, this.folders));
    if (selectedIndex < 0) return candidates[0]?.id ?? null;
    return (candidates.find(d => this.documents.indexOf(d) > selectedIndex) ?? candidates[candidates.length - 1])?.id ?? null;
  }

  private descendantFolderIds(id: string): Set<string> {
    const ids = new Set<string>([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const folder of this.folders) {
        if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) { ids.add(folder.id); changed = true; }
      }
    }
    return ids;
  }

  private load(): LibraryLoadResult {
    try {
      const storage = this.storage();
      return storage ? loadLibrary(storage, this.now()) : emptyLoad();
    } catch { return emptyLoad(); }
  }

  private makeSnapshot(): LibrarySnapshot {
    return Object.freeze({
      documents: this.documents, folders: this.folders, selectedId: this.selectedId,
      saveStatus: this.saveStatus, problem: this.problem,
    });
  }

  private publish(): void {
    this.snapshot = this.makeSnapshot();
    for (const listener of [...this.listeners]) listener();
  }

  private schedule(): void {
    this.dirty = true;
    this.saveStatus = 'saving';
    this.cancelTimer();
    this.publish();
    this.timer = this.setTimer(() => { this.timer = null; this.write(false); }, this.saveDelay);
  }

  private cancelTimer(): void {
    if (this.timer !== null) { this.clearTimer(this.timer); this.timer = null; }
  }

  private write(force = false): boolean {
    this.cancelTimer();
    if (!this.dirty && !force) return this.saveStatus !== 'failed';
    try {
      const storage = this.storage();
      if (!storage) throw new Error('Storage is unavailable');
      const change = makeLibraryChange(this.baseline, { documents: this.documents, folders: this.folders, selectedId: this.selectedId });
      const { state, conflictCopies } = persistLibraryChange(storage, change, defaultCreateId(), this.now(), this.scheduleCompaction);
      this.documents = state.documents;
      this.folders = state.folders;
      const selectedId = this.selectedId && (conflictCopies.get(this.selectedId) ?? this.selectedId);
      const selected = this.getDocument(selectedId);
      this.selectedId = selected && !documentInTrash(selected, this.folders) ? selected.id : state.selectedId;
      this.baseline = { documents: this.documents, folders: this.folders, selectedId: this.selectedId };
      this.dirty = false;
      this.saveStatus = 'saved';
      if (this.problem === 'unavailable') this.problem = null;
      this.publish();
      return true;
    } catch {
      this.saveStatus = 'failed';
      this.publish();
      return false;
    }
  }

  private makeId(kind: 'document' | 'folder'): string {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const id = this.createId().trim();
      if (id && !this.documents.some(d => d.id === id) && !this.folders.some(f => f.id === id)) return id;
    }
    return `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}
