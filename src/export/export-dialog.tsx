import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  createLocalMacroStateFile, createLocalStateFile, localCompileOptionsKey, resolveLocalState, serializeLocalState,
  type LocalCompileOptions, type LocalDocument, type LocalStateFile, type LocalValue,
} from '@rhemlet/engine';
import { createLocalTraceId, emitLocalDiagnostic, emitLocalTrace } from '@rhemlet/engine/observability';
import {
  createDiagnosticScope, createScopedObserver, type DiagnosticScope, type ScopedObservation,
} from '../compilation/diagnostic-scope';
import { useCopy, useLanguage } from '../ui/i18n';
import type { EditorComponentMode } from '@rhemlet/editor';
import { createDemoPdf, printStaticHtml } from './export-pdf';
import { ExportAttempt, exportFailureDiagnostic } from './export-attempt';
import { resolveDocumentImages, type ImageAsset } from '../images/image-assets';
import { IMAGE_COPY } from '../images/image-copy';
import { ImageAssetsPanel } from '../images/image-assets-panel';
import {
  buildShareableHtml, countParameterDifferences, documentUsesExtensionBundle, formatBuildError,
  ShareableHtmlBuildError, prepareShareableHtmlAssets, supportsExportProfiles, DEMO_GENERATOR_NAME,
  type ExportProfileResult, type ShareableHtmlMode, type ShareableProfile,
} from './export-html';

type BaselineChoice = 'initial' | 'current';
type ExportFormat = ShareableHtmlMode | 'pdf' | 'rmd' | 'md';
type AssetsStatus =
  | { status: 'loading' }
  | { status: 'ready'; version: string }
  | { status: 'error'; error: string };

export interface ExportDialogProps {
  open: boolean;
  componentMode?: EditorComponentMode;
  source: string;
  baseName: string;
  document: LocalDocument | null;
  currentState: Readonly<Record<string, LocalValue>> | null;
  pending: boolean;
  compileError: string | null;
  compileOptions?: LocalCompileOptions;
  dark: boolean;
  onClose(): void;
  onDownloadMarkdown(format?: 'rmd' | 'md'): void;
  imageAssets: readonly ImageAsset[];
  imageBusy: boolean;
  imageError: string | null;
  imageStorageError: boolean;
  onImageFiles(files: File[], target?: string): void;
  onRemoveImage(url: string): void;
  scope?: DiagnosticScope;
  onObservation?(observation: ScopedObservation): void;
}

