import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compileLocal,
  createLocalRuntime,
  localCompileOptionsKey,
  type Diagnostic,
  type LocalCompileOptions,
  type LocalCompileResult,
  type LocalSourcePhase,
} from 'reactive-md';
import { createDiagnosticReport, emitLocalDiagnostic, type LocalTraceEvent } from 'reactive-md/observability';
import { INTRO_DOCUMENT } from '../src/app/splash/intro-document';
import {
  INTRO_DURATIONS,
  completedBlocks,
  driveValueAt,
  driveValuesAt,
  introRequested,
  nextPhase,
  ringParametersAt,
  typedAt,
  type IntroPhase,
} from '../src/app/splash/intro-timeline';
import { tokenizeIntroLine } from '../src/app/splash/intro-tokens';
import {
  DiagnosticJournal,
  createDiagnosticScope,
  createScopedObserver,
  digestSource,
  latestExportFailureId,
  orderReportDiagnostics,
  sameDiagnosticScope,
  scopeLabel,
  selectReportObservations,
  type ScopedObservation,
} from '../src/compilation/diagnostic-scope';
import {
  FakeStreamController,
  STREAM_SOURCE,
  STREAM_SPEED_MAX_TPS,
  STREAM_SPEED_MIN_TPS,
  sliderPositionToTps,
  tpsToSliderPosition,
  type StreamTokenizer,
} from '../src/streaming/fake-stream';

function diagnostic(code: string, overrides: Partial<Diagnostic> = {}): Diagnostic {
  return {
    code,
    message: `Message for ${code}`,
    severity: 'error',
    range: { start: 0, end: 0 },
    line: 1,
    column: 1,
    ...overrides,
  };
}

