import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  compileLocal,
  countLocalCodePoints,
  formatLocalDiagnostic,
  localCompileOptionsKey,
  type Diagnostic,
  type LocalCompileOptions,
  type LocalDocument,
  type LocalNode,
} from '@rhemlet/engine';
import {
  createLocalComponentCatalogForOptions,
  filterLocalComponentCatalog,
  insertLocalComponentFromOptions,
  localComponentCatalogGroups,
  localComponentHelp,
} from '@rhemlet/engine/authoring';
import { acceptLocalCodeHighlights } from '@rhemlet/engine/react/code-highlights';
import { createLocalConfig, defineLocalComponent } from '@rhemlet/engine/sdk';
import { handoffEdit } from '../src/app/editor-handoff';
import { CODE_HINTS } from '../src/compilation/code-hint-wire';
import { listenForCodeHints } from '../src/compilation/code-hints';
import {
  createEditorAnalysisChannel,
  editorAnalysisInScope,
  type EditorAnalysisEnvelope,
} from '../src/compilation/editor-analysis';
import { PreviewStateSession } from '../src/compilation/preview-state';
import { initialThemeMode, THEME_STORAGE_KEY } from '../src/documents/workspace-storage';
import { DocumentLibrary } from '../src/documents/document-library';
import {
  applyFolderImport,
  collectExportFiles,
  createZipArchive,
  MAX_BATCH_IMPORT_FILE_BYTES,
  planFolderImport,
} from '../src/documents/document-transfer';
import { treeContextActionIds } from '../src/documents/document-tree';
import { ExportDialog } from '../src/export/export-dialog';
import {
  DEFAULT_HTML_OPTIONS,
  freshHtmlOptions,
  isDefaultHtmlOptions,
  toCapabilityGrants,
  toCompileOptions,
  type DemoHtmlOptions,
} from '../src/settings/html-options';
import { COPY, DEFAULT_LANGUAGE, LanguageProvider, copyFor, pick } from '../src/ui/i18n';

vi.mock('@rhemlet/engine/react/code-highlights', () => ({ acceptLocalCodeHighlights: vi.fn() }));

describe('rich editor handoff', () => {
  it.each([
    ['', '新字'],
    ['x多行\nend', 'x🪶\nend'],
    ['α\r\nβ', 'α\r\n'],
    ['word', ''],
    ['ab🚲cd', 'ab🛼cd'],
  ])('replays a reversible edit', (a, b) => {
    const edit = handoffEdit(a, b)!;
    expect(a.slice(0, edit.selection.start) + edit.insert + a.slice(edit.selection.end)).toBe(b);
    expect(
      b.slice(0, edit.selection.start)
      + a.slice(edit.selection.start, edit.selection.end)
      + b.slice(edit.selection.start + edit.insert.length),
    ).toBe(a);
  });

  it('does not create empty history', () => expect(handoffEdit('same', 'same')).toBeNull());
});

