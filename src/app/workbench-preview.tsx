import type { ReactElement, ReactNode } from 'react';
import type { Diagnostic, LocalCompileResult, SourceRange } from '@rhemlet/engine';
import type { LocalReactHost, LocalSourceTarget } from '@rhemlet/engine/react';
import type { EditorComponentMode, EditorViewMode } from '@rhemlet/editor';
import { DiagnosticList } from '../compilation/diagnostic-list';
import { LocalPreview, PreviewSourceFallback } from '../preview/local-preview';
import { PreviewFullscreenToggle, PreviewOverlayControls } from '../preview/preview-fullscreen';
import type { PreviewStateSession } from '../compilation/preview-state';
import type { LocalCompiledDocument } from '../compilation/use-local-compilation';
import type { DemoHtmlOptions } from '../settings/html-options';
import type { ImageAsset } from '../images/image-assets';
import type { DemoCopy } from '../ui/i18n';
import { LoadingWave } from '../ui/loading-wave';
import { getQuestionnaireNetwork } from '../network/questionnaire-network';
import type { usePreviewFullscreen } from '../preview/preview-fullscreen';

export interface WorkbenchPreviewProps {
  copy: DemoCopy;
  editorView: EditorViewMode;
  sidebarToggle: ReactNode;
  canFullscreenPreview: boolean;
  previewFullscreen: ReturnType<typeof usePreviewFullscreen>;
  compiling: boolean;
  isWelcomePreview: boolean;
  previewFailed: boolean;
  compiled: LocalCompileResult | null;
  previewDocument: LocalCompiledDocument | null;
  previewShowsSource: boolean;
  source: string;
  componentMode: EditorComponentMode;
  instanceKey: number;
  readingStartup: ReactElement | null;
  onPreviewCommit(document: LocalCompiledDocument, duration: number): void;
  workerFallback: boolean;
  strict: boolean;
  previewSession: PreviewStateSession;
  documentKey: string;
  htmlOptions: DemoHtmlOptions;
  dark: boolean;
  readerHost: LocalReactHost;
  classicView?: typeof import('@rhemlet/engine/react/worker-render').LocalDocumentView;
  network?: ReturnType<typeof getQuestionnaireNetwork>;
  onDiagnostics(diagnostics: Diagnostic[]): void;
  images: readonly ImageAsset[];
  onSourceNavigate?: (target: LocalSourceTarget) => void;
  includeSourceLocations: boolean;
  focusDiagnostic(range: SourceRange, mode?: 'edit'): void;
}

export function WorkbenchPreview({
  copy, editorView, sidebarToggle, canFullscreenPreview, previewFullscreen,
  compiling, isWelcomePreview, previewFailed, compiled, previewDocument, previewShowsSource,
  source, componentMode, instanceKey, readingStartup, onPreviewCommit, workerFallback,
  strict, previewSession, documentKey, htmlOptions, dark, readerHost, classicView,
  network, onDiagnostics, images, onSourceNavigate, includeSourceLocations, focusDiagnostic,
}: WorkbenchPreviewProps) {
  return (
    <section className={`pane-preview${previewFullscreen.fallback ? ' is-preview-fullscreen' : ''}`}
      aria-label={copy.preview.region} ref={previewFullscreen.paneRef}>
      {editorView !== 'edit' && (
        <PreviewOverlayControls showLabel={copy.preview.showActions} hideLabel={copy.preview.hideActions}>
          {editorView === 'preview' ? sidebarToggle : null}
          {canFullscreenPreview && <PreviewFullscreenToggle state={previewFullscreen}
            enterLabel={copy.preview.enterFullscreen} exitLabel={copy.preview.exitFullscreen} />}
        </PreviewOverlayControls>
      )}
      <div className="preview-stage" aria-busy={compiling} data-welcome={isWelcomePreview || undefined}>
        {previewFailed && compiled && (
          <div className="preview-error" role="alert">
            <h3>{previewDocument ? copy.preview.staleTitle : copy.preview.disabledTitle}</h3>
            <p>{previewDocument ? copy.preview.staleBody : copy.preview.disabledBody}</p>
            <DiagnosticList diagnostics={compiled.diagnostics} focusDiagnostic={focusDiagnostic} />
          </div>
        )}
        {previewShowsSource ? <PreviewSourceFallback source={source} /> : previewDocument ? (
          <LocalPreview key={`${componentMode}:${instanceKey}`} document={previewDocument}
            startupFallback={readingStartup} onPreviewCommit={onPreviewCommit}
            workerFallback={workerFallback}
            authorScriptPaused={previewFailed || previewDocument.source !== source}
            recoverRenderErrors={!strict} session={previewSession}
            stateId={componentMode === 'minimal' ? `${documentKey}:minimal` : documentKey}
            capabilityGrants={htmlOptions} colorScheme={dark ? 'dark' : 'light'}
            readerHost={readerHost} classicView={classicView}
            network={network} onDiagnostics={onDiagnostics} images={images}
            onSourceNavigate={onSourceNavigate}
            includeSourceLocations={includeSourceLocations} />
        ) : !previewFailed && (
          readingStartup ?? <div className="preview-loading" role="status"><LoadingWave /><p>{copy.preview.preparing}</p></div>
        )}
      </div>
    </section>
  );
}