describe('character-paced fake stream', () => {
  interface Submission {
    source: string;
    phase: LocalSourcePhase;
  }

  const warning = (code: string) => diagnostic(code, { message: code, severity: 'warning' });

  /** Only the fields the controller reads; tests never render the document. */
  function compiled(
    diagnostics: Diagnostic[] = [],
    transientDiagnostics: Diagnostic[] = [],
  ): LocalCompileResult {
    return {
      ok: true,
      document: { nodes: [], source: '' },
      diagnostics,
      status: 'partial',
      transientDiagnostics,
    } as unknown as LocalCompileResult;
  }

  function failed(diagnostics: Diagnostic[]): LocalCompileResult {
    return { ok: false, diagnostics } as LocalCompileResult;
  }

  function wellFormed(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index);
      if (code >= 0xd800 && code <= 0xdbff) {
        const low = value.charCodeAt(index + 1);
        if (!(low >= 0xdc00 && low <= 0xdfff)) return false;
        index += 1;
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        return false;
      }
    }
    return true;
  }

  const CHARACTER_TOKENIZER: StreamTokenizer = {
    encode: source => Array.from(source).map(character => character.codePointAt(0)!),
    decode: tokens => String.fromCodePoint(...tokens),
  };

  function setup(source = 'abcdefghij', speedTps = 20, tokenizer: StreamTokenizer = CHARACTER_TOKENIZER) {
    const submissions: Submission[] = [];
    const generations: number[] = [];
    const controller = new FakeStreamController({
      source,
      speedTps,
      tokenizer,
      submit: (snapshot, phase) => submissions.push({ source: snapshot, phase }),
      resetTransport: generation => generations.push(generation),
    });
    return { controller, submissions, generations };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reveals the source by token at the selected rate', () => {
    const { controller, submissions } = setup('abcdefghij', 20);
    controller.start();

    expect(controller.getSnapshot()).toMatchObject({
      status: 'streaming',
      mode: 'example',
      running: true,
      speedTps: 20,
      source: 'ab',
      targetSource: 'abcdefghij',
      revealedTokens: 2,
      totalTokens: 10,
    });
    expect(submissions).toEqual([{ source: 'ab', phase: 'streaming' }]);

    vi.advanceTimersByTime(100);
    expect(controller.getSnapshot().source).toBe('abcd');
    vi.advanceTimersByTime(300);
    const finishing = controller.getSnapshot();
    expect(finishing.status).toBe('finalizing');
    expect(finishing.running).toBe(false);
    expect(finishing.source).toBe('abcdefghij');
    expect(submissions.at(-2)).toEqual({ source: 'abcdefghij', phase: 'streaming' });
    expect(submissions.at(-1)).toEqual({ source: 'abcdefghij', phase: 'final' });

    controller.applyOutcome({ source: 'abcdefghij', sourcePhase: 'final', result: compiled() });
    expect(controller.getSnapshot().status).toBe('done');
  });

  it('maps token speed logarithmically with 100 tps at the centre', () => {
    expect(tpsToSliderPosition(STREAM_SPEED_MIN_TPS)).toBe(0);
    expect(tpsToSliderPosition(100)).toBe(50);
    expect(tpsToSliderPosition(STREAM_SPEED_MAX_TPS)).toBe(100);
    expect(sliderPositionToTps(0)).toBe(STREAM_SPEED_MIN_TPS);
    expect(sliderPositionToTps(50)).toBe(100);
    expect(sliderPositionToTps(100)).toBe(STREAM_SPEED_MAX_TPS);
    expect(tpsToSliderPosition(200)).toBeGreaterThan(50);
    expect(tpsToSliderPosition(200)).toBeLessThan(100);
  });

  it('applies a new token rate to the next ticks', () => {
    const { controller } = setup('abcdefghij', 20);
    controller.start();
    expect(controller.getSnapshot().source).toBe('ab');

    controller.setSpeed(100);
    expect(controller.getSnapshot().speedTps).toBe(100);
    vi.advanceTimersByTime(100);
    expect(controller.getSnapshot().source).toBe('abcdefghij');
    expect(controller.getSnapshot().status).toBe('finalizing');

    controller.setSpeed(1);
    expect(controller.getSnapshot().speedTps).toBe(10);
    controller.setSpeed(10_000);
    expect(controller.getSnapshot().speedTps).toBe(1000);
  });

  it('uses the r50k tokenizer by default', () => {
    const submissions: Submission[] = [];
    const controller = new FakeStreamController({
      source: 'hello world',
      speedTps: 1000,
      submit: (source, phase) => submissions.push({ source, phase }),
    });
    controller.start();
    const state = controller.getSnapshot();
    expect(state.totalTokens).toBe(2);
    expect(state.revealedTokens).toBe(2);
    expect(state.source).toBe('hello world');
    expect(submissions).toEqual([
      { source: 'hello world', phase: 'streaming' },
      { source: 'hello world', phase: 'final' },
    ]);
  });

  it('keeps the revealed prefix on cancel while restoring the full target', () => {
    const { controller, submissions } = setup('abcdefghij', 20);
    controller.start();
    vi.advanceTimersByTime(100);
    expect(controller.getSnapshot().source).toBe('abcd');

    controller.cancel();
    expect(controller.getSnapshot()).toMatchObject({
      status: 'cancelled',
      running: false,
      source: 'abcd',
      targetSource: 'abcdefghij',
    });
    const count = submissions.length;
    vi.advanceTimersByTime(5_000);
    expect(submissions).toHaveLength(count);
  });

  it('switches to a custom draft and streams that source after Start', () => {
    const { controller, submissions } = setup('abcdefghij', 20);
    controller.start();
    controller.cancel();
    controller.editSource('hello world');

    expect(controller.getSnapshot()).toMatchObject({
      status: 'draft',
      mode: 'custom',
      running: false,
      source: 'hello world',
      targetSource: 'hello world',
    });
    expect(submissions.at(-1)).toEqual({ source: 'hello world', phase: 'streaming' });

    controller.start();
    expect(controller.getSnapshot()).toMatchObject({
      status: 'streaming',
      mode: 'custom',
      running: true,
      source: 'he',
      targetSource: 'hello world',
    });
    vi.advanceTimersByTime(500);
    expect(controller.getSnapshot().status).toBe('finalizing');
    expect(controller.getSnapshot().source).toBe('hello world');
    expect(submissions.at(-1)).toEqual({ source: 'hello world', phase: 'final' });
    controller.applyOutcome({ source: 'hello world', sourcePhase: 'final', result: compiled() });
    expect(controller.getSnapshot().status).toBe('done');
  });

  it('finalizes the complete custom source without replaying it', () => {
    const { controller, submissions } = setup('example', 20);
    controller.editSource('custom {{ 1 + 2 }}');
    controller.finalizeSource();

    expect(controller.getSnapshot().status).toBe('finalizing');
    expect(submissions.at(-1)).toEqual({ source: 'custom {{ 1 + 2 }}', phase: 'final' });

    const finalIssue = warning('local.binding.unknown');
    expect(controller.applyOutcome({
      source: 'custom {{ 1 + 2 }}',
      sourcePhase: 'final',
      result: compiled([finalIssue]),
    })).toBe(true);
    expect(controller.getSnapshot().status).toBe('done');
    expect(controller.getSnapshot().finalDiagnostics).toEqual([finalIssue]);
  });

  it('keeps a failed final snapshot as a readable fallback state', () => {
    const { controller } = setup('example', 20);
    controller.editSource('broken <panel');
    controller.finalizeSource();
    const issue = warning('local.tag.unclosed');
    expect(controller.applyOutcome({
      source: 'broken <panel',
      sourcePhase: 'final',
      result: failed([issue]),
    })).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({
      status: 'failed',
      finalFailed: true,
      running: false,
      source: 'broken <panel',
    });
    expect(controller.getSnapshot().finalDiagnostics).toEqual([issue]);
  });

  it('keeps loose final status readable and preserves the failure diagnostic', () => {
    const controller = new FakeStreamController({ strict: false, submit: () => {} });
    const source = '{{ missing }}';
    const issue = { ...warning('local.binding.unknown'), severity: 'error' as const };
    controller.editSource(source);
    controller.finalizeSource();
    expect(controller.applyOutcome({ source, sourcePhase: 'final', result: failed([issue]) })).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({
      status: 'done', snapshotStatus: 'recovered', finalFailed: false, finalDiagnostics: [issue],
    });
  });

  it('only marks version errors as failed in a streaming snapshot', () => {
    const { controller } = setup();
    const source = '<!-- reactive-md: local-draft-99 -->';
    controller.editSource(source);
    const budget = { ...warning('local.budget'), severity: 'error' as const };
    const version = { ...warning('local.version.unsupported'), severity: 'error' as const };
    expect(controller.applyOutcome({ source, sourcePhase: 'streaming', result: failed([budget]) })).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ snapshotStatus: 'partial', streamingDiagnostics: [budget] });
    expect(controller.applyOutcome({ source, sourcePhase: 'streaming', result: failed([version]) })).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ snapshotStatus: 'failed', streamingDiagnostics: [version] });
  });

  it('returns to the built-in example only through restoreExample', () => {
    const { controller, generations } = setup(STREAM_SOURCE, 20);
    controller.editSource('custom');
    controller.start();
    controller.cancel();

    controller.restoreExample();
    expect(controller.getSnapshot()).toMatchObject({
      status: 'streaming',
      mode: 'example',
      running: true,
      targetSource: STREAM_SOURCE,
      source: '# ',
    });
    expect(generations).toEqual([1, 2]);
  });

  it('ignores older prefixes and discards results from a previous generation', () => {
    const { controller } = setup('abcdefghij', 20);
    controller.start();
    const firstGeneration = controller.getSnapshot().generation;
    vi.advanceTimersByTime(100);
    expect(controller.getSnapshot().source).toBe('abcd');

    expect(controller.applyOutcome({ source: 'ab', sourcePhase: 'streaming', result: compiled() })).toBe(false);
    expect(controller.getSnapshot().discarded).toBe(0);
    expect(controller.applyOutcome({ source: 'abcd', sourcePhase: 'streaming', result: compiled() })).toBe(true);
    expect(controller.getSnapshot().accepted).toBe(1);

    controller.cancel();
    controller.restoreExample();
    const current = controller.getSnapshot();
    expect(current.generation).not.toBe(firstGeneration);
    expect(controller.applyOutcome({
      source: 'abcd',
      sourcePhase: 'streaming',
      result: compiled(),
    }, firstGeneration)).toBe(false);
    expect(controller.getSnapshot().discarded).toBe(1);
    expect(controller.applyOutcome({
      source: current.source,
      sourcePhase: 'streaming',
      result: compiled(),
    }, current.generation)).toBe(true);
  });

  it('does not accept edits while a run is active', () => {
    const { controller } = setup('abcdefghij', 20);
    controller.start();
    const before = controller.getSnapshot();
    controller.editSource('replacement');
    const after = controller.getSnapshot();
    expect(after.targetSource).toBe(before.targetSource);
    expect(after.mode).toBe('example');
    expect(after.running).toBe(true);
  });

  it('never submits a split surrogate pair', () => {
    const { controller, submissions } = setup('a😀b', 10);
    controller.start();
    vi.advanceTimersByTime(300);

    for (const submission of submissions) {
      expect(wellFormed(submission.source)).toBe(true);
    }
    expect(submissions.at(-2)?.source).toBe('a😀b');
    expect(submissions.at(-1)).toEqual({ source: 'a😀b', phase: 'final' });
  });

  it.each(['Text <|endoftext|> here.', 'Text \uD800 here.'])('streams special source %j and accepts its exact final response', source => {
    const submissions: Submission[] = [];
    const controller = new FakeStreamController({
      speedTps: STREAM_SPEED_MAX_TPS,
      submit: (snapshot, phase) => submissions.push({ source: snapshot, phase }),
    });
    controller.editSource(source);
    controller.start();
    vi.runAllTimers();
    expect(submissions.at(-1)).toEqual({ source, phase: 'final' });
    expect(controller.getSnapshot().source).toBe(source);
    expect(controller.applyOutcome({ source, sourcePhase: 'final', result: compiled() })).toBe(true);
    expect(controller.getSnapshot().status).toBe('done');
    controller.dispose();
  });
});