function downloadFile(name: string, file: Blob): void {
  const url = URL.createObjectURL(file);
  Object.assign(globalThis.document.createElement('a'), { href: url, download: name }).click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const downloadText = (name: string, text: string, type: string) => downloadFile(name, new Blob([text], { type }));

function ExportRadio({ name, value, checked, disabled, initialFocus, label, hint, onSelect }: {
  name: string; value: string; checked: boolean; disabled?: boolean; initialFocus?: boolean;
  label: string; hint?: string; onSelect(): void;
}) {
  return (
    <label className={`export-option${checked ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}`}>
      <input type="radio" name={name} value={value} checked={checked} disabled={disabled}
        data-export-initial-focus={initialFocus || undefined} onChange={onSelect} />
      <span className="export-option-copy">
        <strong>{label}</strong>
        {hint && <span className="export-option-hint">{hint}</span>}
      </span>
    </label>
  );
}

export function ExportDialog({
  open, componentMode = 'default', source, baseName, document: compiledDocument, currentState,
  pending, compileError, compileOptions, dark, onClose, onDownloadMarkdown,
  imageAssets, imageBusy, imageError, imageStorageError, onImageFiles, onRemoveImage, scope, onObservation,
}: ExportDialogProps) {
  const copy = useCopy().exportDialog;
  const language = useLanguage();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const taskRef = useRef(0);
  const activeAttemptRef = useRef<ExportAttempt | null>(null);
  const titleId = useId();
  const summaryId = useId();
  const [format, setFormat] = useState<ExportFormat>('interactive');
  const isSourceFormat = format === 'rmd' || format === 'md';
  const mode: ShareableHtmlMode = format === 'interactive' ? 'interactive' : 'static';
  const [profile, setProfile] = useState<ShareableProfile>('full');
  const [downloaded, setDownloaded] = useState<ExportProfileResult | null>(null);
  const [baseline, setBaseline] = useState<BaselineChoice>('initial');
  const [assets, setAssets] = useState<AssetsStatus>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);

  const extensionRoute = open && documentUsesExtensionBundle(compiledDocument, componentMode);
  const documentReady = compiledDocument !== null && !pending;
  const dialogScope = useMemo(
    () => scope ?? createDiagnosticScope('export', baseName, source, localCompileOptionsKey(compileOptions)),
    [scope, baseName, source, compileOptions],
  );

  const cancelActiveExport = useCallback(() => {
    const attempt = activeAttemptRef.current;
    if (!attempt) return;
    activeAttemptRef.current = null;
    attempt.cancel();
  }, []);

  const restoreFocus = useCallback(() => {
    const target = previousFocus.current;
    previousFocus.current = null;
    if (target?.isConnected) target.focus();
  }, []);

  const requestClose = useCallback(() => {
    cancelActiveExport();
    taskRef.current += 1;
    onClose();
  }, [cancelActiveExport, onClose]);

  useEffect(() => {
    if (open) return;
    cancelActiveExport();
    taskRef.current += 1;
    setFormat('interactive');
    setProfile('full');
    setDownloaded(null);
    setBaseline('initial');
    setAssets({ status: 'loading' });
    setBusy(false);
    setBuildError(null);
  }, [open, cancelActiveExport]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!open) { if (dialog.open) dialog.close(); restoreFocus(); return; }
    previousFocus.current = globalThis.document.activeElement instanceof HTMLElement ? globalThis.document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-export-initial-focus]')?.focus();
  }, [open, restoreFocus]);

  useEffect(() => () => {
    cancelActiveExport();
    if (dialogRef.current?.open) dialogRef.current.close();
    restoreFocus();
  }, [cancelActiveExport, restoreFocus]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const operationId = createLocalTraceId();
    const observer = createScopedObserver({ scope: dialogScope, operationId, isCurrent: () => !cancelled, onObservation });
    setAssets({ status: 'loading' });
    prepareShareableHtmlAssets(mode, componentMode, { documentReady, usesExtensionBundle: extensionRoute })
      .then(prepared => { if (!cancelled) setAssets({ status: 'ready', version: prepared.version }); })
      .catch((error: unknown) => {
        if (cancelled) return;
        const diagnostic = exportFailureDiagnostic({ stage: 'assets' });
        emitLocalDiagnostic(observer, diagnostic);
        emitLocalTrace(observer, { type: 'export-error', traceId: operationId, timestamp: Date.now(), stage: 'assets', code: diagnostic.code });
        setAssets({ status: 'error', error: formatBuildError(error) });
      });
    return () => { cancelled = true; };
  }, [open, mode, componentMode, documentReady, extensionRoute, dialogScope, onObservation]);

  useEffect(() => { if (!currentState && baseline === 'current') setBaseline('initial'); }, [currentState, baseline]);

  const resolvedImages = useMemo(
    () => compiledDocument ? resolveDocumentImages(compiledDocument, imageAssets) : { references: [], missing: [], images: {} },
    [compiledDocument, imageAssets],
  );
  const publicNames = useMemo(
    () => compiledDocument ? Object.keys(compiledDocument.bindings).filter(name => !name.startsWith('@')).sort() : [],
    [compiledDocument],
  );
  const differences = useMemo(
    () => compiledDocument && currentState ? countParameterDifferences(compiledDocument.initialState, currentState, publicNames) : null,
    [compiledDocument, currentState, publicNames],
  );
  const effectiveBaseline: BaselineChoice = currentState && compiledDocument ? baseline : 'initial';
  const staticMacroState = format === 'static' && compiledDocument?.macroConfigKey
    && Object.keys(compiledDocument.bindings).some(name => name.startsWith('@'));
  const compileProblem = compiledDocument ? null
    : pending ? copy.compilePending : compileError ? copy.compileFailed(compileError) : copy.compileUnavailable;
  const parameterSummary = compiledDocument && publicNames.length > 0
    ? currentState
      ? differences === 0 ? copy.unchanged(publicNames.length) : copy.changed(differences ?? 0, publicNames.length)
      : copy.noCurrent
    : copy.noParameters;
  const imageSummary = resolvedImages.references.length === 0
    ? copy.imageNone
    : IMAGE_COPY[language].summary(resolvedImages.references.length - resolvedImages.missing.length, resolvedImages.references.length);
  const packageVersion = assets.status === 'ready' ? assets.version : null;
  const htmlDisabled = !compiledDocument || resolvedImages.missing.length > 0 || imageBusy || packageVersion === null || busy;
  const primaryDisabled = isSourceFormat ? busy : htmlDisabled;

  const handleExport = async () => {
    if (format === 'rmd' || format === 'md') {
      if (busy) return;
      cancelActiveExport();
      taskRef.current += 1;
      onDownloadMarkdown(format);
      onClose();
      return;
    }
    if (!compiledDocument || !packageVersion || htmlDisabled) return;
    const task = ++taskRef.current;
    const isCurrent = () => task === taskRef.current;
    setBusy(true);
    setBuildError(null);
    setDownloaded(null);
    const attempt = new ExportAttempt({ scope: dialogScope, isCurrent, onObservation });
    activeAttemptRef.current = attempt;
    let state: LocalStateFile | undefined;
    try {
      const values = effectiveBaseline === 'current' && currentState ? currentState : compiledDocument.initialState;
      state = createLocalStateFile(compiledDocument, values, { name: DEMO_GENERATOR_NAME, version: packageVersion });
      const macroState = mode === 'interactive' && effectiveBaseline === 'current' && compiledDocument.macroConfigKey
        ? createLocalMacroStateFile(compiledDocument, values)
        : undefined;
      const result = await buildShareableHtml({
        source, state, macroState, mode, profile: format === 'pdf' ? 'full' : profile,
        locale: language, colorScheme: dark ? 'dark' : 'light',
        compileOptions: { ...compileOptions, observer: attempt.observer },
        componentMode, imageAssets, onStage: next => { attempt.setStage(next); },
      });
      if (!isCurrent()) return;
      if (format === 'pdf') {
        attempt.setStage('pdf');
        if (import.meta.env.DEV) {
          const pdf = await createDemoPdf(result.html);
          if (!isCurrent()) return;
          attempt.setStage('download');
          downloadFile(`${baseName}.pdf`, pdf);
          attempt.succeed('ok');
        } else {
          await printStaticHtml(result.html, isCurrent);
          if (!isCurrent()) return;
          attempt.succeed('printed');
        }
      } else {
        attempt.setStage('download');
        const isSimplified = result.resolvedProfile?.profile === 'simplify';
        downloadText(`${baseName}${isSimplified ? '-simplify' : ''}.html`, result.html, 'text/html;charset=utf-8');
        attempt.succeed('ok');
        if (profile === 'simplify' && result.resolvedProfile) {
          setDownloaded(result.resolvedProfile);
          return; // Show which resources the downloaded file actually needs.
        }
      }
      onClose();
    } catch (error) {
      if (!isCurrent()) return;
      const diagnostic = exportFailureDiagnostic({ stage: attempt.stage, format: format === 'pdf' ? 'pdf' : 'html', mode });
      const diagnostics = error instanceof ShareableHtmlBuildError ? [diagnostic, ...error.diagnostics] : [diagnostic];
      attempt.fail(diagnostic.code, diagnostics);
      let message = formatBuildError(error);
      if (staticMacroState && effectiveBaseline === 'current' && currentState && state
        && diagnostics.some(item => item.messageKey === 'local.runtime.value.range-order')) {
        try {
          if (resolveLocalState(compiledDocument, state, { macroState: createLocalMacroStateFile(compiledDocument, currentState) }).ok) {
            message += ` ${copy.staticMacroRangeRecovery}`;
          }
        } catch { /* Keep the original error if snapshot capture fails. */ }
      }
      setBuildError(message);
    } finally {
      if (activeAttemptRef.current === attempt) activeAttemptRef.current = null;
      if (isCurrent()) setBusy(false);
    }
  };

  const handleState = () => {
    if (!compiledDocument || !currentState || !packageVersion || busy) return;
    setBuildError(null);
    try {
      const file = createLocalStateFile(compiledDocument, currentState, { name: DEMO_GENERATOR_NAME, version: packageVersion });
      downloadText(`${baseName}.state.json`, `${serializeLocalState(file)}\n`, 'application/json;charset=utf-8');
    } catch (error) {
      setBuildError(formatBuildError(error));
    }
  };

  const formatOptions: { value: ExportFormat; label: string; initialFocus?: boolean }[] = [
    { value: 'interactive', label: copy.interactive, initialFocus: true },
    { value: 'static', label: copy.static },
    { value: 'pdf', label: copy.pdf },
    { value: 'rmd', label: copy.rmd },
    { value: 'md', label: copy.md },
  ];

  const primaryLabel = busy
    ? copy.preparing
    : format === 'rmd'
      ? copy.exportRmd
      : format === 'md'
        ? copy.exportMarkdown
        : format === 'pdf'
          ? (import.meta.env.DEV ? copy.exportPdf : copy.printPdf)
          : copy.exportHtml;

  return (
    <dialog ref={dialogRef} className="export-dialog" aria-labelledby={titleId} aria-busy={busy}
      onCancel={e => { e.preventDefault(); requestClose(); }}
      onClick={e => { if (e.target === dialogRef.current) requestClose(); }}>
      <header className="export-dialog-head">
        <div><h2 id={titleId}>{copy.title}</h2></div>
        <button type="button" className="export-dialog-close" aria-label={copy.close} onClick={requestClose}>
          <span aria-hidden="true">×</span>
        </button>
      </header>

      <div className="export-dialog-body">
        <fieldset className="export-fieldset" disabled={busy}>
          <legend>{copy.formatLegend}</legend>
          <div className="export-options-grid">
            {formatOptions.map(opt => (
              <ExportRadio key={opt.value} name={`${titleId}-format`} value={opt.value}
                checked={format === opt.value} initialFocus={opt.initialFocus}
                label={opt.label} onSelect={() => { setFormat(opt.value); setDownloaded(null); }} />
            ))}
          </div>
        </fieldset>

        {format === 'pdf' && <p className="export-status export-pdf-hint">{import.meta.env.DEV ? copy.pdfDownloadHint : copy.pdfPrintHint}</p>}

        {!isSourceFormat && format !== 'pdf' && <fieldset className="export-fieldset" disabled={busy}>
          <legend>{copy.resourcesLegend}</legend>
          <div className="export-options-grid">
            <ExportRadio name={`${titleId}-profile`} value="full" checked={profile === 'full'}
              label={copy.profileFull} onSelect={() => { setProfile('full'); setDownloaded(null); }} />
            <ExportRadio name={`${titleId}-profile`} value="simplify" checked={profile === 'simplify'}
              disabled={!supportsExportProfiles} label={copy.profileSimplify}
              hint={supportsExportProfiles ? undefined : copy.profileUnavailable}
              onSelect={() => { setProfile('simplify'); setDownloaded(null); }} />
          </div>
        </fieldset>}

        {!isSourceFormat && <fieldset className="export-fieldset" disabled={busy}>
          <legend>{copy.stateLegend}</legend>
          <div className="export-options-grid">
            <ExportRadio name={`${titleId}-baseline`} value="initial" checked={effectiveBaseline === 'initial'}
              label={copy.authorInitial} onSelect={() => setBaseline('initial')} />
            <ExportRadio name={`${titleId}-baseline`} value="current" checked={effectiveBaseline === 'current'}
              disabled={!currentState} label={copy.currentPreview}
              hint={!currentState ? copy.currentUnavailable : staticMacroState ? copy.staticMacroState : undefined}
              onSelect={() => setBaseline('current')} />
          </div>
        </fieldset>}

        {!isSourceFormat && <section className="export-summary" aria-labelledby={summaryId}>
          <h3 id={summaryId}>{copy.summaryLegend}</h3>
          <dl className="export-summary-list">
            <div className="export-summary-row"><dt>{copy.summaryParameters}</dt><dd>{parameterSummary}</dd></div>
            <div className="export-summary-row"><dt>{copy.summaryImages}</dt><dd>{imageSummary}</dd></div>
          </dl>
        </section>}

        {!isSourceFormat && (resolvedImages.references.length > 0 || imageAssets.length > 0) && (
          <ImageAssetsPanel assets={imageAssets} references={resolvedImages.references}
            busy={busy || imageBusy} error={imageError} storageError={imageStorageError}
            onFiles={onImageFiles} onRemove={onRemoveImage} allowInsert={false} />
        )}

        {!isSourceFormat && compileProblem && <p className="export-status is-error" role="alert">{compileProblem}</p>}
        {!isSourceFormat && assets.status === 'loading' && <p className="export-status" role="status">{copy.assetsLoading}</p>}
        {!isSourceFormat && assets.status === 'error' && <p className="export-status is-error" role="alert">{copy.assetsFailed(assets.error)}</p>}
        {buildError && <p className="export-status is-error" role="alert">{copy.buildFailed(buildError)}</p>}
        {downloaded && <div className="export-status" role="status" data-export-delivery={downloaded.profile}>
          {downloaded.profile === 'full' ? copy.exportedFallback
            : downloaded.requiresNetwork ? copy.exportedCdn : copy.exportedInline}
          {(downloaded.reason || downloaded.note) && <details>
            <summary>{downloaded.reason ? copy.fallbackDetails : copy.resourceDetails}</summary>
            <span lang="en">{downloaded.reason ?? downloaded.note}</span>
          </details>}
        </div>}
      </div>

      <footer className="export-dialog-actions">
        <div className="export-secondary-actions">
          <button type="button" className="button button-quiet export-state" onClick={handleState}
            disabled={busy || !compiledDocument || !currentState || !packageVersion}
            title={currentState ? copy.exportStateHint : copy.exportStateUnavailable}>
            {copy.exportState}
          </button>
        </div>
        <div className="export-action-group">
          <button type="button" className="button button-secondary" onClick={requestClose}>{copy.cancel}</button>
          <button type="button" className="button button-primary" onClick={handleExport} disabled={primaryDisabled}>
            {primaryLabel}
          </button>
        </div>
      </footer>
    </dialog>
  );
}
