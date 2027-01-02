import { useCallback, type MutableRefObject } from 'react';
import { flushSync } from 'react-dom';
import type { EditorViewMode } from '@rhemlet/editor';
import type { DocumentLibrary, LibraryMode } from '../documents/document-library';
import { documentFileStem, uniqueDocumentName } from '../documents/document-library';
import {
  applyFolderImport, collectExportFiles, createZipArchive, planFolderImport,
  type ImportFileLike, type SourceExportFormat,
} from '../documents/document-transfer';
import { clearSavedDraft, savedDraft, SELECTION_KEY, writeLibraryMode } from '../documents/workspace-storage';
import { documentImageKey } from '../images/image-assets';
import { EXAMPLES } from '../content/examples';
import type { Language } from '../ui/i18n';
import type { DocumentTreeCopy } from '../documents/document-tree';
import type { WorkbenchEditorComponent } from './workbench-editor-pane';

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface UseLibraryActionsOptions {
  library: DocumentLibrary;
  language: Language;
  treeCopy: DocumentTreeCopy;
  selectedExample: string;
  activeSource: string | null;
  exportBaseName: string;
  currentExampleTitle: string;
  officialSourcesRef: MutableRefObject<Map<string, string>>;
  imageTaskRef: MutableRefObject<number>;
  flushSourceWrite(): void;
  cancelSourceWrite(): void;
  setSelectedExample(id: string): void;
  setExampleSource(source: string | null): void;
  setLibraryMode(mode: LibraryMode): void;
  setEditorView(mode: EditorViewMode): void;
  setWorkbenchEditor: (updater: () => WorkbenchEditorComponent) => void;
  seedEmptyImages(key: string): void;
  resetPreviewSession(): void;
  syncDocumentUrl(exampleId: string | null): void;
  safeSetStorage(key: string, value: string): void;
}