describe('intro splash document, timeline and tokens', () => {
  // The browser check renders the document with the demo host; this keeps the
  // unit check to the syntax and parameters the intro depends on.
  const options: LocalCompileOptions = {
    enableCss: true,
    enableJavaScript: false,
    enableExtendedHtml: false,
    markdownBreaks: true,
    strict: true,
  };

  const { source, blockEnds, blockLines, drives } = INTRO_DOCUMENT;
  const [pages, zh] = drives;

  describe('intro document', () => {
    it('ends every block on a block boundary', () => {
      expect(blockEnds).toHaveLength(4);
      expect(blockEnds.at(-1)).toBe(source.length);
      expect(source.slice(0, blockEnds[0])).toBe('# Reactive MD');
      expect(blockLines[0]).toEqual({ from: 0, to: 0 });
      // Blocks are separated by one blank line.
      expect(blockLines[1].from).toBe(2);
    });

    it('compiles without diagnostics and exposes the driven parameters', () => {
      const result = compileLocal(source, options);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.diagnostics).toEqual([]);
      const runtime = createLocalRuntime(result.document);
      expect(runtime.parameterNames()).toEqual(expect.arrayContaining(['pages', 'zh']));
      expect(runtime.getParameter('pages')).toEqual(pages.from);
      expect(runtime.getParameter('zh')).toEqual(zh.from);
      runtime.dispose();
    });

    it('fills the progress bar to exactly 100% at the end of the drive', () => {
      const result = compileLocal(source, options);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const runtime = createLocalRuntime(result.document);
      for (const { parameter, value } of driveValuesAt(drives, 1)) runtime.setParameter(parameter, value);
      expect(runtime.getParameter('pages')).toBe(10);
      runtime.dispose();
    });
  });

  describe('intro timeline', () => {
    it('walks the phases in order and stops at done', () => {
      const order: IntroPhase[] = ['boot', 'frame', 'type', 'react', 'reveal', 'hold', 'out', 'fade'];
      expect(order.map(nextPhase)).toEqual(['frame', 'type', 'react', 'reveal', 'hold', 'out', 'fade', 'done']);
      expect(nextPhase('done')).toBe('done');
      expect(Object.keys(INTRO_DURATIONS).sort()).toEqual([...order].sort());
    });

    it('never delays a document unless the walkthrough was requested', () => {
      for (const search of ['', '?example=inputs', '?intro=0', '?intro=no']) {
        expect(introRequested(search)).toBe(false);
      }
      expect(introRequested('?example=inputs&intro=1')).toBe(true);
    });

    it('types every block inside its own slice', () => {
      expect(typedAt(0, blockEnds, source.length)).toBe(0);
      expect(typedAt(1, blockEnds, source.length)).toBe(source.length);
      // A block gets the share of the phase that matches its share of the source.
      blockEnds.forEach(end => {
        expect(typedAt(end / source.length, blockEnds, source.length)).toBe(end);
      });
      let previous = 0;
      for (let step = 0; step <= 200; step += 1) {
        const typed = typedAt(step / 200, blockEnds, source.length);
        expect(typed).toBeGreaterThanOrEqual(previous);
        previous = typed;
      }
    });

    it('counts a block as complete only at its end', () => {
      expect(completedBlocks(0, blockEnds)).toBe(0);
      blockEnds.forEach((end, index) => {
        expect(completedBlocks(end - 1, blockEnds)).toBe(index);
        expect(completedBlocks(end, blockEnds)).toBe(index + 1);
      });
    });

    it('eases numeric drives and flips boolean drives at the end of their window', () => {
      expect(driveValueAt(pages, pages.start)).toBe(pages.from);
      expect(driveValueAt(pages, pages.end)).toBe(pages.to);
      expect(driveValueAt(pages, (pages.start + pages.end) / 2)).toBeGreaterThan(pages.from as number);
      expect(driveValueAt(zh, zh.start)).toBe(false);
      expect(driveValueAt(zh, zh.end)).toBe(true);
    });

    it('writes one value per parameter, letting the latest started window win', () => {
      const at = (progress: number) => Object.fromEntries(
        driveValuesAt(drives, progress).map(({ parameter, value }) => [parameter, value]),
      );
      expect(at(0)).toEqual({ pages: 0, zh: false });
      expect(at(pages.end)).toEqual({ pages: 10, zh: false });
      expect(at(zh.end)).toEqual({ pages: 10, zh: true });
      expect(at(1)).toEqual({ pages: 10, zh: true });
    });

    it('rings the control being driven and nothing else', () => {
      expect(ringParametersAt(drives, 0)).toEqual([]);
      expect(ringParametersAt(drives, (pages.start + pages.end) / 2)).toEqual(['pages']);
      expect(ringParametersAt(drives, zh.start + 0.01)).toEqual(['zh']);
      expect(ringParametersAt(drives, 1)).toEqual([]);
    });
  });

  describe('intro source tokens', () => {
    it('colours tags, attributes and strings', () => {
      const tokens = tokenizeIntroLine('<slider bind="readers" label="Readers">');
      expect(tokens.map(token => token.kind)).toEqual(['tag', 'text', 'attr', 'string', 'text', 'attr', 'string', 'text']);
      expect(tokens[0].text).toBe('<slider');
      expect(tokens[2].text).toBe('bind=');
    });

    it('colours interpolations and headings', () => {
      const heading = tokenizeIntroLine('# Reactive MD')[0];
      expect([heading.kind, heading.text]).toEqual(['marker', '# ']);
      const tokens = tokenizeIntroLine('**{{ readers }}**');
      expect(tokens.map(token => [token.kind, token.text])).toEqual([
        ['strong', '**'],
        ['expr', '{{ readers }}'],
        ['strong', '**'],
      ]);
      // The interpolation between the markers stays bold.
      expect(tokens[1].strong).toBe(true);
    });

    it('keeps unfinished syntax plain', () => {
      expect(tokenizeIntroLine('<slider bind="read').map(token => token.kind))
        .toEqual(['tag', 'text', 'attr', 'text']);
      expect(tokenizeIntroLine('{{ rea').map(token => token.kind)).toEqual(['text']);
    });
  });
});