describe('split Worker author analysis', () => {
  const result = {
    source: 'hello',
    documentKey: 'doc:1',
    revision: 3,
    optionsKey: 'v3:en',
    analysis: { tokens: [], bindings: [], diagnostics: [] },
  } satisfies EditorAnalysisEnvelope;

  it('alerts only attached editor readers, after storing a complete frame', () => {
    const channel = createEditorAnalysisChannel();
    const listener = vi.fn(() => expect(channel.read()).toBe(result));
    expect(channel.read()).toBeNull();
    const detach = channel.subscribe(listener);
    channel.publish(result);
    channel.publish(result);
    expect(listener).toHaveBeenCalledTimes(1);
    detach();
    channel.publish({ ...result, revision: 4 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(channel.read()?.revision).toBe(4);
  });

  it('rejects an old edit, away-and-back import, options change, or inactive editor', () => {
    expect(editorAnalysisInScope(result, result)).toBe(result);
    for (const changes of [
      { source: 'edited' },
      { documentKey: 'doc:2' },
      { revision: 4 },
      { optionsKey: 'v3:zh' },
    ]) {
      expect(editorAnalysisInScope(result, { ...result, ...changes })).toBeNull();
    }
    expect(editorAnalysisInScope(result, null)).toBeNull();
  });
});

describe('optional Worker highlighter channel', () => {
  function fixture(load: () => Promise<typeof acceptLocalCodeHighlights> = vi.fn(async () => acceptLocalCodeHighlights)) {
    const worker = new EventTarget();
    const forwarded: unknown[] = [];
    listenForCodeHints(worker as Worker, load);
    worker.addEventListener('message', event => forwarded.push((event as MessageEvent).data));
    const send = (data: unknown) => worker.dispatchEvent(new MessageEvent('message', { data }));
    const full = (id: number, nodes: unknown[]) => send({ id, ok: true, result: { ok: true, document: { nodes } } });
    const hints = (requestId: number, part = 0) => send({ kind: CODE_HINTS, requestId, part, hints: 'tape-' + requestId });
    return { full, hints, send, forwarded, load };
  }

  const large = () => [...Array(199).fill({ type: 'paragraph' }), { type: 'code', lang: 'py' }];

  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('preserves the compiler and author frames but consumes hints for the matching snapshot only once', async () => {
    const { full, hints, send, forwarded } = fixture();
    const nodes = large();
    full(1, large());
    full(2, nodes);
    send({ kind: 'author-analysis', id: 2 });
    hints(1);
    hints(2);
    hints(2);
    expect(forwarded).toHaveLength(3);
    expect(forwarded[2]).toEqual({ kind: 'author-analysis', id: 2 });
    await Promise.resolve();
    expect(acceptLocalCodeHighlights).toHaveBeenCalledExactlyOnceWith(nodes, 'tape-2');
  });

  it('discards late hints after a patch, failure or unrelated full result', () => {
    const { full, hints, send } = fixture();
    full(1, large()); send({ ok: true, id: 2, patch: {} }); hints(1);
    full(3, large()); send({ ok: false, id: 4 }); hints(3);
    full(5, large()); full(6, [{ type: 'code' }]); hints(5); hints(6);
    full(7, Array(500).fill({ type: 'paragraph' })); hints(7);
    full(8, [...Array(300).fill({ type: 'paragraph' }), { type: 'code' }]); hints(8);
    expect(acceptLocalCodeHighlights).not.toHaveBeenCalled();
  });

  it('accepts consecutive batches and invalidates the rest on a new document', async () => {
    const { full, hints } = fixture();
    const first = large();
    const second = large();
    full(1, first); await Promise.resolve();
    hints(1); hints(1, 1); hints(1, 1); hints(1, 4);
    full(2, second);
    hints(1, 2); hints(2, 1); hints(2);
    expect(vi.mocked(acceptLocalCodeHighlights).mock.calls).toEqual([
      [first, 'tape-1'], [first, 'tape-1'], [second, 'tape-2'],
    ]);
  });

  it('does not fetch grammars for ordinary or undersized documents', () => {
    const { full, load } = fixture();
    full(1, Array(1000).fill({ type: 'paragraph' }));
    full(2, [{ type: 'code', lang: 'ts' }]);
    expect(load).not.toHaveBeenCalled();
  });

  it('drops obsolete packets during import and still renders if the optional chunk fails', async () => {
    let resolve!: (fn: typeof acceptLocalCodeHighlights) => void;
    const load = vi.fn(() => new Promise<typeof acceptLocalCodeHighlights>(done => { resolve = done; }));
    const { full, hints } = fixture(load);
    const first = large();
    const next = large();
    full(1, first); hints(1); full(2, next); hints(2);
    expect(load).toHaveBeenCalledTimes(1);
    resolve(acceptLocalCodeHighlights); await Promise.resolve();
    expect(acceptLocalCodeHighlights).toHaveBeenCalledExactlyOnceWith(next, 'tape-2');
    const fail = fixture(vi.fn(async () => { throw new Error('offline'); }));
    fail.full(1, large()); fail.hints(1);
    await new Promise(done => setTimeout(done, 0));
    expect(fail.forwarded).toHaveLength(1);
  });

  it('never retains a document on a host without weak references', () => {
    const { full, hints, forwarded } = fixture();
    vi.stubGlobal('WeakRef', undefined);
    full(1, large()); hints(1);
    expect(forwarded).toHaveLength(1);
    expect(acceptLocalCodeHighlights).not.toHaveBeenCalled();
  });
});

describe('demo authoring menu data', () => {
  const capabilities = { interactive: true, static: true, ssr: true, offline: true } as const;

  const rating = defineLocalComponent({
    id: 'demo/rating',
    name: 'demo-rating',
    version: '1.0.0',
    protocol: 'rhemlet-component/v1',
    form: 'leaf',
    props: {
      label: {
        kind: 'string',
        required: true,
        description: { en: 'Visible rating label', zh: '可见的评分标签' },
      },
    },
    bindings: {
      value: {
        kind: 'number',
        family: 'number',
        bind: 'bind',
        initial: 'initial',
        initialRule: 'nearest-zero',
      },
    },
    capabilities,
    authoring: {
      title: { en: 'Demo rating', zh: '演示评分' },
      description: { en: 'A demo extension control.', zh: '演示用扩展控件。' },
      category: 'input',
      insertText: '<demo-rating bind="{{bind:score}}" label="Rating">',
    },
  });

  const hint = defineLocalComponent({
    id: 'demo/hint',
    name: 'demo-hint',
    version: '1.0.0',
    protocol: 'rhemlet-component/v1',
    form: 'container',
    props: {},
    structure: { rule: 'any', label: 'none' },
    capabilities,
    authoring: {
      title: { en: 'Demo hint', zh: '演示提示' },
      description: { en: 'A demo extension container.', zh: '演示用扩展容器。' },
      category: 'hint',
      insertText: '<demo-hint>\n\n</demo-hint>',
    },
  });

  const options = { config: createLocalConfig({ components: [rating, hint] }) };

  it('derives defaults and registered extensions from one catalog', () => {
    const catalog = createLocalComponentCatalogForOptions(options, 'en');
    expect(catalog).toHaveLength(39);
    const groups = localComponentCatalogGroups(catalog);
    expect(groups.find(group => group.id === 'input')?.entries.some(entry => entry.name === 'demo-rating')).toBe(true);
    expect(groups.find(group => group.id === 'hint')?.entries.some(entry => entry.name === 'demo-hint')).toBe(true);
  });

  it('shows localized titles and property help in the picker data', () => {
    const zh = createLocalComponentCatalogForOptions(options, 'zh');
    const entry = zh.find(item => item.name === 'demo-rating');
    expect(entry?.title).toBe('演示评分');
    expect(entry?.props.label.description).toBe('可见的评分标签');
    expect(localComponentHelp(entry!)).toContain('可见的评分标签');
  });

  it('searches and inserts an extension with a fresh binding', () => {
    const catalog = createLocalComponentCatalogForOptions(options, 'en');
    expect(filterLocalComponentCatalog(catalog, { query: 'demo rating' }).map(entry => entry.name))
      .toContain('demo-rating');

    const first = insertLocalComponentFromOptions(options, 'demo/rating', '', { start: 0, end: 0 }, 'en');
    expect(first.value).toContain('bind="score"');
    const second = insertLocalComponentFromOptions(
      options,
      'demo/rating',
      first.value,
      { start: first.value.length, end: first.value.length },
      'en',
    );
    expect(second.value).toContain('bind="score2"');
  });
});

/**
 * The playground renders compiler/runtime diagnostics through
 * `formatLocalDiagnostic` while leaving the structured fields untouched. These
 * checks use the built public package, the same import path as the demo.
 */
describe('playground diagnostic display contract', () => {
  it('switches display language without changing code, severity or range', () => {
    const result = compileLocal('{{ absent }}');
    expect(result.ok).toBe(false);
    const diagnostic = result.diagnostics[0] as Diagnostic;
    const english = formatLocalDiagnostic(diagnostic, 'en');
    const chinese = formatLocalDiagnostic(diagnostic, 'zh');

    expect(english).toContain('undeclared parameter');
    expect(chinese).toContain('未声明');
    expect(chinese).not.toBe(english);

    // The demo keys diagnostics and their source positions by these fields; a
    // language switch must not invalidate the worker cache or navigation.
    expect(formatLocalDiagnostic(diagnostic, 'en')).toBe(english);
    expect(diagnostic.code).toBe('local.binding.unknown');
    expect(diagnostic.severity).toBe('error');
    expect(diagnostic.range.start).toBeGreaterThanOrEqual(0);
    expect(diagnostic.line).toBe(1);
  });

  it('falls back to the original host message for unknown codes', () => {
    const hostDiagnostic: Diagnostic = {
      code: 'host.custom',
      message: 'Host-owned message',
      severity: 'warning',
      range: { start: 4, end: 8 },
      line: 2,
      column: 3,
    };
    expect(formatLocalDiagnostic(hostDiagnostic, 'zh')).toBe('Host-owned message');
  });

  it('counts emoji as one code point for the shared length rule', () => {
    expect(countLocalCodePoints('😀')).toBe(1);
    expect(countLocalCodePoints('👩‍💻')).toBe(3);
    expect(countLocalCodePoints('\ud800')).toBe(1);
  });
});

describe('demo copy dictionaries', () => {
  function shapeOf(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(shapeOf);
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.keys(value).sort().map(key => [key, shapeOf((value as Record<string, unknown>)[key])]),
      );
    }
    return typeof value;
  }

  it('has the same recursive shape in English and Chinese', () => {
    expect(shapeOf(COPY.zh)).toEqual(shapeOf(COPY.en));
  });

  it('defaults to English and resolves both languages', () => {
    expect(DEFAULT_LANGUAGE).toBe('en');
    expect(copyFor('en')).toBe(COPY.en);
    expect(copyFor('zh')).toBe(COPY.zh);
    expect(pick('en', 'English', '中文')).toBe('English');
    expect(pick('zh', 'English', '中文')).toBe('中文');
    expect(COPY.en.htmlLang).toBe('en');
    expect(COPY.zh.htmlLang).toBe('zh-CN');
    expect(COPY.en.languageToggle.ariaLabel).toBe('Switch to Chinese');
    expect(COPY.zh.languageToggle.ariaLabel).toBe('切换到英文');
  });

  it('formats status and diagnostics in both languages', () => {
    expect(COPY.en.status.compiled(2, 15, false)).toBe('Compiled · 2 diagnostics');
    expect(COPY.zh.status.compiled(2, 15, false)).toBe('已编译 · 2 条诊断');
    expect(COPY.en.editor.position(2, 4)).toBe('Line 2 · Column 4');
    expect(COPY.zh.editor.position(2, 4)).toBe('第 2 行 · 第 4 列');
  });
});

