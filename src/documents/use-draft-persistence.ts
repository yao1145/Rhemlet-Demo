import { useCallback, useEffect, useRef } from 'react';
import type { Language } from '../ui/i18n';
import type { DocumentLibrary, LibraryMode } from './document-library';
import { browserStorage, removeDraft, writeDraft } from './workspace-storage';

const SOURCE_WRITE_DELAY = 400;

interface PendingExampleDraft {
  exampleId: string;
  source: string;
  language: Language;
}

export interface DraftPersistenceOptions {
  /** True only after the user modifies the active example source. */
  dirty?: boolean;
  /** Official unmodified example source, used to clear drafts reverted to pristine. */
  officialSource?: string | null;
}

/**
 * Debounce user-modified example drafts and clear drafts reverted to the official source.
 * Pristine examples are never written to browser storage.
 */
export function useDraftPersistence(
  libraryMode: LibraryMode,
  selectedExample: string,
  source: string | null,
  language: Language,
  library: Pick<DocumentLibrary, 'flush'>,
  options?: DraftPersistenceOptions,
) {
  const dirty = options?.dirty ?? false;
  const officialSource = options?.officialSource ?? null;
  const pendingSourceWrite = useRef<PendingExampleDraft | null>(null);
  const sourceWriteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelSourceWrite = useCallback(() => {
    if (sourceWriteTimer.current !== null) {
      clearTimeout(sourceWriteTimer.current);
      sourceWriteTimer.current = null;
    }
    pendingSourceWrite.current = null;
  }, []);

  // Large sources are written after typing settles rather than on every key.
  const flushSourceWrite = useCallback((draft?: PendingExampleDraft) => {
    if (draft) pendingSourceWrite.current = draft;
    if (sourceWriteTimer.current !== null) {
      clearTimeout(sourceWriteTimer.current);
      sourceWriteTimer.current = null;
    }
    const pending = pendingSourceWrite.current;
    pendingSourceWrite.current = null;
    if (!pending) return;
    try {
      const storage = browserStorage();
      if (storage) writeDraft(storage, pending.language, pending.exampleId, pending.source);
    } catch { /* optional storage */ }
  }, []);

  useEffect(() => {
    if (libraryMode !== 'example' || source === null || !dirty) return;
    if (officialSource !== null && source === officialSource) {
      cancelSourceWrite();
      try {
        const storage = browserStorage();
        if (storage) removeDraft(storage, language, selectedExample);
      } catch { /* optional storage */ }
      return;
    }
    pendingSourceWrite.current = { exampleId: selectedExample, source, language };
    if (sourceWriteTimer.current !== null) clearTimeout(sourceWriteTimer.current);
    sourceWriteTimer.current = setTimeout(() => { sourceWriteTimer.current = null; flushSourceWrite(); }, SOURCE_WRITE_DELAY);
  }, [libraryMode, language, selectedExample, source, dirty, officialSource, flushSourceWrite, cancelSourceWrite]);

  useEffect(() => {
    const flush = () => { flushSourceWrite(); library.flush(); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
    };
  }, [flushSourceWrite, library]);

  return { flush: flushSourceWrite, cancel: cancelSourceWrite };
}
