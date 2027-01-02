import type { MutableRefObject, ReactElement, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Diagnostic, LocalCompileOptions, LocalDocument, SourceRange } from '@rhemlet/engine';
import type {
  EditorImageInsertRequest, EditorSelection, EditorTransaction, EditorViewMode,
  ReactiveMarkdownEditorHandle,
} from '@rhemlet/editor';
import { ContentLoadError, ContentLoading } from '../content/content-load';
import { DiagnosticList } from '../compilation/diagnostic-list';
import { EditorAnalysisBridge, type createEditorAnalysisChannel, type EditorAnalysisEnvelope } from '../compilation/editor-analysis';
import type { DemoCopy, Language } from '../ui/i18n';
import { PreviewWorkbenchFrame, WORKBENCH_HEIGHT, type NativeEditorSnapshot } from './preview-workbench';

export type WorkbenchEditorComponent = typeof import('./workbench-editor').WorkbenchEditor;

export interface NativeEditorBridgeState {
  pendingHistory: { key: string; original: string } | null;
  snapshot: (NativeEditorSnapshot & { key: string }) | null;
  beforePromotion: (NativeEditorSnapshot & { key: string }) | null;
  composing: boolean;
  pendingRichEditor: WorkbenchEditorComponent | null;
}

export interface WorkbenchEditorPaneProps {
  copy: DemoCopy;
  startupHandoff: boolean;
  sourceReady: boolean;
  readingStartup: ReactElement | null;
  WorkbenchEditor: WorkbenchEditorComponent | null;
  plainComposing: boolean;
  analysisChannel: ReturnType<typeof createEditorAnalysisChannel>;
  analysis: EditorAnalysisEnvelope | null;
  analysisScope: Omit<EditorAnalysisEnvelope, 'analysis'> | null;
  compileOptions: LocalCompileOptions;
  registerEditor(editor: ReactiveMarkdownEditorHandle | null): void;
  sourceRevision: number;
  onEditorTransaction(transaction: EditorTransaction): void;
  nativeRef: MutableRefObject<NativeEditorBridgeState>;
  editorDocumentKey: string;
  source: string;
  onReplaceSource(next: string): void;
  language: Language;
  dark: boolean;
  currentDiagnostics: readonly Diagnostic[];
  exportDocument: LocalDocument | null;
  onOpenExport(): void;
  onInsertImage(request: EditorImageInsertRequest): void;
  onSelectionChange(selection: EditorSelection): void;
  editorView: EditorViewMode;
  onEditorViewChange(mode: EditorViewMode): void;
  previewSlot: ReactNode;
  editorAuthoring: boolean;
  editorToolbar: boolean;
  sidebarOpen: boolean;
  sidebarToggle: ReactNode;
  statusChip: ReactNode;
  editorLoadFailed: boolean;
  onRetryEditorLoad(): void;
  paneSwitchRequested: boolean;
  onComposingChange(active: boolean): void;
  onPromoteNative(): void;
  editorActivated: boolean;
  exampleFailed: boolean;
  preview: ReactNode;
  previewHost: HTMLDivElement;
  compiling: boolean;
  focusDiagnostic(range: SourceRange, mode?: 'edit'): void;
}

