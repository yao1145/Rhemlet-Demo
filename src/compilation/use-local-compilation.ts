import { createElement, useCallback, useLayoutEffect, useMemo, useRef, useState, type EffectCallback, type ReactElement } from 'react';
import { LocalCompileScheduler, localCompileOptionsKey, localWorkerOptionsKey } from '@rhemlet/engine/worker-client';
import type {
  LocalCompileEditHint,
  LocalCompileMode,
  LocalCompileOptions,
  LocalCompileOutcome,
  LocalCompileResult,
} from '@rhemlet/engine';
import type { LocalObserver } from '@rhemlet/engine/observability';
import { listenForCodeHints } from './code-hints';
import { createEditorAnalysisChannel, type EditorAnalysisEnvelope } from './editor-analysis';
import { RECENT_DOCUMENTS } from './recent-documents';
import { createCompileWorker, type CompilerBackend } from './worker-boot';

export type LocalCompiledDocument = Extract<LocalCompileResult, { ok: true }>['document'];

// Child layout effects run before parent/siblings so Worker dispatch overlaps editor measurement.
function CompileEffects({ publish, connect, send }: {
  publish: EffectCallback; connect: EffectCallback; send: EffectCallback;
}) {
  useLayoutEffect(publish, [publish]);
  useLayoutEffect(connect, [connect]);
  useLayoutEffect(send, [send]);
  return null;
}

export interface LocalCompilation {
  dispatch: ReactElement;
  sourceRevision: number;
  analysis: EditorAnalysisEnvelope | null;
  analysisChannel: ReturnType<typeof createEditorAnalysisChannel>;
  analysisScope: Omit<EditorAnalysisEnvelope, 'analysis'> | null;
  result: LocalCompileResult | null;
  duration: number;
  cached: boolean;
  roundTripMs?: number;
  previewDocument: LocalCompiledDocument | null;
  pending: boolean;
  mode: LocalCompileMode;
  backend?: CompilerBackend;
  route?: string;
  precompiled: boolean;
  fallbackReason?: string;
  failure: string | null;
}

interface CompilationScope {
  documentKey: string;
  previewKey: string;
  workerOptionsKey: string;
  backend: CompilerBackend;
}

interface CompilationRequest {
  revision: number;
  active: boolean;
  scope: CompilationScope;
  source: string;
  includeAuthorAnalysis: boolean;
  optionsKey: string;
}

interface PublishedCompilation {
  request: CompilationRequest;
  outcome: LocalCompileOutcome;
  preview: LocalCompiledDocument | null;
}

const mostRecent = (entries: PublishedCompilation[], entry: PublishedCompilation) => {
  const key = entry.request.scope.documentKey;
  return [entry, ...entries.filter(item => item.request.scope.documentKey !== key)].slice(0, RECENT_DOCUMENTS);
};

const toAnalysis = (req: CompilationRequest, outcome: LocalCompileOutcome): EditorAnalysisEnvelope | null =>
  req.includeAuthorAnalysis && outcome.analysis
    ? { source: req.source, optionsKey: req.optionsKey, analysis: outcome.analysis, documentKey: req.scope.documentKey, revision: req.revision }
    : null;

const recordProbe = (source: string, outcome: LocalCompileOutcome) => {
  if (import.meta.env.VITE_PREVIEW_PROBE === '1') {
    window.__rhmPreviewProbe?.('accepted', source, outcome.metrics);
  }
};

interface LocalCompilationOptions {
  editSerial?: number;
  active: boolean;
  backend: CompilerBackend;
  documentKey: string;
  source: string | null;
  options?: LocalCompileOptions;
  includeAuthorAnalysis?: boolean;
  editHint?: LocalCompileEditHint;
  observer?: LocalObserver;
}