describe('diagnostic scope, journal and report ordering', () => {
  function trace(type: LocalTraceEvent['type'], traceId: string, revision?: number): LocalTraceEvent {
    return {
      type,
      traceId,
      timestamp: 1,
      ...(revision === undefined ? {} : { sourceRevision: revision }),
    };
  }

  const SOURCE_A = '# Alpha\n\nWorker boundary {{ 1 + 1 }}';
  const SOURCE_B = '# Beta\n\nWorker boundary {{ 2 + 1 }}';
  const COMPILE_KEY = localCompileOptionsKey();
  const STRICT_KEY = localCompileOptionsKey({ strict: true });
  const RECOVERY_KEY = localCompileOptionsKey({ strict: false });
  const scopeA = createDiagnosticScope('document:a', 'Alpha', SOURCE_A, COMPILE_KEY);
  const scopeB = createDiagnosticScope('document:b', 'Beta', SOURCE_B, COMPILE_KEY);

  describe('diagnostic scope identity', () => {
    it('retains both original 32-bit hashes across UTF-16 and chunk boundaries', () => {
      for (const text of ['', '💡\r\n中文', '\ud800', '1'.repeat(512), 'x\0𝄞'.repeat(15_000)]) {
        const original = (seed: number) => {
          let hash = seed >>> 0;
          for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
          return hash.toString(16).padStart(8, '0');
        };
        expect(digestSource(text)).toBe(original(0x811c9dc5) + original(0x9e3779b9));
      }
    });

    it('separates documents, source generations and compile configurations but ignores the display name', () => {
      // The engine omits redundant option values, so only the narrowed key is
      // known to differ from the default.
      expect(STRICT_KEY).toBe(COMPILE_KEY);
      expect(RECOVERY_KEY).not.toBe(COMPILE_KEY);
      expect(digestSource(SOURCE_A)).toBe(digestSource(SOURCE_A));
      expect(digestSource(SOURCE_A)).not.toBe(digestSource(SOURCE_B));
      expect(sameDiagnosticScope(scopeA, createDiagnosticScope('document:a', 'Renamed', SOURCE_A, COMPILE_KEY))).toBe(true);
      expect(sameDiagnosticScope(scopeA, scopeB)).toBe(false);
      const edited = createDiagnosticScope('document:a', 'Alpha', `${SOURCE_A}!`, COMPILE_KEY);
      expect(sameDiagnosticScope(scopeA, edited)).toBe(false);
      const reconfigured = createDiagnosticScope('document:a', 'Alpha', SOURCE_A, RECOVERY_KEY);
      expect(sameDiagnosticScope(scopeA, reconfigured)).toBe(false);
      expect(scopeLabel(scopeA)).toBe(
        `Alpha · ${digestSource(SOURCE_A).slice(0, 8)} · ${digestSource(COMPILE_KEY).slice(0, 4)}`,
      );
      expect(scopeLabel(reconfigured)).not.toBe(scopeLabel(scopeA));
    });
  });

  describe('diagnostic journal report scoping', () => {
    it('reports only the current document after switching from A to B', () => {
      const journal = new DiagnosticJournal(scopeA);
      journal.recordCompileEvent(trace('worker-request', 'trace-a', 1));
      journal.recordCompileDiagnostic(diagnostic('local.anchor.duplicate'));
      journal.recordCompileEvent(trace('worker-response', 'trace-a', 1));

      journal.setScope(scopeB);
      journal.recordCompileEvent(trace('worker-request', 'trace-b', 2));
      journal.recordCompileDiagnostic(diagnostic('local.binding.unknown'));
      journal.recordCompileEvent(trace('worker-response', 'trace-b', 2));

      const selection = selectReportObservations({
        scope: scopeB,
        current: [],
        diagnostics: journal.diagnostics,
        events: journal.events,
      });
      expect(selection.diagnostics.map(item => item.code)).toEqual(['local.binding.unknown']);
      expect(selection.events.map(event => event.traceId)).toEqual(['trace-b', 'trace-b']);

      const report = createDiagnosticReport(SOURCE_B, {
        diagnostics: selection.diagnostics,
        events: selection.events,
      });
      expect(report.document.sourceBytes).toBe(new TextEncoder().encode(SOURCE_B).byteLength);
      expect(report.document.sourceDigest).toBe(createDiagnosticReport(SOURCE_B).document.sourceDigest);
      expect(report.diagnostics.map(item => item.code)).toEqual(['local.binding.unknown']);
      expect(report.events?.map(event => event.traceId)).toEqual(['trace-b', 'trace-b']);
    });

    it('keeps an older generation of the same document out of the current report', () => {
      const journal = new DiagnosticJournal(scopeA);
      const generation1 = createDiagnosticScope('document:a', 'Alpha', SOURCE_A, COMPILE_KEY);
      const generation2 = createDiagnosticScope('document:a', 'Alpha', `${SOURCE_A}\n\nEdited`, COMPILE_KEY);
      journal.setScope(generation1);
      journal.recordCompileEvent(trace('worker-request', 'trace-1', 1));
      journal.recordCompileDiagnostic(diagnostic('local.anchor.duplicate'));

      journal.setScope(generation2);
      journal.recordCompileEvent(trace('worker-request', 'trace-2', 2));
      journal.recordCompileDiagnostic(diagnostic('local.binding.unknown'));

      // A late response for the old request must stay with the old generation.
      journal.recordCompileEvent(trace('worker-stale-response', 'trace-1', 1));
      journal.recordCompileDiagnostic(diagnostic('local.worker.stale-response', { phase: 'worker' }));

      const selection = selectReportObservations({
        scope: generation2,
        current: [],
        diagnostics: journal.diagnostics,
        events: journal.events,
      });
      expect(selection.diagnostics.map(item => item.code)).toEqual(['local.binding.unknown']);
      expect(selection.events.map(event => event.traceId)).toEqual(['trace-2']);
      expect(journal.diagnostics.some(entry => entry.scope === generation1)).toBe(true);
    });

    it('keeps compile diagnostics from another compile configuration out of the current report', () => {
      const strictScope = createDiagnosticScope('document:a', 'Alpha', SOURCE_A, STRICT_KEY);
      const recoveryScope = createDiagnosticScope('document:a', 'Alpha', SOURCE_A, RECOVERY_KEY);

      // Same document and byte-identical source: only the compile options change.
      const journal = new DiagnosticJournal(strictScope);
      journal.recordCompileEvent(trace('worker-request', 'trace-strict', 1));
      journal.recordCompileDiagnostic(diagnostic('local.tag.unclosed'));

      journal.setScope(recoveryScope);
      journal.recordCompileEvent(trace('worker-request', 'trace-recovery', 1));
      journal.recordCompileDiagnostic(diagnostic('local.recovery.unclosed'));

      // A failed export belongs to the current configuration and still leads the report.
      journal.record({ kind: 'event', scope: recoveryScope, origin: 'export', operationId: 'export-current', event: trace('export-start', 'export-current') });
      journal.record({
        kind: 'diagnostic',
        scope: recoveryScope,
        origin: 'export',
        operationId: 'export-current',
        diagnostic: diagnostic('local.export.failure', { details: { stage: 'render', format: 'html', mode: 'interactive' } }),
      });
      journal.record({ kind: 'event', scope: recoveryScope, origin: 'export', operationId: 'export-current', event: trace('export-error', 'export-current') });

      const selection = selectReportObservations({
        scope: recoveryScope,
        current: [],
        diagnostics: journal.diagnostics,
        events: journal.events,
      });
      expect(selection.diagnostics.map(item => item.code)).toEqual(['local.export.failure', 'local.recovery.unclosed']);
      expect(selection.events.map(event => event.traceId)).toEqual(['trace-recovery', 'export-current', 'export-current']);
      expect(latestExportFailureId(recoveryScope, journal.events)).toBe('export-current');
      expect(latestExportFailureId(strictScope, journal.events)).toBe(null);

      const report = createDiagnosticReport(SOURCE_A, {
        diagnostics: selection.diagnostics,
        events: selection.events,
      });
      expect(report.diagnostics.map(item => item.code)).toEqual(['local.export.failure', 'local.recovery.unclosed']);

      // The panel keeps the earlier configuration's history.
      expect(journal.diagnostics.some(entry => entry.scope === strictScope)).toBe(true);
    });

    it('files export diagnostics under the scope captured by the operation', () => {
      const journal = new DiagnosticJournal(scopeA);
      const failure = diagnostic('local.export.failure', {
        details: { stage: 'pdf', format: 'pdf', mode: 'static' },
      });
      journal.record({ kind: 'event', scope: scopeA, origin: 'export', operationId: 'export-a', event: trace('export-start', 'export-a') });
      journal.record({ kind: 'diagnostic', scope: scopeA, origin: 'export', operationId: 'export-a', diagnostic: failure });
      journal.record({ kind: 'event', scope: scopeA, origin: 'export', operationId: 'export-a', event: trace('export-error', 'export-a') });

      journal.setScope(scopeB);
      journal.recordCompileEvent(trace('worker-request', 'trace-b', 2));

      const forA = selectReportObservations({
        scope: scopeA,
        current: [],
        diagnostics: journal.diagnostics,
        events: journal.events,
      });
      expect(forA.diagnostics.map(item => item.code)).toEqual(['local.export.failure']);
      expect(latestExportFailureId(scopeA, journal.events)).toBe('export-a');

      const forB = selectReportObservations({
        scope: scopeB,
        current: [],
        diagnostics: journal.diagnostics,
        events: journal.events,
      });
      expect(forB.diagnostics).toEqual([]);
      expect(latestExportFailureId(scopeB, journal.events)).toBe(null);
      expect(forB.events.some(event => event.traceId === 'export-a')).toBe(false);
    });

    it('drops an old export failure once a newer attempt succeeds', () => {
      const journal = new DiagnosticJournal(scopeA);
      journal.record({ kind: 'event', scope: scopeA, origin: 'export', operationId: 'export-1', event: trace('export-start', 'export-1') });
      journal.record({
        kind: 'diagnostic',
        scope: scopeA,
        origin: 'export',
        operationId: 'export-1',
        diagnostic: diagnostic('local.export.failure', { details: { stage: 'render', format: 'html', mode: 'interactive' } }),
      });
      journal.record({ kind: 'event', scope: scopeA, origin: 'export', operationId: 'export-1', event: trace('export-error', 'export-1') });
      journal.record({ kind: 'event', scope: scopeA, origin: 'export', operationId: 'export-2', event: trace('export-start', 'export-2') });
      journal.record({ kind: 'event', scope: scopeA, origin: 'export', operationId: 'export-2', event: trace('export-end', 'export-2') });

      expect(latestExportFailureId(scopeA, journal.events)).toBe(null);
      const selection = selectReportObservations({
        scope: scopeA,
        current: [],
        diagnostics: journal.diagnostics,
        events: journal.events,
      });
      expect(selection.diagnostics).toEqual([]);
    });

    it('keeps export diagnostics that carry no explicit phase', () => {
      const observations: ScopedObservation[] = [];
      const observer = createScopedObserver({
        scope: scopeA,
        operationId: 'export-1',
        onObservation: observation => observations.push(observation),
      });
      emitLocalDiagnostic(observer, diagnostic('local.binding.unknown'));
      emitLocalDiagnostic(observer, diagnostic('host.ssr.render', { phase: 'host' }));

      const journal = new DiagnosticJournal(scopeA);
      for (const observation of observations) journal.record(observation);
      journal.record({ kind: 'event', scope: scopeA, origin: 'export', operationId: 'export-1', event: trace('export-error', 'export-1') });

      const selection = selectReportObservations({
        scope: scopeA,
        current: [],
        diagnostics: journal.diagnostics,
        events: journal.events,
      });
      expect(selection.diagnostics.map(item => item.code)).toEqual(['local.binding.unknown', 'host.ssr.render']);
      expect(selection.diagnostics.map(item => item.phase)).toEqual(['semantic', 'host']);
    });

    it('drops observations from a cancelled or superseded export', () => {
      const observations: ScopedObservation[] = [];
      let current = true;
      const observer = createScopedObserver({
        scope: scopeA,
        operationId: 'export-1',
        isCurrent: () => current,
        onObservation: observation => observations.push(observation),
      });
      emitLocalDiagnostic(observer, diagnostic('local.export.failure'));
      current = false;
      emitLocalDiagnostic(observer, diagnostic('local.export.failure', { message: 'late' }));
      expect(observations).toHaveLength(1);
    });

    it('bounds retained diagnostics and events without dropping the newest', () => {
      const journal = new DiagnosticJournal(scopeA);
      for (let index = 0; index < 120; index += 1) {
        journal.record({
          kind: 'diagnostic',
          scope: scopeA,
          origin: 'compile',
          diagnostic: diagnostic('local.binding.unknown', { message: `Diagnostic ${index}` }),
        });
        journal.recordCompileEvent(trace('compile-end', `trace-${index}`));
      }
      expect(journal.diagnostics).toHaveLength(100);
      expect(journal.diagnostics[99].diagnostic.message).toBe('Diagnostic 119');
      expect(journal.events).toHaveLength(50);
      expect(journal.events[49].event.traceId).toBe('trace-119');
    });

    it('publishes a stable journal snapshot for a panel that opens after compilation', () => {
      const scope = createDiagnosticScope('draft', 'Draft', '# Source', 'opts');
      const journal = new DiagnosticJournal(scope);
      journal.recordCompileEvent(trace('worker-request', 'first', 1));
      const initial = journal.getSnapshot();
      expect(initial.events.map(entry => entry.event.traceId)).toEqual(['first']);
      expect(journal.getSnapshot()).toBe(initial);

      const snapshots: ReturnType<DiagnosticJournal['getSnapshot']>[] = [];
      const unsubscribe = journal.subscribe(() => snapshots.push(journal.getSnapshot()));
      journal.recordCompileEvent(trace('worker-response', 'first', 1));
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0].events).toHaveLength(2);
      expect(initial.events).toHaveLength(1);

      unsubscribe();
      journal.recordCompileDiagnostic(diagnostic('local.binding.unknown'));
      expect(snapshots).toHaveLength(1);
      expect(journal.getSnapshot().diagnostics).toHaveLength(1);
    });
  });

  describe('report diagnostic ordering', () => {
    it('keeps the latest export failure inside the report cap after many diagnostics', () => {
      const diagnostics = Array.from({ length: 120 }, (_, index) => diagnostic('local.binding.unknown', {
        message: `Existing diagnostic ${index}`,
      }));
      const failure = diagnostic('local.export.failure', {
        details: { stage: 'pdf', format: 'pdf', mode: 'static' },
      });
      const ordered = orderReportDiagnostics(diagnostics, [failure]);
      expect(ordered[0]).toBe(failure);

      const report = createDiagnosticReport(SOURCE_A, { diagnostics: ordered });
      expect(report.diagnostics).toHaveLength(100);
      expect(report.diagnostics[0]).toMatchObject({
        code: 'local.export.failure',
        details: { stage: 'pdf', format: 'pdf', mode: 'static' },
      });
    });

    it('orders errors above warnings and gives export errors priority among errors', () => {
      const compileError = diagnostic('local.binding.unknown');
      const warnings = Array.from({ length: 120 }, (_, index) => diagnostic('local.binding.unknown', {
        severity: 'warning',
        message: `Existing diagnostic ${index}`,
      }));
      const failure = diagnostic('local.export.failure');
      const ordered = orderReportDiagnostics([...warnings, compileError], [failure]);
      expect(ordered[0]).toBe(failure);
      expect(ordered[1]).toBe(compileError);
      expect(ordered).toHaveLength(122);
    });

    it('selects the ordered report through the journal, not just a bare array', () => {
      const current = Array.from({ length: 120 }, (_, index) => diagnostic('local.binding.unknown', {
        message: `Existing diagnostic ${index}`,
      }));
      const journal = new DiagnosticJournal(scopeA);
      journal.record({ kind: 'event', scope: scopeA, origin: 'export', operationId: 'export-1', event: trace('export-start', 'export-1') });
      journal.record({
        kind: 'diagnostic',
        scope: scopeA,
        origin: 'export',
        operationId: 'export-1',
        diagnostic: diagnostic('local.export.failure', { details: { stage: 'bundle', format: 'html', mode: 'interactive' } }),
      });
      journal.record({ kind: 'event', scope: scopeA, origin: 'export', operationId: 'export-1', event: trace('export-error', 'export-1') });

      const selection = selectReportObservations({
        scope: scopeA,
        current,
        diagnostics: journal.diagnostics,
        events: journal.events,
      });
      const report = createDiagnosticReport(SOURCE_A, { diagnostics: selection.diagnostics });
      expect(report.diagnostics[0]).toMatchObject({ code: 'local.export.failure' });
      expect(report.diagnostics).toHaveLength(100);
    });
  });
});