describe('initialThemeMode', () => {
  const globals = globalThis as unknown as { window?: unknown };
  const originalWindow = globals.window;

  function withStoredTheme(value: string | null) {
    globals.window = {
      localStorage: { getItem: (key: string) => (key === THEME_STORAGE_KEY ? value : null) },
    };
  }

  afterEach(() => {
    if (originalWindow === undefined) delete globals.window;
    else globals.window = originalWindow;
  });

  it('restores explicit choices and treats missing, system or unknown values as system', () => {
    withStoredTheme('dark');
    expect(initialThemeMode()).toBe('dark');
    withStoredTheme('light');
    expect(initialThemeMode()).toBe('light');
    withStoredTheme('system');
    expect(initialThemeMode()).toBe('system');
    withStoredTheme(null);
    expect(initialThemeMode()).toBe('system');
    withStoredTheme('sepia');
    expect(initialThemeMode()).toBe('system');
  });
});

describe('HTML capability options and export dialog', () => {
  const EMPTY_DOCUMENT: LocalDocument = {
    syntax: 'local',
    source: '<p>Native HTML</p>',
    nodes: [],
    initialState: {},
    bindings: {},
  };

  /** Capability fields read structurally so the check survives either engine build. */
  interface CapabilityFields {
    html?: unknown;
    capabilities?: { styles?: readonly unknown[]; scripts?: readonly unknown[] };
  }

  /**
   * Whether the compile result kept the author stylesheet. A mixed document
   * records it under `capabilities`; a legacy whole-document result carries the
   * sanitized `html` policy. Both mean the CSS grant reached the compiler.
   */
  function recordsCss(document: LocalDocument): boolean {
    const fields = document as unknown as CapabilityFields;
    return (fields.capabilities?.styles?.length ?? 0) > 0 || fields.html !== undefined;
  }

  function recordsJavaScript(document: LocalDocument): boolean {
    return ((document as unknown as CapabilityFields).capabilities?.scripts?.length ?? 0) > 0;
  }

  function flatten(nodes: LocalNode[]): LocalNode[] {
    return nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);
  }

  function compile(source: string, compileOptions?: LocalCompileOptions): LocalDocument {
    const result = compileLocal(source, compileOptions);
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    return result.document;
  }

  function htmlOptions(overrides: Partial<DemoHtmlOptions> = {}): DemoHtmlOptions {
    return { ...DEFAULT_HTML_OPTIONS, ...overrides };
  }

  const CONVERTED = toCompileOptions(htmlOptions())!;

  describe('HTML capability options', () => {
    it('starts with CSS granted and author JavaScript and extended HTML disabled', () => {
      expect(DEFAULT_HTML_OPTIONS).toEqual({
        enableCss: true,
        enableJavaScript: false,
        enableExtendedHtml: false,
      });
      expect(freshHtmlOptions()).toEqual(DEFAULT_HTML_OPTIONS);
      expect(isDefaultHtmlOptions(DEFAULT_HTML_OPTIONS)).toBe(true);
      expect(isDefaultHtmlOptions(htmlOptions({ enableCss: false }))).toBe(false);
    });

    it('always writes the three flags so an explicit false is kept', () => {
      expect(toCompileOptions(undefined)).toBeUndefined();
      expect(CONVERTED).toEqual({
        enableCss: true,
        enableJavaScript: false,
        enableExtendedHtml: false,
      });
      expect(toCompileOptions({ enableCss: false })).toEqual({
        enableCss: false,
        enableJavaScript: false,
        enableExtendedHtml: false,
      });
      expect(toCompileOptions({ enableJavaScript: true })).toEqual({
        enableCss: true,
        enableJavaScript: true,
        enableExtendedHtml: false,
      });
    });

    it('keeps compile limits while converting the switches', () => {
      expect(toCompileOptions({ ...htmlOptions({ enableExtendedHtml: true }), limits: { maxSyntaxNodes: 42 } }))
        .toEqual({
          enableCss: true,
          enableJavaScript: false,
          enableExtendedHtml: true,
          limits: { maxSyntaxNodes: 42 },
        });
    });

    it('passes only capability flags as mount grants', () => {
      expect(toCapabilityGrants(undefined)).toBeUndefined();
      expect(toCapabilityGrants(CONVERTED)).toEqual({
        enableCss: true,
        enableJavaScript: false,
        enableExtendedHtml: false,
      });
      // Compile-only fields never become mount grants.
      expect(toCapabilityGrants({
        ...toCompileOptions({ enableCss: false }),
        limits: { maxSyntaxNodes: 42 },
      })).toEqual({
        enableCss: false,
        enableJavaScript: false,
        enableExtendedHtml: false,
      });
    });

    it('gives each capability switch its own compile key', () => {
      const key = localCompileOptionsKey;
      // An omitted flag and the same explicit value are the same permission.
      expect(key(CONVERTED)).toBe(key(undefined));
      // Turning CSS off is not the default: the package default is CSS on.
      expect(key(toCompileOptions({ enableCss: false }))).not.toBe(key(undefined));
      expect(key(toCompileOptions({ enableJavaScript: true }))).not.toBe(key(undefined));
      expect(key(toCompileOptions({ enableExtendedHtml: true }))).not.toBe(key(undefined));
      const keys = [
        toCompileOptions({ enableCss: false }),
        toCompileOptions({ enableJavaScript: true }),
        toCompileOptions({ enableExtendedHtml: true }),
      ].map(granted => key(granted));
      expect(new Set(keys).size).toBe(keys.length);
    });

    it('records author styles only while CSS is granted', () => {
      const source = '<css>\nh1 { color: red; }\n</css>\n\n# Heading';
      const withCss = compileLocal(source, CONVERTED);
      const withoutCss = compileLocal(source, toCompileOptions({ enableCss: false }));
      expect(withCss.ok).toBe(true);
      expect(withoutCss.ok).toBe(true);
      if (withCss.ok && withoutCss.ok) {
        expect(recordsCss(withCss.document)).toBe(true);
        expect(recordsCss(withoutCss.document)).toBe(false);
        expect(withCss.document.bindings).toEqual({});
        expect(withoutCss.document.bindings).toEqual({});
      }
    });

    it('withholds author scripts but keeps bindings when JavaScript is off', () => {
      const source = '<number label="Amount" bind="amount" initial="2" min="0" max="20">\n\n<javascript>\nawait rmd.set("amount", 4)\n</javascript>';
      const withheld = compileLocal(source, toCompileOptions({ enableCss: false, enableJavaScript: false }));
      expect(withheld.ok).toBe(true);
      if (withheld.ok) {
        expect(recordsJavaScript(withheld.document)).toBe(false);
        expect(Object.keys(withheld.document.bindings)).toEqual(['amount']);
        expect(withheld.document.initialState.amount).toBe(2);
      }
    });

    it('keeps bindings available when no optional capability is granted', () => {
      const source = '<number label="Amount" bind="amount" initial="2" min="0" max="20">\n\nValue: {{ amount }}';
      const safe = compileLocal(source);
      const explicit = compileLocal(source, toCompileOptions({ enableCss: false }));
      expect(safe.ok).toBe(true);
      expect(explicit.ok).toBe(true);
      if (safe.ok && explicit.ok) {
        expect(Object.keys(safe.document.bindings)).toEqual(['amount']);
        expect(Object.keys(explicit.document.bindings)).toEqual(['amount']);
      }
    });
  });

  describe('capability switches in the preview session', () => {
    const SLIDER = '<slider bind="people" label="People" initial="2" min="1" max="20">';

    function control(document: LocalDocument, bind: string): LocalNode {
      const node = flatten(document.nodes).find(item => item.attrs?.bind === bind);
      if (!node) throw new Error(`Missing binding ${bind}`);
      return node;
    }

    it('keeps the same binding value while CSS and extended HTML are toggled', () => {
      const session = new PreviewStateSession();
      const first = compile(SLIDER, toCompileOptions({ enableCss: true }));
      const active = session.open(first);
      expect(active.runtime.snapshot().state.people).toBe(2);
      active.runtime.set(control(first, 'people'), 12);
      active.release();

      for (const nextOptions of [
        toCompileOptions({ enableCss: false }),
        toCompileOptions({ enableCss: false, enableExtendedHtml: true }),
        toCompileOptions({ enableCss: true, enableExtendedHtml: true }),
        toCompileOptions({ enableCss: true }),
      ]) {
        const document = compile(SLIDER, nextOptions);
        const lease = session.open(document);
        expect(lease.runtime.snapshot().state.people).toBe(12);
        expect(session.currentState(document)?.people).toBe(12);
        lease.release();
      }
    });

    it('keeps the reader value when a granted script is switched off', () => {
      const source = `${SLIDER}\n\n<javascript>\nawait rmd.set("people", 10)\n</javascript>`;
      const session = new PreviewStateSession();
      const granted = compile(source, toCompileOptions({ enableJavaScript: true }));
      expect(recordsJavaScript(granted)).toBe(true);
      const active = session.open(granted);
      active.runtime.set(control(granted, 'people'), 12);
      active.release();
      // Withholding the script leaves ordinary Rhemlet state alone: the still-valid
      // reader value survives, while no script session is created for the mount.
      const withheld = compile(source, toCompileOptions({ enableCss: false }));
      expect(recordsJavaScript(withheld)).toBe(false);
      expect(Object.keys(withheld.bindings)).toEqual(['people']);
      const next = session.open(withheld);
      expect(next.runtime.snapshot().state.people).toBe(12);
      next.release();
    });
  });

  describe('export dialog with capability switches', () => {
    function exportMarkup(props: {
      compileOptions?: LocalCompileOptions;
      currentState: Readonly<Record<string, never>> | null;
      language?: 'en' | 'zh';
    }) {
      return renderToStaticMarkup(
        <LanguageProvider language={props.language ?? 'en'}>
          <ExportDialog
            imageAssets={[]} imageBusy={false} imageError={null} imageStorageError={false}
            onImageFiles={() => {}} onRemoveImage={() => {}}
            open
            source="# Hello"
            baseName="demo"
            document={{ ...EMPTY_DOCUMENT, source: '# Hello' }}
            currentState={props.currentState}
            pending={false}
            compileError={null}
            compileOptions={props.compileOptions}
            dark={false}
            onClose={() => {}}
            onDownloadMarkdown={() => {}}
          />
        </LanguageProvider>,
      );
    }

    it('offers the same parameters, images and state export on the default route', () => {
      const markup = exportMarkup({ compileOptions: CONVERTED, currentState: {} });
      expect(markup).toContain(COPY.en.exportDialog.noParameters);
      expect(markup).toContain(COPY.en.exportDialog.imageNone);
      expect(markup).toContain(COPY.en.exportDialog.rmd);
      expect(markup).toContain(COPY.en.exportDialog.md);
      expect(markup).toContain(COPY.en.exportDialog.exportState);
      expect(markup).not.toContain(COPY.en.exportDialog.exportStateUnavailable);
    });

    it('keeps the current-preview baseline available with any capability grant', () => {
      const markup = exportMarkup({
        compileOptions: toCompileOptions({ enableCss: false, enableJavaScript: true }),
        currentState: {},
      });
      expect(markup).toContain(COPY.en.exportDialog.currentPreview);
      expect(markup).not.toContain(COPY.en.exportDialog.currentUnavailable);
      expect(markup).not.toContain(COPY.en.exportDialog.exportStateUnavailable);
    });

    it('disables the current-preview baseline only when no preview state is running', () => {
      const markup = exportMarkup({ compileOptions: CONVERTED, currentState: null });
      expect(markup).toContain(COPY.en.exportDialog.currentUnavailable);
      expect(markup).toContain(COPY.en.exportDialog.exportStateUnavailable);
    });

    it('omits the retired whole-document HTML wording in both locales', () => {
      for (const language of ['en', 'zh'] as const) {
        const markup = exportMarkup({ compileOptions: CONVERTED, currentState: {}, language });
        const notice = language === 'en' ? 'Native HTML mode is active' : '当前为原生 HTML 模式';
        expect(markup).not.toContain(notice);
      }
    });
  });

  describe('document tree context menu actions', () => {
    it('returns creation, import and conditional export actions on the Documents root', () => {
      expect(treeContextActionIds({ kind: 'root', hasDocuments: false })).toEqual(['new-file', 'new-folder', 'import-folder']);
      expect(treeContextActionIds({ kind: 'root', hasDocuments: true })).toEqual([
        'new-file', 'new-folder', 'import-folder', 'export-rmd', 'export-md',
      ]);
    });

    it('returns create, rename and trash actions for active documents and folders', () => {
      expect(treeContextActionIds({
        kind: 'document', id: 'doc-1', name: 'Notes', folderId: null, trashed: false,
      })).toEqual(['new-file', 'new-folder', 'rename', 'trash']);
      expect(treeContextActionIds({
        kind: 'folder', id: 'dir-1', name: 'Work', trashed: false, hasDocuments: false,
      })).toEqual(['new-file', 'new-folder', 'import-folder', 'rename', 'trash']);
      expect(treeContextActionIds({
        kind: 'folder', id: 'dir-1', name: 'Work', trashed: false, hasDocuments: true,
      })).toEqual(['new-file', 'new-folder', 'import-folder', 'export-rmd', 'export-md', 'rename', 'trash']);
    });

    it('returns both formats for the toolbar export picker', () => {
      expect(treeContextActionIds({ kind: 'export-picker', folderId: null })).toEqual(['export-rmd', 'export-md']);
    });

    it('returns restore and permanent delete actions for trashed items', () => {
      expect(treeContextActionIds({
        kind: 'document', id: 'doc-2', name: 'Old', folderId: null, trashed: true,
      })).toEqual(['restore', 'delete']);
      expect(treeContextActionIds({
        kind: 'folder', id: 'dir-2', name: 'Archive', trashed: true,
      })).toEqual(['restore', 'delete']);
    });

    it('offers empty-trash only when Trash is non-empty', () => {
      expect(treeContextActionIds({ kind: 'trash', hasItems: false })).toEqual([]);
      expect(treeContextActionIds({ kind: 'trash', hasItems: true })).toEqual(['empty-trash']);
    });
  });

  describe('batch folder import and zip export', () => {
    const fakeFile = (relativePath: string, content: string, size = Buffer.byteLength(content)) => ({
      name: relativePath.split('/').pop() ?? relativePath,
      webkitRelativePath: relativePath,
      size,
      text: async () => content,
    });

    it('filters supported markdown files, skips hidden/ignored directories and oversized files', async () => {
      const plan = await planFolderImport([
        fakeFile('notes/intro.rmd', '# Intro'),
        fakeFile('notes/sub/guide.md', '# Guide'),
        fakeFile('notes/.git/config.md', 'ignored'),
        fakeFile('notes/node_modules/pkg/README.md', 'ignored'),
        fakeFile('notes/image.png', 'binary'),
        fakeFile('notes/huge.md', 'x', MAX_BATCH_IMPORT_FILE_BYTES + 1),
      ]);

      expect(plan.entries).toEqual([
        { folders: ['notes'], name: 'intro', source: '# Intro' },
        { folders: ['notes', 'sub'], name: 'guide', source: '# Guide' },
      ]);
      expect(plan.skippedUnsupported).toBe(3);
      expect(plan.skippedLarge).toBe(1);
      expect(plan.skippedOverLimit).toBe(0);
    });

    it('imports nested folders into DocumentLibrary and exports active documents as .rmd/.md ZIP', async () => {
      const library = new DocumentLibrary({ saveDelay: 0 });
      const plan = await planFolderImport([
        fakeFile('course/01-intro.rmd', '# 第一章'),
        fakeFile('course/labs/lab1.md', '# 实验 1'),
      ]);
      const imported = applyFolderImport(library, plan.entries, null);
      expect(imported.importedCount).toBe(2);
      expect(imported.folderCount).toBe(2);
      expect(imported.firstDocumentId).toBeTruthy();

      const trashed = library.createDocument({ name: 'Deleted note', source: 'gone' })!;
      library.trashDocument(trashed.id);

      const snapshot = library.getSnapshot();
      const rmdEntries = collectExportFiles(snapshot, 'rmd', null);
      expect(rmdEntries).toEqual([
        { path: 'course/01-intro.rmd', content: '# 第一章' },
        { path: 'course/labs/lab1.rmd', content: '# 实验 1' },
      ]);

      const mdEntries = collectExportFiles(snapshot, 'md', imported.rootFolderIds[0]);
      expect(mdEntries).toEqual([
        { path: 'course/01-intro.md', content: '# 第一章' },
        { path: 'course/labs/lab1.md', content: '# 实验 1' },
      ]);

      const zip = createZipArchive(rmdEntries);
      const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
      // Local file header + End of Central Directory signatures
      expect(view.getUint32(0, true)).toBe(0x04034b50);
      expect(view.getUint32(zip.byteLength - 22, true)).toBe(0x06054b50);
      expect(view.getUint16(zip.byteLength - 12, true)).toBe(2);
      const decoded = new TextDecoder().decode(zip);
      expect(decoded).toContain('course/01-intro.rmd');
      expect(decoded).toContain('# 第一章');
      expect(decoded).toContain('course/labs/lab1.rmd');
    });
  });
});
