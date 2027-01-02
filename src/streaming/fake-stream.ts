import type { Diagnostic, LocalCompileResult, LocalCompileStatus, LocalSourcePhase } from '@rhemlet/engine';
import { hasSourceVersionError } from '../compilation/diagnostics';

export const STREAM_SOURCE = `# Streaming notes

<number bind="hours" label="Hours this week" initial="6" min="0" max="40" step="1">

<checkbox bind="focus" label="Protect a focus block">

## This week

Writing **{{ hours }}** hours{{ focus ? ' with a protected focus block' : '' }}.

<computed name="reading" value="{{ round(hours * 0.4) }}">

<computed name="practice" value="{{ round(hours * 0.6) }}">

| Block | Hours |
| --- | ---: |
| Reading | {{ reading }} |
| Practice | {{ practice }} |
| Total | {{ hours }} |

<alert tone="info">

This paragraph arrived from a fixed example. No model, network or credentials are involved.

</alert>

> Finished at {{ hours }} hours.
`;

export const STREAM_DEFAULT_TPS = 100;
export const STREAM_SPEED_MIN_TPS = 10;
export const STREAM_SPEED_MAX_TPS = 1000;
/** Log-scale slider positions; 50 is the centre. */
export const STREAM_SPEED_SLIDER_MAX = 100;
export const STREAM_TICK_MS = 100;

export interface StreamTokenizer {
  encode(source: string): readonly number[];
  decode(tokens: readonly number[]): string;
}

// Matches CJK characters individually, optional leading space + short ASCII word/number chunks,
// whitespace runs, or a single Unicode code point (preserving surrogate pairs and lone surrogates).
const SUBWORD_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]| ?[A-Za-z0-9]{1,6}|\s+|[\s\S]/gu;

/** Lightweight deterministic subword tokenizer avoiding large BPE lookup tables. */
export function createSubwordTokenizer(): StreamTokenizer {
  const table: string[] = [];
  const index = new Map<string, number>();
  const intern = (chunk: string): number => {
    const existing = index.get(chunk);
    if (existing !== undefined) return existing;
    const id = table.length;
    table.push(chunk);
    index.set(chunk, id);
    return id;
  };
  return {
    encode: source => {
      const tokens: number[] = [];
      for (const match of source.matchAll(SUBWORD_PATTERN)) tokens.push(intern(match[0]));
      return tokens;
    },
    decode: tokens => tokens.map(id => table[id] ?? '').join(''),
  };
}

export type StreamStatus = 'idle' | 'draft' | 'streaming' | 'finalizing' | 'done' | 'failed' | 'cancelled';
export type StreamMode = 'example' | 'custom';

export interface StreamState {
  readonly status: StreamStatus;
  readonly mode: StreamMode;
  readonly speedTps: number;
  readonly generation: number;
  readonly targetSource: string;
  readonly source: string;
  readonly revealedTokens: number;
  readonly totalTokens: number;
  readonly running: boolean;
  readonly finalFailed: boolean;
  readonly transient: readonly Diagnostic[];
  readonly streamingDiagnostics: readonly Diagnostic[];
  readonly finalDiagnostics: readonly Diagnostic[];
  readonly snapshotStatus: LocalCompileStatus | null;
  readonly snapshotPhase: LocalSourcePhase | null;
  readonly accepted: number;
  readonly discarded: number;
  readonly durationMs: number;
}

export interface StreamOutcome {
  source: string;
  sourcePhase?: LocalSourcePhase;
  result: LocalCompileResult;
  duration?: number;
}

export interface FakeStreamOptions {
  strict?: boolean;
  source?: string;
  speedTps?: number;
  tokenizer?: StreamTokenizer;
  submit(source: string, phase: LocalSourcePhase): void;
  resetTransport?(generation: number): void;
}

const LOG_MIN = Math.log10(STREAM_SPEED_MIN_TPS);
const LOG_SPAN = Math.log10(STREAM_SPEED_MAX_TPS) - LOG_MIN;
const RESET_DIAG = {
  finalFailed: false,
  transient: [] as Diagnostic[],
  streamingDiagnostics: [] as Diagnostic[],
  finalDiagnostics: [] as Diagnostic[],
  snapshotStatus: null as LocalCompileStatus | null,
  snapshotPhase: null as LocalSourcePhase | null,
};

const clampSpeed = (value: number): number => Number.isFinite(value)
  ? Math.min(STREAM_SPEED_MAX_TPS, Math.max(STREAM_SPEED_MIN_TPS, Math.round(value)))
  : STREAM_DEFAULT_TPS;

/** Map a token rate onto a logarithmic slider; 100 tps sits at the centre. */
export const tpsToSliderPosition = (tps: number): number =>
  Math.round((Math.log10(clampSpeed(tps)) - LOG_MIN) / LOG_SPAN * STREAM_SPEED_SLIDER_MAX);

/** Map a logarithmic slider position back to a token rate. */
export function sliderPositionToTps(position: number): number {
  const safe = Number.isFinite(position)
    ? Math.min(STREAM_SPEED_SLIDER_MAX, Math.max(0, position))
    : STREAM_SPEED_SLIDER_MAX / 2;
  return clampSpeed(Math.round(10 ** (LOG_MIN + LOG_SPAN * safe / STREAM_SPEED_SLIDER_MAX)));
}

/** Token-paced fake stream owning prefix reveal, timer, and run generation. */
export class FakeStreamController {
  private readonly exampleSource: string;
  private readonly submit: FakeStreamOptions['submit'];
  private readonly resetTransport: FakeStreamOptions['resetTransport'];
  private readonly tokenizer: StreamTokenizer;
  private strict: boolean;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private tokenizedSource = '';
  private tokens: readonly number[] = [];
  private state: StreamState;

