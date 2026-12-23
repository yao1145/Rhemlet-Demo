import { useCallback, useMemo, useRef, type ReactNode } from 'react';
import type { EditorViewMode, EditorSelection } from 'reactive-md-editor';
import { FileIcon, PencilIcon, SplitViewIcon, PreviewViewIcon } from '../ui/icons';
import { useCopy, useLanguage } from '../ui/i18n';

export const WORKBENCH_HEIGHT = 'max(720px, 90dvh)';

export function WorkbenchMobileBar({ title, theme, view, onViewChange }: {
  title: string;
  theme: 'light' | 'dark';
  view: EditorViewMode;
  onViewChange(mode: EditorViewMode): void;
}) {
  const { editor } = useCopy();
  return <div className="mobile-doc-bar" data-mobile-doc-bar="" data-editor-theme={theme}>
    <div className="mobile-doc-title"><FileIcon /><span>{title}</span></div>
    <div className="mobile-view-switch" role="group" aria-label={editor.viewSwitch}>
      <button type="button" data-mobile-view-option="edit" aria-pressed={view !== 'preview'} onClick={() => onViewChange('edit')}>{editor.editView}</button>
      <button type="button" data-mobile-view-option="preview" aria-pressed={view === 'preview'} onClick={() => onViewChange('preview')}>{editor.previewView}</button>
    </div>
  </div>;
}

export interface NativeEditorSnapshot {
  source: string;
  selection: EditorSelection;
  focused: boolean;
  scrollTop: number;
}

/** Read the connected field in the promotion task; a later ref cleanup may
 * already see a different owner for document.activeElement. */
export function readNativeEditor(node: HTMLTextAreaElement): NativeEditorSnapshot {
  return { source:node.value, selection:{start:node.selectionStart,end:node.selectionEnd},
    focused:document.activeElement === node, scrollTop:node.scrollTop };
}

/** Render the preview and its view controls before the source editor is needed. */
export function PreviewWorkbenchFrame({ sourceReady, source, theme, preview, loading, mode, focusOnOpen, documentKey, onViewChange, onSourceChange, onComposing, onBeforeDetach }: {
  sourceReady: boolean;
  source: string;
  theme: 'light' | 'dark';
  preview: ReactNode;
  mode: EditorViewMode;
  focusOnOpen: boolean;
  documentKey: string;
  onSourceChange(source: string): void;
  onComposing(active: boolean): void;
  onBeforeDetach(snapshot: NativeEditorSnapshot): void;
  loading: boolean;
  onViewChange(mode: EditorViewMode): void;
}) {
  const copy = useCopy();
  const language = useLanguage();
  const detach = useRef(onBeforeDetach);
  detach.current = onBeforeDetach;
  const nativeRef = useCallback((node: HTMLTextAreaElement | null) => {
    if (!node) return;
    // Ref cleanup runs in the mutation phase, before CodeMirror registers its
    // handle in the same commit. An asynchronous select event may never fire.
    return () => detach.current(readNativeEditor(node));
  }, []);
  const count = useMemo(() => {
    // Count code points without iterating every BMP character at import.
    const pairs = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g;
    let length = source.length;
    while (pairs.test(source)) length--;
    return length;
  }, [source]);
  return <div className="reactive-md-editor rmd-cm6" data-mobile-bar="" data-editor-theme={theme}
    lang={language === 'zh' ? 'zh-CN' : 'en'} role="group" aria-label={copy.editor.region}>
    <div className="editor-frame" data-editor-view={mode} style={{ height: WORKBENCH_HEIGHT }} aria-busy={loading && mode === 'preview' || undefined}>
      <div className="editor-workspace" data-view={mode}>
        {mode === 'preview' ? <div id="source-editor-source" hidden /> :
          <textarea ref={nativeRef} id="source-editor-source" data-rmd-native-editor="" data-rmd-native-key={documentKey} aria-label={copy.editor.sourceLabel}
            disabled={!sourceReady} autoFocus={focusOnOpen} spellCheck={false} value={source}
            onCompositionStart={() => onComposing(true)} onCompositionEnd={e => {
              onSourceChange(e.currentTarget.value);
              // Some IMEs emit their final input just after compositionend.
              requestAnimationFrame(() => onComposing(false));
            }}
            onChange={e => onSourceChange(e.currentTarget.value)} />}
        <div id="source-editor-preview" hidden={mode === 'edit'} className="editor-preview" role="region" aria-label={copy.preview.region}>{preview}</div>
      </div>
      <div className="editor-status-bar" role="group" aria-label={copy.editor.viewSwitch}>
        <span className="editor-status-count">{copy.editor.characterCount(count)}</span>
        <span className="editor-status-hint">{loading ? copy.content.loading : ''}</span>
        <div className="editor-view-modes">
          <button type="button" data-editor-view-option="edit" disabled={!sourceReady} aria-pressed={mode === 'edit'} aria-controls="source-editor-source"
            onClick={() => onViewChange('edit')}><PencilIcon /><span>{copy.editor.editView}</span></button>
          <button type="button" data-editor-view-option="split" disabled={!sourceReady} aria-pressed={mode === 'split'} aria-controls="source-editor-source source-editor-preview"
            onClick={() => onViewChange('split')}><SplitViewIcon /><span>{copy.editor.splitView}</span></button>
          <button type="button" data-editor-view-option="preview" aria-pressed={mode === 'preview'} aria-controls="source-editor-preview"
            onClick={() => onViewChange('preview')}><PreviewViewIcon /><span>{copy.editor.previewView}</span></button>
        </div>
      </div>
    </div>
  </div>;
}
