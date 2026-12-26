import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import {
  LocalCompileScheduler, formatLocalDiagnostic,
  type Diagnostic, type LocalCompileOptions, type LocalCompileWorker,
} from '@rhemlet/engine';
import { LocalReactiveDocument } from '@rhemlet/engine/react';
import { useCopy, useLanguage } from '../ui/i18n';
import { dedupeDiagnostics } from '../compilation/diagnostics';
import {
  FakeStreamController, STREAM_SOURCE, STREAM_SPEED_SLIDER_MAX,
  sliderPositionToTps, tpsToSliderPosition, type StreamStatus,
} from './fake-stream';
import './streaming-sample.css';

function createStreamWorker(): LocalCompileWorker {
  if (typeof Worker === 'undefined') throw new Error('This browser does not support Web Workers');
  return new Worker(new URL('../compilation/local-compile-worker.ts', import.meta.url), { type: 'module' });
}

function DiagnosticItems({ diagnostics, testId }: { diagnostics: readonly Diagnostic[]; testId: string }) {
  const language = useLanguage();
  const labels = useCopy().editor;
  return (
    <ul className="diagnostic-list streaming-diagnostic-list" data-testid={testId}>
      {diagnostics.map((d, index) => {
        const isWarn = d.severity === 'warning';
        return (
          <li key={`${d.code}-${d.range?.start ?? 0}-${index}`}>
            <div className={`diagnostic-item streaming-diagnostic-item${isWarn ? ' is-warning' : ''}`}>
              <span className={`diag-severity diag-${isWarn ? 'warning' : 'error'}`}>{isWarn ? labels.warning : labels.error}</span>
              <span className="diag-message">{formatLocalDiagnostic(d, language)}</span>
              <span className="diag-position">{d.line}:{d.column}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Deterministic token-paced streaming sample isolated from Playground editor state. */
export function StreamingSample({ strict, colorScheme }: { strict: boolean; colorScheme: 'light' | 'dark' }) {
  const copy = useCopy().streaming;
  const language = useLanguage();
  const compileOptions: LocalCompileOptions = { markdownBreaks: true, strict };
  const [renderDiagnostics, setRenderDiagnostics] = useState<{
    generation: number; source: string; final: boolean; items: Diagnostic[];
  }>();
  const schedulerRef = useRef<LocalCompileScheduler | null>(null);
  const controllerRef = useRef<FakeStreamController | null>(null);
  const sourceRef = useRef<HTMLTextAreaElement | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);

  const createScheduler = (generation: number) => {
    schedulerRef.current?.dispose();
    const current = controllerRef.current;
    schedulerRef.current = new LocalCompileScheduler({
      createWorker: createStreamWorker,
      delay: 60,
      onResult: o => current?.applyOutcome({ source: o.source, sourcePhase: o.sourcePhase, result: o.result, duration: o.duration }, generation),
    });
  };
  const [controller] = useState(() => (controllerRef.current = new FakeStreamController({
    strict, source: STREAM_SOURCE,
    submit: (source, phase) => schedulerRef.current?.schedule(source, compileOptions, undefined, phase),
    resetTransport: createScheduler,
  })));
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  useEffect(() => {
    createScheduler(controller.getSnapshot().generation);
    return () => { schedulerRef.current?.dispose(); schedulerRef.current = null; controller.dispose(); };
  }, [controller]);

  useEffect(() => {
    const src = sourceRef.current;
    const prev = previewRef.current;
    if (!src || !prev) return;
    const toEnd = state.running || state.status === 'finalizing';
    if (!toEnd && state.status !== 'done' && state.status !== 'failed') return;
    src.scrollTop = toEnd ? src.scrollHeight : 0;
    prev.scrollTop = toEnd ? prev.scrollHeight : 0;
  }, [state.source, state.status]);

  const statusLabels: Record<StreamStatus, string> = {
    idle: copy.statusIdle, draft: copy.statusDraft, streaming: copy.statusStreaming,
    finalizing: copy.statusFinalizing, done: copy.statusDone, failed: copy.statusFailed, cancelled: copy.statusCancelled,
  };
  const finished = state.status === 'done' || state.status === 'failed';
  const final = state.status === 'done';
  const snapshotDiagnostics = dedupeDiagnostics([
    ...(finished ? state.finalDiagnostics : state.streamingDiagnostics),
    ...(renderDiagnostics?.generation === state.generation && renderDiagnostics.source === state.source
      && renderDiagnostics.final === final ? renderDiagnostics.items : []),
  ]);
  const chipState = final ? ''
    : state.status === 'cancelled' || state.status === 'failed' || state.snapshotStatus === 'failed' ? ' is-error' : ' is-pending';
  const speedPosition = tpsToSliderPosition(state.speedTps);
  const diagnosticPanels = [
    ['streaming-transient-heading', copy.transientHeading, state.transient, 'streaming-transient'],
    ['streaming-diagnostics-heading', finished ? copy.finalHeading : copy.diagnosticsHeading, snapshotDiagnostics, 'streaming-final'],
  ] as const;

  return (
    <section className="streaming-view" aria-label={copy.region}>
      <header className="streaming-toolbar">
        <div className="streaming-controls" role="group" aria-label={copy.controls}>
          <button type="button" className="button button-primary" onClick={controller.start}
            disabled={state.running || !state.targetSource} data-testid="streaming-start">{copy.start}</button>
          <button type="button" className="button" onClick={controller.cancel}
            disabled={!state.running} data-testid="streaming-cancel">{copy.cancel}</button>
          <button type="button" className="button" onClick={controller.restoreExample}
            data-testid="streaming-restore">{copy.restore}</button>
          {state.mode === 'custom' && (
            <button type="button" className="button" onClick={controller.finalizeSource}
              disabled={state.running || !state.targetSource || state.status === 'finalizing' || final}
              data-testid="streaming-finalize">{copy.finalize}</button>
          )}
        </div>
        <label className="streaming-speed"
          style={{ '--streaming-speed-progress': `${(speedPosition / STREAM_SPEED_SLIDER_MAX) * 100}%` } as CSSProperties}>
          <span className="streaming-speed-label">{copy.speedLabel}</span>
          <input type="range" min={0} max={STREAM_SPEED_SLIDER_MAX} step={1} value={speedPosition}
            onChange={e => controller.setSpeed(sliderPositionToTps(Number(e.target.value)))} data-testid="streaming-speed" />
          <output data-testid="streaming-speed-value">{copy.speedValue(state.speedTps)}</output>
        </label>
        <div className="streaming-toolbar-meta">
          <span className={`status-chip streaming-status${chipState}`} role="status" aria-live="polite"
            aria-label={`${copy.statusLabel}: ${statusLabels[state.status]}`} data-testid="streaming-status">
            <span className="streaming-status-dot" aria-hidden="true" />
            {statusLabels[state.status]}
          </span>
          <ul className="streaming-meta"><li>{copy.progress(state.revealedTokens, state.totalTokens)}</li></ul>
        </div>
      </header>

      <div className="streaming-grid">
        <article className="streaming-panel" aria-labelledby="streaming-source-heading">
          <header className="streaming-panel-head"><h3 id="streaming-source-heading">{copy.sourceHeading}</h3></header>
          <textarea ref={sourceRef} className="streaming-source" value={state.running ? state.source : state.targetSource}
            spellCheck={false} readOnly={state.running} aria-label={copy.sourceHeading}
            onChange={e => controller.editSource(e.target.value)} data-testid="streaming-source" />
        </article>
        <article className="streaming-panel" aria-labelledby="streaming-preview-heading">
          <header className="streaming-panel-head"><h3 id="streaming-preview-heading">{copy.previewHeading}</h3></header>
          <div ref={previewRef} className="streaming-preview" data-testid="streaming-preview" aria-busy={state.running}>
            {state.source && (
              <LocalReactiveDocument key={`stream-generation-${state.generation}`} source={state.source}
                sourcePhase={final ? 'final' : 'streaming'} colorScheme={colorScheme} compileOptions={compileOptions}
                onDiagnostics={items => setRenderDiagnostics({ generation: state.generation, source: state.source, final, items })}
                locale={language} />
            )}
          </div>
        </article>
      </div>

      <div className="streaming-diagnostics">
        {diagnosticPanels.map(([headingId, heading, items, testId]) => (
          <section key={testId} className="streaming-panel" aria-labelledby={headingId}>
            <header className="streaming-panel-head">
              <h3 id={headingId}>{heading}</h3>
              <span className="streaming-panel-meta">{items.length ? copy.count(items.length) : copy.none}</span>
            </header>
            <DiagnosticItems diagnostics={items} testId={testId} />
          </section>
        ))}
      </div>
    </section>
  );
}