export function useLocalCompilation({
  editSerial, active, backend, documentKey, source, options, includeAuthorAnalysis = false, editHint, observer,
}: LocalCompilationOptions): LocalCompilation {
  const { optionsKey, workerOptionsKey, previewKey } = useMemo(() => ({
    optionsKey: localCompileOptionsKey(options),
    workerOptionsKey: localWorkerOptionsKey(options),
    previewKey: localWorkerOptionsKey({
      ...options, enableCss: undefined, enableJavaScript: undefined, enableExtendedHtml: undefined,
    }),
  }), [options]);
  const sourceReady = source !== null;
  const scope = useMemo<CompilationScope | null>(
    () => sourceReady ? { documentKey, previewKey, workerOptionsKey, backend } : null,
    [sourceReady, documentKey, previewKey, workerOptionsKey, backend],
  );
  const committedRevision = useRef(0);
  const sourceRevision = useMemo(() => committedRevision.current + 1, [scope, source, editSerial]);
  useLayoutEffect(() => { committedRevision.current = sourceRevision; }, [sourceRevision]);
  const request = useMemo<CompilationRequest | null>(
    () => scope && source !== null ? { scope, source, includeAuthorAnalysis, optionsKey, active, revision: sourceRevision } : null,
    [scope, source, includeAuthorAnalysis, optionsKey, active, sourceRevision],
  );
  const [analysisChannel] = useState(createEditorAnalysisChannel);
  const recentRef = useRef<PublishedCompilation[]>([]);
  const entry = recentRef.current.find(item => item.request.scope.documentKey === documentKey);
  const previousScope = entry?.request.scope;
  const matches = request && entry && previousScope?.backend === backend
    && previousScope.workerOptionsKey === workerOptionsKey
    && entry.request.includeAuthorAnalysis === includeAuthorAnalysis
    && entry.request.source === source
    && (entry.outcome.result.ok || previousScope === scope && entry.request.revision === sourceRevision);
  const [live, setLive] = useState<{ request: CompilationRequest; outcome: LocalCompileOutcome } | null>(null);
  const publishedPreview = useRef<typeof live>(null);
  const outcome = matches ? entry.outcome : live?.request === request ? live.outcome : null;
  const [transport, setTransport] = useState<{ mode: LocalCompileMode; failure: string | null }>({ mode: 'worker', failure: null });
  const currentRequest = useRef<CompilationRequest | null>(null);
  const scheduledRequest = useRef<CompilationRequest | null>(null);
  const observerRef = useRef(observer);
  const schedulerRef = useRef<LocalCompileScheduler | null>(null);

  const publish = useCallback(() => {
    observerRef.current = observer;
    currentRequest.current = request;
    const scheduled = scheduledRequest.current;
    if (scheduled && (scheduled.scope !== scope || (!request?.active && scheduled.source !== source))) {
      scheduledRequest.current = null;
      schedulerRef.current?.cancel();
    }
  }, [scope, request, source, observer]);

  // Keep the Worker and its edit baseline alive across route changes until backend changes or unmount.
  const connect = useCallback(() => {
    setTransport(prev => prev.mode === 'worker' ? prev : { mode: 'worker', failure: null });
    const accepted = (out: LocalCompileOutcome) => {
      const req = currentRequest.current;
      const sched = scheduledRequest.current;
      if (!req || !sched || req.scope !== sched.scope || req.revision !== sched.revision
        || req.includeAuthorAnalysis !== sched.includeAuthorAnalysis
        || req.scope.documentKey !== out.documentId || req.source !== out.source) return;
      return req;
    };
    const scheduler = new LocalCompileScheduler({
      backend,
      createWorker: () => {
        const worker = createCompileWorker(backend);
        if (backend === 'v3') listenForCodeHints(worker);
        return worker;
      },
      shareResults: true,
      delay: 20,
      observer: {
        get onTrace() { return observerRef.current?.onTrace; },
        get onDiagnostic() { return observerRef.current?.onDiagnostic; },
      },
      onPreview: out => {
        const req = accepted(out);
        if (!req) return;
        recordProbe(req.source, out);
        setLive(publishedPreview.current = { request: req, outcome: out });
      },
      onResult: out => {
        const req = accepted(out);
        if (!req) return;
        recordProbe(req.source, out);
        const entries = recentRef.current;
        const last = entries.find(item => item.request.scope.documentKey === req.scope.documentKey);
        const compatible = last?.request.scope.previewKey === req.scope.previewKey && last.request.scope.backend === req.scope.backend;
        const preview = out.result.ok ? out.result.document : compatible ? last.preview : null;
        recentRef.current = mostRecent(entries, { request: req, outcome: out, preview });
        const early = publishedPreview.current;
        publishedPreview.current = null;
        if (early?.request === req && early.outcome.result === out.result) {
          analysisChannel.publish(toAnalysis(req, out));
        } else {
          setLive({ request: req, outcome: out });
        }
      },
      onModeChange: (mode, detail) => setTransport({ mode, failure: detail ?? null }),
    });
    schedulerRef.current = scheduler;
    return () => {
      schedulerRef.current = null;
      scheduledRequest.current = null;
      publishedPreview.current = null;
      scheduler.dispose();
    };
  }, [backend, analysisChannel]);

  const send = useCallback(() => {
    const scheduler = schedulerRef.current;
    if (!scheduler || !request?.active) return;
    if (matches) {
      if (scheduledRequest.current && scheduledRequest.current.revision !== request.revision) {
        scheduler.cancel();
        scheduledRequest.current = null;
      }
      const entries = recentRef.current;
      if (entry !== entries[0] && entries.includes(entry)) recentRef.current = mostRecent(entries, entry);
      return;
    }
    const previous = scheduledRequest.current;
    const analysisChanged = previous?.includeAuthorAnalysis !== request.includeAuthorAnalysis;
    if (previous?.scope === request.scope && previous.source === request.source && !analysisChanged) {
      if (previous.revision === request.revision) return;
      scheduler.cancel();
    }
    scheduledRequest.current = request;
    scheduler.schedule(request.source, options, editHint, undefined, {
      documentId: request.scope.documentKey,
      immediate: transport.mode === 'worker' || previous?.scope !== request.scope || analysisChanged,
      includeAuthorAnalysis: request.includeAuthorAnalysis,
    });
  }, [request, options, editHint, transport.mode, matches, entry]);

  const previousPreview = active && scope && previousScope?.backend === backend
    && previousScope.previewKey === previewKey ? entry?.preview ?? null : null;
  const work = outcome?.metrics?.worker ?? outcome?.metrics?.main;
  return {
    dispatch: createElement(CompileEffects, { publish, connect, send }),
    sourceRevision,
    analysis: request && outcome ? toAnalysis(request, outcome) : null,
    analysisChannel,
    analysisScope: includeAuthorAnalysis && source !== null
      ? { source, documentKey, revision: sourceRevision, optionsKey } : null,
    result: outcome?.result ?? null,
    duration: outcome?.duration ?? 0,
    cached: Boolean(matches && entry.request !== request),
    roundTripMs: outcome?.metrics?.roundTripMs,
    backend: work?.backend,
    route: work?.route,
    precompiled: outcome?.metrics?.worker?.precompiledMs !== undefined,
    fallbackReason: work?.fallbackReason,
    previewDocument: active && outcome?.result.ok ? outcome.result.document : previousPreview,
    pending: active && outcome === null,
    ...transport,
  };
}
