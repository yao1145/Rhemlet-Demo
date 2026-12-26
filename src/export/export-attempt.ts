import type { Diagnostic } from '@rhemlet/engine';
import {
  createLocalObservabilityDiagnostic, createLocalTraceId, emitLocalDiagnostic, emitLocalTrace,
  type LocalObserver, type LocalTraceEvent,
} from '@rhemlet/engine/observability';
import { createScopedObserver, type DiagnosticScope, type ScopedObservation } from '../compilation/diagnostic-scope';

/** Non-recoverable wrapper diagnostic closing a failed export operation. */
export const exportFailureDiagnostic = (details: NonNullable<Diagnostic['details']>): Diagnostic => ({
  ...createLocalObservabilityDiagnostic('local.export.failure', details),
  recoverable: false,
});

/** Stages the engine report keeps for export trace events. */
export const EXPORT_STAGES = ['compile', 'assets', 'bundle', 'render', 'download', 'pdf'] as const;
export type ExportStage = (typeof EXPORT_STAGES)[number];

/** Terminal statuses the engine report keeps for export trace events. */
export type ExportTerminalStatus = 'ok' | 'printed' | 'cancelled' | 'failed';

export interface ExportAttemptOptions {
  readonly scope: DiagnosticScope;
  readonly isCurrent: () => boolean;
  readonly onObservation?: (observation: ScopedObservation) => void;
  readonly traceId?: string;
  readonly now?: () => number;
  readonly elapsed?: () => number;
}

/**
 * One export attempt emitting `export-start` on creation and at most one
 * terminal event (`export-end`, `export-error`, or `export-cancel`).
 */
export class ExportAttempt {
  readonly traceId: string;
  readonly observer: LocalObserver;
  readonly startedAt: number;
  private readonly options: ExportAttemptOptions;
  private readonly now: () => number;
  private readonly elapsed: () => number;
  private readonly terminalObserver: LocalObserver;
  private currentStage: ExportStage = 'compile';
  private settled = false;

  constructor(options: ExportAttemptOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.elapsed = options.elapsed ?? (() => performance.now());
    this.traceId = options.traceId ?? createLocalTraceId();
    this.startedAt = this.elapsed();
    const scoped = (isCurrent: () => boolean) => createScopedObserver({
      scope: options.scope, operationId: this.traceId, isCurrent, onObservation: options.onObservation,
    });
    this.terminalObserver = scoped(options.isCurrent);
    this.observer = scoped(() => !this.settled && options.isCurrent());
    emitLocalTrace(this.terminalObserver, { type: 'export-start', traceId: this.traceId, timestamp: this.now() });
  }

  get stage(): ExportStage { return this.currentStage; }
  get done(): boolean { return this.settled; }
  isCurrent(): boolean { return !this.settled && this.options.isCurrent(); }

  setStage(stage: ExportStage): boolean {
    if (!this.isCurrent()) return false;
    this.currentStage = stage;
    return true;
  }

  succeed(status: 'ok' | 'printed' = 'ok'): boolean { return this.settle({ type: 'export-end', status }); }
  cancel(): boolean { return this.settle({ type: 'export-cancel', status: 'cancelled' }); }

  fail(code: string, diagnostics: readonly Diagnostic[] = []): boolean {
    if (!this.isCurrent()) return false;
    for (const diagnostic of diagnostics) emitLocalDiagnostic(this.terminalObserver, diagnostic);
    return this.settle({ type: 'export-error', code, status: 'failed' });
  }

  private settle(event: Pick<LocalTraceEvent, 'type' | 'status' | 'code'>): boolean {
    if (!this.isCurrent()) return false;
    this.settled = true;
    emitLocalTrace(this.terminalObserver, {
      ...event, traceId: this.traceId, timestamp: this.now(), stage: this.currentStage,
      durationMs: Math.max(0, Math.round(this.elapsed() - this.startedAt)),
    });
    return true;
  }
}
