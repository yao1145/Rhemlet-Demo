/** Pure validation and serialization for the versioned document-library format. */

export const LIBRARY_VERSION = 2;
export const MAX_DOCUMENT_NAME_LENGTH = 80;
export const MAX_FOLDER_NAME_LENGTH = 80;

export type LibraryProblem = 'corrupt' | 'unavailable' | null;

export interface LibraryFolder {
  id: string;
  name: string;
  parentId: string | null;
  trashedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface LibraryDocument {
  id: string;
  name: string;
  source: string;
  folderId: string | null;
  trashedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface LibraryState {
  documents: readonly LibraryDocument[];
  folders: readonly LibraryFolder[];
  selectedId: string | null;
}

export interface LibraryLoadResult extends LibraryState {
  problem: LibraryProblem;
}

const emptyState = (): LibraryState => ({ documents: [], folders: [], selectedId: null });
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function nameOrNull(raw: unknown, maxLength: number): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim();
  return name ? name.slice(0, maxLength).trim() : null;
}

export const normalizeDocumentName = (raw: string): string | null => nameOrNull(raw, MAX_DOCUMENT_NAME_LENGTH);
export const normalizeFolderName = (raw: string): string | null => nameOrNull(raw, MAX_FOLDER_NAME_LENGTH);

const folderMap = (folders: readonly LibraryFolder[]) => new Map(folders.map(folder => [folder.id, folder]));

export function folderInTrash(folder: LibraryFolder, folders: readonly LibraryFolder[]): boolean {
  if (folder.trashedAt !== null) return true;
  const byId = folderMap(folders);
  const seen = new Set<string>();
  let parentId = folder.parentId;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) return false;
    if (parent.trashedAt !== null) return true;
    parentId = parent.parentId;
  }
  return false;
}

export function documentInTrash(document: LibraryDocument, folders: readonly LibraryFolder[]): boolean {
  if (document.trashedAt !== null) return true;
  const folder = document.folderId ? folders.find(item => item.id === document.folderId) : undefined;
  return folder ? folderInTrash(folder, folders) : false;
}

export const activeDocuments = (state: LibraryState): LibraryDocument[] =>
  state.documents.filter(document => !documentInTrash(document, state.folders));

export const activeFolders = (state: LibraryState): LibraryFolder[] =>
  state.folders.filter(folder => !folderInTrash(folder, state.folders));

export function trashedRoots(state: LibraryState): {
  documents: LibraryDocument[];
  folders: LibraryFolder[];
} {
  const byId = folderMap(state.folders);
  const inTrashedFolder = (id: string | null) => {
    const folder = id ? byId.get(id) : undefined;
    return folder ? folderInTrash(folder, state.folders) : false;
  };
  return {
    documents: state.documents.filter(doc => doc.trashedAt !== null && !inTrashedFolder(doc.folderId)),
    folders: state.folders.filter(folder => folder.trashedAt !== null && !inTrashedFolder(folder.parentId)),
  };
}

/** Validate stored data, keep valid entries and migrate version 1 into version 2. */
export function readStoredLibrary(raw: unknown, now = Date.now()): LibraryLoadResult {
  if (!isRecord(raw) || (raw.version !== 1 && raw.version !== LIBRARY_VERSION) || !Array.isArray(raw.documents)) {
    return { ...emptyState(), problem: 'corrupt' };
  }
  const v2 = raw.version === LIBRARY_VERSION;
  let corrupt = false;

  const parseEntries = <T extends { id: string }>(
    list: unknown[],
    maxName: number,
    build: (entry: Record<string, unknown>, base: { id: string; name: string; createdAt: number; updatedAt: number }) => T | null,
  ): { items: T[]; ids: Set<string> } => {
    const ids = new Set<string>();
    const items: T[] = [];
    for (const entry of list) {
      if (!isRecord(entry)) { corrupt = true; continue; }
      const id = typeof entry.id === 'string' ? entry.id.trim() : '';
      const name = nameOrNull(entry.name, maxName);
      if (!id || !name || ids.has(id)) { corrupt = true; continue; }
      const createdAt = isFiniteNumber(entry.createdAt) ? entry.createdAt : now;
      const updatedAt = isFiniteNumber(entry.updatedAt) ? entry.updatedAt : createdAt;
      const item = build(entry, { id, name, createdAt, updatedAt });
      if (!item) { corrupt = true; continue; }
      ids.add(id);
      items.push(item);
    }
    return { items, ids };
  };

  const { items: documents } = parseEntries<LibraryDocument>(raw.documents, MAX_DOCUMENT_NAME_LENGTH, (entry, base) =>
    typeof entry.source === 'string' ? {
      ...base,
      source: entry.source,
      folderId: v2 && typeof entry.folderId === 'string' ? entry.folderId : null,
      trashedAt: v2 && isFiniteNumber(entry.trashedAt) ? entry.trashedAt : null,
    } : null,
  );

  let folders: LibraryFolder[] = [];
  let folderIds = new Set<string>();
  if (v2 && raw.folders !== undefined) {
    if (!Array.isArray(raw.folders)) {
      corrupt = true;
    } else {
      const parsed = parseEntries<LibraryFolder>(raw.folders, MAX_FOLDER_NAME_LENGTH, (entry, base) => ({
        ...base,
        parentId: typeof entry.parentId === 'string' ? entry.parentId : null,
        trashedAt: isFiniteNumber(entry.trashedAt) ? entry.trashedAt : null,
      }));
      folders = parsed.items;
      folderIds = parsed.ids;
    }
  }

  for (const folder of folders) {
    if (folder.parentId && !folderIds.has(folder.parentId)) { folder.parentId = null; corrupt = true; }
  }
  const byId = folderMap(folders);
  for (const folder of folders) {
    const seen = new Set<string>([folder.id]);
    for (let parentId = folder.parentId; parentId; parentId = byId.get(parentId)?.parentId ?? null) {
      if (seen.has(parentId)) { folder.parentId = null; corrupt = true; break; }
      seen.add(parentId);
    }
  }
  for (const document of documents) {
    if (document.folderId && !folderIds.has(document.folderId)) { document.folderId = null; corrupt = true; }
  }

  const requested = typeof raw.selectedId === 'string' ? raw.selectedId : null;
  const state: LibraryState = { documents, folders, selectedId: null };
  const requestedDoc = requested ? documents.find(document => document.id === requested) ?? null : null;
  const selectedId = requestedDoc && !documentInTrash(requestedDoc, folders)
    ? requestedDoc.id
    : activeDocuments(state)[0]?.id ?? null;
  if (requested && requested !== selectedId) corrupt = true;
  return { documents, folders, selectedId, problem: corrupt ? 'corrupt' : null };
}

export function parseLibraryText(text: string | null, now = Date.now()): LibraryLoadResult {
  if (text === null) return { ...emptyState(), problem: null };
  try {
    return readStoredLibrary(JSON.parse(text), now);
  } catch {
    return { ...emptyState(), problem: 'corrupt' };
  }
}

export const serializeLibrary = (state: LibraryState): string => JSON.stringify({
  version: LIBRARY_VERSION,
  selectedId: state.selectedId,
  documents: state.documents,
  folders: state.folders,
});