  constructor(options: FakeStreamOptions) {
    this.exampleSource = options.source ?? STREAM_SOURCE;
    this.tokenizer = options.tokenizer ?? createSubwordTokenizer();
    this.strict = options.strict ?? true;
    this.submit = options.submit;
    this.resetTransport = options.resetTransport;
    this.tokenizeTarget(this.exampleSource);
    this.state = {
      status: 'idle', mode: 'example', running: false,
      speedTps: clampSpeed(options.speedTps ?? STREAM_DEFAULT_TPS), generation: 0,
      targetSource: this.exampleSource, source: '', revealedTokens: 0, totalTokens: this.tokens.length,
      ...RESET_DIAG, accepted: 0, discarded: 0, durationMs: 0,
    };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  readonly getSnapshot = (): StreamState => this.state;

  readonly start = (): void => {
    this.stopTimer();
    const targetSource = this.state.mode === 'example' ? this.exampleSource : this.state.targetSource;
    if (!targetSource) { this.publish({ targetSource, running: false, status: 'idle' }); return; }
    this.tokenizeTarget(targetSource);
    const generation = this.state.generation + 1;
    this.state = {
      ...this.state, ...RESET_DIAG, targetSource, generation,
      revealedTokens: 0, totalTokens: this.tokens.length, source: '',
      running: true, status: 'streaming', accepted: 0, durationMs: 0,
    };
    this.resetTransport?.(generation);
    this.revealNext();
  };

  readonly cancel = (): void => {
    if (!this.state.running) return;
    this.stopTimer();
    this.publish({ running: false, status: 'cancelled' });
  };

  readonly restoreExample = (): void => {
    this.stopTimer();
    this.state = { ...this.state, mode: 'example', targetSource: this.exampleSource };
    this.start();
  };

  readonly setStrict = (strict: boolean): void => {
    this.strict = strict;
  };

  readonly setSpeed = (tokensPerSecond: number): void => {
    const speedTps = clampSpeed(tokensPerSecond);
    if (speedTps !== this.state.speedTps) this.publish({ speedTps });
  };

  readonly editSource = (source: string): void => {
    if (this.state.running) return;
    this.stopTimer();
    this.tokenizeTarget(source);
    const base: Partial<StreamState> = {
      ...RESET_DIAG, mode: 'custom', targetSource: source, source,
      revealedTokens: this.tokens.length, totalTokens: this.tokens.length, running: false,
    };
    if (source) this.submit(source, 'streaming');
    this.publish({ ...base, status: source ? 'draft' : 'idle' });
  };

  readonly finalizeSource = (): void => {
    const s = this.state;
    if (s.running || s.mode !== 'custom' || !s.targetSource || s.status === 'finalizing' || s.status === 'done') return;
    this.stopTimer();
    this.submit(s.targetSource, 'final');
    this.publish({ source: s.targetSource, revealedTokens: this.tokens.length, status: 'finalizing', finalFailed: false });
  };

  readonly dispose = (): void => {
    this.stopTimer();
    this.listeners.clear();
  };

  readonly applyOutcome = (outcome: StreamOutcome, generation = this.state.generation): boolean => {
    const s = this.state;
    const active = s.running || s.status === 'draft' || s.status === 'finalizing';
    if (generation !== s.generation || !active) { this.publish({ discarded: s.discarded + 1 }); return false; }
    if (outcome.source !== s.source) return false;
    const phase = outcome.sourcePhase ?? (s.status === 'finalizing' ? 'final' : 'streaming');
    const { result } = outcome;
    const fatal = !result.ok && (hasSourceVersionError(result.diagnostics) || (phase === 'final' && this.strict));
    const snapshotStatus: LocalCompileStatus = fatal
      ? 'failed'
      : result.ok ? result.status ?? 'valid' : phase === 'final' ? 'recovered' : 'partial';
    this.publish({
      accepted: s.accepted + 1, snapshotStatus, snapshotPhase: phase, durationMs: outcome.duration ?? s.durationMs,
      ...(phase === 'final'
        ? {
          finalDiagnostics: result.diagnostics.slice(), streamingDiagnostics: [],
          transient: [], finalFailed: fatal, status: fatal ? 'failed' : 'done', running: false,
        }
        : { transient: (result.transientDiagnostics ?? []).slice(), streamingDiagnostics: result.diagnostics.slice() }),
    });
    return true;
  };

  private revealNext(): void {
    const s = this.state;
    if (!s.running) return;
    const count = Math.max(1, Math.round(s.speedTps * STREAM_TICK_MS / 1000));
    const revealedTokens = Math.min(this.tokens.length, s.revealedTokens + count);
    const complete = revealedTokens >= this.tokens.length;
    const source = complete ? s.targetSource : this.tokenizer.decode(this.tokens.slice(0, revealedTokens));
    this.submit(source, 'streaming');
    this.stopTimer();
    if (complete) {
      this.submit(source, 'final');
      this.publish({ source, revealedTokens, running: false, status: 'finalizing' });
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.state.running && this.state.status === 'streaming') this.revealNext();
    }, STREAM_TICK_MS);
    this.publish({ source, revealedTokens });
  }

  private tokenizeTarget(target: string): void {
    if (this.tokenizedSource === target) return;
    this.tokens = this.tokenizer.encode(target);
    this.tokenizedSource = target;
  }

  private stopTimer(): void {
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; }
  }

  private publish(patch: Partial<StreamState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}
