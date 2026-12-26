import type { Diagnostic, LocalDocument } from '@rhemlet/engine';
import type { LocalObserver, LocalTraceEvent } from '@rhemlet/engine/observability';
import { dedupeDiagnostics } from './diagnostics';

export type DiagnosticOrigin = 'compile' | 'export';

/** Identity of one compilation generation (display name is excluded). */
export interface DiagnosticScope {
  readonly documentKey: string;
  readonly documentName: string;
  readonly sourceDigest: string;
  readonly sourceLength: number;
  readonly compileKey: string;
}

interface ScopedEntry { readonly scope: DiagnosticScope; readonly origin: DiagnosticOrigin; readonly operationId?: string; }
export interface ScopedDiagnostic extends ScopedEntry { readonly diagnostic: Diagnostic; }
export interface ScopedTraceEvent extends ScopedEntry { readonly event: LocalTraceEvent; }
export type ScopedObservation = ({ readonly kind: 'diagnostic' } & ScopedDiagnostic) | ({ readonly kind: 'event' } & ScopedTraceEvent);

/** One UTF-16 scan computing both 32-bit FNV lanes. */
export function digestSource(source: string): string {
  let high = 0x811c9dc5 | 0;
  let low = 0x9e3779b9 | 0;
  for (let i = 0; i < source.length; i++) {
    const unit = source.charCodeAt(i);
    high = Math.imul(high ^ unit, 0x01000193);
    low = Math.imul(low ^ unit, 0x01000193);
  }
  return (high >>> 0).toString(16).padStart(8, '0') + (low >>> 0).toString(16).padStart(8, '0');
}

export const createDiagnosticScope = (
  documentKey: string, documentName: string, source: string, compileKey: string,
): DiagnosticScope => ({ documentKey, documentName, sourceDigest: digestSource(source), sourceLength: source.length, compileKey });

export const sameDiagnosticScope = (left: DiagnosticScope, right: DiagnosticScope): boolean =>
  left.documentKey === right.documentKey && left.sourceDigest === right.sourceDigest
  && left.sourceLength === right.sourceLength && left.compileKey === right.compileKey;

export const scopeLabel = (scope: DiagnosticScope): string =>
  `${scope.documentName} · ${scope.sourceDigest.slice(0, 8)} · ${digestSource(scope.compileKey).slice(0, 4)}`;

const MAX_DIAGNOSTICS = 100;
const MAX_EVENTS = 50;
const MAX_TRACE_SCOPES = 512;
const WORKER_FAILURES = new Set<LocalTraceEvent['type']>(['worker-error', 'worker-timeout', 'worker-stale-response']);

interface DiagnosticJournalSnapshot {
  readonly preview?: { document: LocalDocument; duration: number };
  readonly diagnostics: readonly ScopedDiagnostic[];
  readonly events: readonly ScopedTraceEvent[];
}

/** Bounded, generation-scoped history of compile events and export observations. */
export class DiagnosticJournal {
  private scope: DiagnosticScope;
  private pendingScope: DiagnosticScope | null = null;
  private readonly traceScopes = new Map<string, DiagnosticScope>();
  private readonly listeners = new Set<() => void>();
  private snapshot: DiagnosticJournalSnapshot | null = null;
  private preview: DiagnosticJournalSnapshot['preview'];
  readonly diagnostics: ScopedDiagnostic[] = [];
  readonly events: ScopedTraceEvent[] = [];

  constructor(scope: DiagnosticScope) { this.scope = scope; }