export function useLibraryActions({
  library, language, treeCopy, selectedExample, activeSource, exportBaseName, currentExampleTitle,
  officialSourcesRef, imageTaskRef, flushSourceWrite, cancelSourceWrite, setSelectedExample,
  setExampleSource, setLibraryMode, setEditorView, setWorkbenchEditor, seedEmptyImages,
  resetPreviewSession, syncDocumentUrl, safeSetStorage,
}: UseLibraryActionsOptions) {
  const enterLibraryMode = useCallback((mode: LibraryMode, openSplit = false) => {
    if (openSplit) setEditorView('split');
    setLibraryMode(mode);
    writeLibraryMode(mode);
    if (mode === 'documents') syncDocumentUrl(null);
    resetPreviewSession();
  }, [resetPreviewSession, setEditorView, setLibraryMode, syncDocumentUrl]);

  const createLibraryDocument = useCallback((
    name: string, docSource: string, folderId?: string | null, Editor?: WorkbenchEditorComponent,
  ) => {
    const doc = library.createDocument(folderId === undefined ? { name, source: docSource } : { name, source: docSource, folderId });
    if (!doc) return null;
    seedEmptyImages(documentImageKey('documents', '', '', doc.id));
    if (Editor) setWorkbenchEditor(() => Editor);
    enterLibraryMode('documents', true);
    return doc.id;
  }, [library, seedEmptyImages, setWorkbenchEditor, enterLibraryMode]);

  const importSource = useCallback((next: string, Editor: WorkbenchEditorComponent) => {
    imageTaskRef.current += 1;
    flushSourceWrite();
    const name = uniqueDocumentName(library.getSnapshot().documents.map(item => item.name), treeCopy.importedName);
    flushSync(() => { createLibraryDocument(name, next, undefined, Editor); });
  }, [imageTaskRef, flushSourceWrite, library, treeCopy.importedName, createLibraryDocument]);

  const exportSource = useCallback((format: SourceExportFormat = 'rmd') => {
    if (activeSource !== null) download(`${exportBaseName}.${format}`, activeSource, 'text/markdown;charset=utf-8');
  }, [exportBaseName, activeSource]);

  const importFolder = useCallback(async (files: readonly ImportFileLike[], targetFolderId: string | null) => {
    const planned = await planFolderImport(files);
    if (planned.entries.length === 0) {
      return {
        importedCount: 0, folderCount: 0, firstDocumentId: null, rootFolderIds: [],
        skippedUnsupported: planned.skippedUnsupported,
        skippedLarge: planned.skippedLarge,
        skippedOverLimit: planned.skippedOverLimit,
      };
    }
    imageTaskRef.current += 1;
    flushSourceWrite();
    const applied = applyFolderImport(library, planned.entries, targetFolderId);
    if (applied.firstDocumentId) {
      library.select(applied.firstDocumentId);
      enterLibraryMode('documents', true);
    }
    return {
      ...applied,
      skippedUnsupported: planned.skippedUnsupported,
      skippedLarge: planned.skippedLarge,
      skippedOverLimit: planned.skippedOverLimit,
    };
  }, [imageTaskRef, flushSourceWrite, library, enterLibraryMode]);

  const exportFolder = useCallback((format: SourceExportFormat, folderId: string | null) => {
    const snapshot = library.getSnapshot();
    const entries = collectExportFiles(snapshot, format, folderId);
    if (entries.length === 0) return 0;
    const zip = createZipArchive(entries);
    const folder = folderId ? library.getFolder(folderId) : null;
    const archiveStem = folder ? documentFileStem(folder.name) : 'rhemlet-documents';
    download(`${archiveStem}-${format}.zip`, new Uint8Array(zip), 'application/zip');
    return entries.length;
  }, [library]);

  const loadExample = useCallback((exampleId: string) => {
    const target = EXAMPLES.find(item => item.id === exampleId);
    if (!target) return;
    imageTaskRef.current += 1;
    flushSourceWrite();
    setSelectedExample(target.id);
    setExampleSource(savedDraft(target.id, language));
    enterLibraryMode('example', target.section === 'debug');
    syncDocumentUrl(target.id);
    safeSetStorage(SELECTION_KEY, target.id);
  }, [imageTaskRef, flushSourceWrite, setSelectedExample, language, setExampleSource, enterLibraryMode, syncDocumentUrl, safeSetStorage]);

  const restoreExample = useCallback(() => {
    imageTaskRef.current += 1;
    cancelSourceWrite();
    clearSavedDraft(selectedExample, language);
    setExampleSource(officialSourcesRef.current.get(`${language}:${selectedExample}`) ?? null);
    resetPreviewSession();
  }, [imageTaskRef, cancelSourceWrite, selectedExample, language, setExampleSource, officialSourcesRef, resetPreviewSession]);

  const refreshAfterRemoval = useCallback(() => {
    const snap = library.getSnapshot();
    const hasDoc = Boolean(snap.selectedId && library.getDocument(snap.selectedId));
    if (!hasDoc) {
      setExampleSource(savedDraft(selectedExample, language));
      syncDocumentUrl(selectedExample);
    }
    enterLibraryMode(hasDoc ? 'documents' : 'example');
  }, [library, selectedExample, language, setExampleSource, enterLibraryMode, syncDocumentUrl]);

  const createDocument = useCallback((folderId: string | null) => {
    flushSourceWrite();
    const name = uniqueDocumentName(library.getSnapshot().documents.map(item => item.name), treeCopy.untitled);
    return createLibraryDocument(name, '', folderId);
  }, [flushSourceWrite, library, treeCopy.untitled, createLibraryDocument]);

  const createFolder = useCallback((parentId: string | null) => {
    const folder = library.createFolder({ name: treeCopy.newFolderName, parentId });
    return folder ? { id: folder.id, name: folder.name } : null;
  }, [library, treeCopy.newFolderName]);

  const selectDocument = useCallback((id: string) => {
    flushSourceWrite();
    if (library.select(id)) enterLibraryMode('documents', true);
  }, [flushSourceWrite, library, enterLibraryMode]);

  const renameItem = useCallback((kind: 'document' | 'folder', id: string, name: string) => {
    if (kind === 'folder') library.renameFolder(id, name);
    else library.rename(id, name);
  }, [library]);

  const trashItem = useCallback((kind: 'document' | 'folder', id: string) => {
    if (kind === 'folder' ? library.trashFolder(id) : library.trashDocument(id)) refreshAfterRemoval();
  }, [library, refreshAfterRemoval]);

  const restoreItem = useCallback((kind: 'document' | 'folder', id: string) => {
    if (kind === 'folder') library.restoreFolder(id);
    else library.restoreDocument(id);
  }, [library]);

  const deleteItem = useCallback((kind: 'document' | 'folder', id: string) => {
    if (kind === 'folder' ? library.deleteFolder(id) : library.deleteDocument(id)) refreshAfterRemoval();
  }, [library, refreshAfterRemoval]);

  const emptyTrash = useCallback(() => {
    if (library.emptyTrash()) refreshAfterRemoval();
  }, [library, refreshAfterRemoval]);

  const moveDocument = useCallback((id: string, folderId: string | null) => {
    library.moveDocument(id, folderId);
  }, [library]);

  const moveFolder = useCallback((id: string, parentId: string | null) => {
    library.moveFolder(id, parentId);
  }, [library]);

  const retryLibrary = useCallback(() => { library.retry(); }, [library]);

  const copyExampleToDocuments = useCallback(() => {
    if (activeSource === null) return;
    flushSourceWrite();
    const name = uniqueDocumentName(library.getSnapshot().documents.map(item => item.name), `${currentExampleTitle}${treeCopy.copySuffix}`);
    createLibraryDocument(name, activeSource);
  }, [flushSourceWrite, library, currentExampleTitle, treeCopy.copySuffix, activeSource, createLibraryDocument]);

  return {
    enterLibraryMode,
    importSource,
    exportSource,
    importFolder,
    exportFolder,
    loadExample,
    restoreExample,
    createDocument,
    createFolder,
    selectDocument,
    renameItem,
    trashItem,
    restoreItem,
    deleteItem,
    emptyTrash,
    moveDocument,
    moveFolder,
    retryLibrary,
    copyExampleToDocuments,
  };
}