export function WorkbenchEditorPane({
  copy, startupHandoff, sourceReady, readingStartup, WorkbenchEditor, plainComposing,
  analysisChannel, analysis, analysisScope, compileOptions, registerEditor, sourceRevision,
  onEditorTransaction, nativeRef, editorDocumentKey, source, onReplaceSource, language, dark,
  currentDiagnostics, exportDocument, onOpenExport, onInsertImage, onSelectionChange,
  editorView, onEditorViewChange, previewSlot, editorAuthoring, editorToolbar, sidebarOpen,
  sidebarToggle, statusChip, editorLoadFailed, onRetryEditorLoad, paneSwitchRequested,
  onComposingChange, onPromoteNative, editorActivated, exampleFailed, preview, previewHost,
  compiling, focusDiagnostic,
}: WorkbenchEditorPaneProps) {
  return (
    <section id="source-pane" className="pane pane-editor" aria-label={copy.editor.region}
      data-startup-handoff={startupHandoff || undefined}>
      {sourceReady || readingStartup ? (sourceReady && WorkbenchEditor && !plainComposing ? (
        <EditorAnalysisBridge channel={analysisChannel} cached={analysis} scope={analysisScope}>
          {resolvedAnalysis => <WorkbenchEditor
            compileOptions={compileOptions} ref={registerEditor} analysis={resolvedAnalysis}
            sourceRevision={sourceRevision} onTransaction={onEditorTransaction} id="source-editor"
            value={nativeRef.current.pendingHistory?.key === editorDocumentKey ? nativeRef.current.pendingHistory.original : source}
            onChange={onReplaceSource} locale={language} theme={dark ? 'dark' : 'light'}
            height={WORKBENCH_HEIGHT} ariaLabel={copy.editor.sourceLabel}
            documentKey={editorDocumentKey} diagnostics={currentDiagnostics}
            document={exportDocument} onExport={onOpenExport}
            onInsertImage={onInsertImage} onSelectionChange={onSelectionChange}
            viewMode={editorView} onViewModeChange={onEditorViewChange}
            preview={previewSlot} authoring={editorAuthoring} toolbar={editorToolbar} mobileBar
            toolbarLeading={editorView === 'preview' ? undefined : sidebarToggle}
            toolbarStatus={editorView === 'preview' ? undefined : statusChip}
          />}
        </EditorAnalysisBridge>
      ) : <>
        {editorLoadFailed && editorView !== 'preview' && <div className="content-load-error" role="alert">
          <span>{copy.editor.loadFailure}</span>{' '}
          <button type="button" className="button" onClick={() => {
            document.querySelector<HTMLTextAreaElement>('textarea[data-rhm-native-editor]')?.focus();
            onRetryEditorLoad();
          }}>{copy.editor.retry}</button>
        </div>}
        <PreviewWorkbenchFrame key={editorDocumentKey} documentKey={editorDocumentKey}
          sourceReady={sourceReady} source={source} theme={dark ? 'dark' : 'light'}
          preview={previewSlot} mode={editorView} focusOnOpen={paneSwitchRequested}
          onSourceChange={next => {
            if (next !== source && nativeRef.current.pendingHistory?.key !== editorDocumentKey) {
              nativeRef.current.pendingHistory = { key: editorDocumentKey, original: source };
            }
            onReplaceSource(next);
          }}
          onComposing={active => {
            nativeRef.current.composing = active;
            onComposingChange(active);
            if (!active) onPromoteNative();
          }}
          onBeforeDetach={snapshot => {
            nativeRef.current.snapshot = { ...snapshot, key: editorDocumentKey };
            if (nativeRef.current.composing) {
              nativeRef.current.composing = false;
              queueMicrotask(() => { onComposingChange(false); onPromoteNative(); });
            }
          }}
          loading={editorActivated && !editorLoadFailed} onViewChange={onEditorViewChange} />
      </>) : <>
        {editorToolbar && !sidebarOpen && sidebarToggle}
        {exampleFailed ? <ContentLoadError /> : <ContentLoading />}
      </>}
      {sourceReady || readingStartup ? createPortal(preview, previewHost) : null}

      {sourceReady && <section className="diagnostics-panel" aria-label={copy.editor.diagnosticsRegion}>
        <div className="diagnostics-head">
          <h3>{copy.editor.diagnosticsHeading}</h3>
          <span>{compiling ? copy.editor.diagnosticsCompiling
            : currentDiagnostics.length ? copy.editor.diagnosticsCount(currentDiagnostics.length) : copy.editor.diagnosticsNone}</span>
        </div>
        <DiagnosticList diagnostics={[...currentDiagnostics]} focusDiagnostic={focusDiagnostic}
          emptyText={compiling ? copy.editor.diagnosticsEmptyCompiling : undefined} />
      </section>}
    </section>
  );
}