  recordPreviewCommit = (document: LocalDocument, duration: number) => {
    this.preview = { document, duration };
    this.publishChange();
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getSnapshot = (): DiagnosticJournalSnapshot =>
    (this.snapshot ??= { preview: this.preview, diagnostics: [...this.diagnostics], events: [...this.events] });

  setScope(scope: DiagnosticScope): void {
    if (!sameDiagnosticScope(this.scope, scope)) this.pendingScope = null;
    this.scope = scope;
  }

  recordCompileEvent(event: LocalTraceEvent): void {
    let scope = this.traceScopes.get(event.traceId);
    if (!scope) {
      scope = this.scope;
      this.traceScopes.set(event.traceId, scope);
      if (this.traceScopes.size > MAX_TRACE_SCOPES) {
        const oldest = this.traceScopes.keys().next();
        if (!oldest.done) this.traceScopes.delete(oldest.value);
      }
    }
    if (WORKER_FAILURES.has(event.type)) this.pendingScope = scope;
    this.push(this.events, { scope, origin: 'compile', event }, MAX_EVENTS);
  }

  recordCompileDiagnostic(diagnostic: Diagnostic): void {
    const scope = this.pendingScope ?? this.scope;
    this.pendingScope = null;
    this.push(this.diagnostics, { scope, origin: 'compile', diagnostic }, MAX_DIAGNOSTICS);
  }

  record(observation: ScopedObservation): void {
    const base: ScopedEntry = {
      scope: observation.scope, origin: observation.origin,
      ...(observation.operationId === undefined ? {} : { operationId: observation.operationId }),
    };
    if (observation.kind === 'diagnostic') this.push(this.diagnostics, { ...base, diagnostic: observation.diagnostic }, MAX_DIAGNOSTICS);
    else this.push(this.events, { ...base, event: observation.event }, MAX_EVENTS);
  }

  private push<T>(entries: T[], entry: T, max: number): void {
    entries.push(entry);
    if (entries.length > max) entries.splice(0, entries.length - max);
    this.publishChange();
  }

  private publishChange(): void {
    this.snapshot = null;
    for (const listener of this.listeners) listener();
  }
}

const SEVERITY_WEIGHT: Record<Diagnostic['severity'], number> = { warning: 1, error: 2 };

/** Order diagnostics for the report cap: higher severity first, then export failures, then recorded order. */
export function orderReportDiagnostics(current: readonly Diagnostic[], exportDiagnostics: readonly Diagnostic[] = []): Diagnostic[] {
  const entries = [
    ...exportDiagnostics.map(diagnostic => ({ diagnostic, exportGroup: 1 })),
    ...current.map(diagnostic => ({ diagnostic, exportGroup: 0 })),
  ];
  entries.sort((l, r) => SEVERITY_WEIGHT[r.diagnostic.severity] - SEVERITY_WEIGHT[l.diagnostic.severity] || r.exportGroup - l.exportGroup);
  return dedupeDiagnostics(entries.map(e => e.diagnostic));
}

/** Return the trace id of the latest export failure, or null when cleared by a newer attempt. */
export function latestExportFailureId(scope: DiagnosticScope, events: readonly ScopedTraceEvent[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const entry = events[i];
    if (entry.origin !== 'export' || !sameDiagnosticScope(entry.scope, scope)) continue;
    if (entry.event.type === 'export-error') return entry.event.traceId;
    if (entry.event.type === 'export-end' || entry.event.type === 'export-cancel' || entry.event.type === 'export-start') return null;
  }
  return null;
}

export interface ReportSelectionInput {
  readonly scope: DiagnosticScope;
  readonly current: readonly Diagnostic[];
  readonly diagnostics: readonly ScopedDiagnostic[];
  readonly events: readonly ScopedTraceEvent[];
}

export interface ReportObservationSelection {
  readonly diagnostics: Diagnostic[];
  readonly events: LocalTraceEvent[];
}

export function selectReportObservations(input: ReportSelectionInput): ReportObservationSelection {
  const failureId = latestExportFailureId(input.scope, input.events);
  const compiled: Diagnostic[] = [];
  const exported: Diagnostic[] = [];
  for (const entry of input.diagnostics) {
    if (!sameDiagnosticScope(entry.scope, input.scope)) continue;
    if (entry.origin === 'compile') compiled.push(entry.diagnostic);
    else if (failureId !== null && entry.operationId === failureId) exported.push(entry.diagnostic);
  }
  return {
    diagnostics: orderReportDiagnostics([...input.current, ...compiled], exported),
    events: input.events.filter(e => sameDiagnosticScope(e.scope, input.scope)).map(e => e.event),
  };
}

export interface ScopedObserverOptions {
  readonly scope: DiagnosticScope;
  readonly origin?: DiagnosticOrigin;
  readonly operationId?: string;
  readonly isCurrent?: () => boolean;
  readonly onObservation?: (observation: ScopedObservation) => void;
}

export function createScopedObserver(options: ScopedObserverOptions): LocalObserver {
  const base: ScopedEntry = { scope: options.scope, origin: options.origin ?? 'export', operationId: options.operationId };
  const isCurrent = options.isCurrent ?? (() => true);
  const emit = (observation: ScopedObservation) => { if (isCurrent()) options.onObservation?.(observation); };
  return {
    onDiagnostic: diagnostic => emit({ kind: 'diagnostic', ...base, diagnostic }),
    onTrace: event => emit({ kind: 'event', ...base, event }),
  };
}
