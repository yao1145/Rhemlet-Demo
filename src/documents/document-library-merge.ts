import {
  activeDocuments,
  documentInTrash,
  LIBRARY_VERSION,
  MAX_DOCUMENT_NAME_LENGTH,
  readStoredLibrary,
  type LibraryDocument,
  type LibraryFolder,
  type LibraryState,
} from './document-library-codec';

interface Change<T> {
  before?: T;
  after?: T;
}

export interface LibraryChange {
  documents: Change<LibraryDocument>[];
  folders: Change<LibraryFolder>[];
  selectedId?: string | null;
}

function changes<T extends { id: string }>(before: readonly T[], after: readonly T[]): Change<T>[] {
  const next = new Map(after.map(item => [item.id, item]));
  const result: Change<T>[] = [];
  for (const item of before) {
    const updated = next.get(item.id);
    if (updated !== item) result.push({ before: item, after: updated });
    next.delete(item.id);
  }
  for (const item of next.values()) result.push({ after: item });
  return result;
}

export function makeLibraryChange(before: LibraryState, after: LibraryState): LibraryChange {
  const change: LibraryChange = {
    documents: changes(before.documents, after.documents),
    folders: changes(before.folders, after.folders),
  };
  if (before.selectedId !== after.selectedId) change.selectedId = after.selectedId;
  return change;
}

const pickField = <T>(current: T, before: T, after: T): T => (after === before ? current : after);

/** Rebase the edited fields on the latest library and preserve conflicting sources. */
export function applyLibraryChange(state: LibraryState, change: LibraryChange, changeId: string) {
  const folders = new Map(state.folders.map(folder => [folder.id, folder]));
  for (const { before, after } of change.folders) {
    const current = before && folders.get(before.id);
    if (!after) { if (before) folders.delete(before.id); }
    else if (!before) folders.set(after.id, after);
    else if (current) {
      folders.set(after.id, {
        ...current,
        name: pickField(current.name, before.name, after.name),
        parentId: pickField(current.parentId, before.parentId, after.parentId),
        trashedAt: pickField(current.trashedAt, before.trashedAt, after.trashedAt),
        updatedAt: Math.max(current.updatedAt, after.updatedAt),
      });
    }
  }

  const documents = new Map(state.documents.map(document => [document.id, document]));
  const conflictCopies = new Map<string, string>();
  const saveConflict = (document: LibraryDocument) => {
    const suffix = ' (conflict copy)';
    const id = `conflict-${changeId}-${conflictCopies.size}`;
    const name = `${document.name.slice(0, MAX_DOCUMENT_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`;
    documents.set(id, { ...document, id, name, folderId: null, trashedAt: null });
    conflictCopies.set(document.id, id);
  };

  for (const { before, after } of change.documents) {
    const current = before && documents.get(before.id);
    if (!after) {
      if (current && current.source !== before?.source) saveConflict(current);
      if (before) documents.delete(before.id);
      continue;
    }
    if (!before) {
      const existing = documents.get(after.id);
      if (existing && existing.source !== after.source) saveConflict(after);
      else documents.set(after.id, after);
      continue;
    }
    const changedSource = after.source !== before.source;
    if (!current) { if (changedSource) saveConflict(after); continue; }
    const trashedElsewhere = changedSource && before.trashedAt === null && current.trashedAt !== null;
    const changedElsewhere = current.source !== before.source && current.source !== after.source;
    if (trashedElsewhere || (changedSource && changedElsewhere)) { saveConflict(after); continue; }
    if (after.trashedAt !== null && before.trashedAt === null && changedElsewhere) saveConflict(current);
    documents.set(after.id, {
      ...current,
      name: pickField(current.name, before.name, after.name),
      source: changedSource ? after.source : current.source,
      folderId: pickField(current.folderId, before.folderId, after.folderId),
      trashedAt: pickField(current.trashedAt, before.trashedAt, after.trashedAt),
      updatedAt: Math.max(current.updatedAt, after.updatedAt),
    });
  }

  const requestedId = change.selectedId === undefined ? state.selectedId : change.selectedId;
  const selectedId = requestedId ? conflictCopies.get(requestedId) ?? requestedId : null;
  const folderList = [...folders.values()];
  const documentList = [...documents.values()];
  const hasMissingFolder = folderList.some(folder => folder.parentId !== null && !folders.has(folder.parentId))
    || documentList.some(document => document.folderId !== null && !folders.has(document.folderId));
  const changedHierarchy = change.folders.some(({ before, after }) => before?.parentId !== after?.parentId);
  const merged: LibraryState = { folders: folderList, documents: documentList, selectedId };
  if (hasMissingFolder || changedHierarchy) {
    return { state: readStoredLibrary({ ...merged, version: LIBRARY_VERSION }), conflictCopies };
  }
  const selected = selectedId ? documents.get(selectedId) : undefined;
  if (!selected || documentInTrash(selected, folderList)) merged.selectedId = activeDocuments(merged)[0]?.id ?? null;
  return { state: merged, conflictCopies };
}
