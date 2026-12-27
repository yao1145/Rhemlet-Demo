import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gunzipSync } from 'node:zlib';
import {
  compileLocal,
  createLocalStateFile,
  localCompileOptionsKey,
  type Diagnostic,
  type LocalCompileOptions,
  type LocalDocument,
} from '@rhemlet/engine';
import { createDiagnosticReport, emitLocalDiagnostic, emitLocalTrace } from '@rhemlet/engine/observability';
import { parse, parseFragment, serializeOuter, type DefaultTreeAdapterTypes } from 'parse5';
import { host } from '../extensions';
import {
  DiagnosticJournal,
  createDiagnosticScope,
  createScopedObserver,
  latestExportFailureId,
  selectReportObservations,
  type ScopedObservation,
} from '../src/compilation/diagnostic-scope';
import { ExportAttempt, exportFailureDiagnostic } from '../src/export/export-attempt';
import {
  buildShareableHtml,
  countDocumentImages,
  countParameterDifferences,
  deriveDocumentTitle,
  documentUsesExtensionBundle,
  readPackageVersion,
  resolveShareableAssetPlan,
  supportsExportProfiles,
} from '../src/export/export-html';
import { createImageAsset } from '../src/images/image-assets';
import { getDemoHost } from '../src/settings/component-mode';

function compileDoc(source: string, options?: LocalCompileOptions): LocalDocument {
  const result = compileLocal(source, options);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.document;
}

function compileWithMode(source: string, componentMode: 'default' | 'minimal'): LocalDocument {
  return compileDoc(source, getDemoHost(componentMode).compileOptions);
}

function stateFile(
  document: LocalDocument,
  state: Parameters<typeof createLocalStateFile>[1] = {},
  generator = { name: 'test', version: '1' },
) {
  return createLocalStateFile(document, state, generator);
}

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';

function createPngAsset(url = 'images/photo.png') {
  const bytes = Uint8Array.from(atob(PNG_BASE64), char => char.charCodeAt(0));
  return createImageAsset(new File([bytes], 'photo.png', { type: 'image/png' }), url);
}

function elementsByTag(node: DefaultTreeAdapterTypes.Node, tag: string): DefaultTreeAdapterTypes.Element[] {
  return [
    ...('tagName' in node && node.tagName === tag ? [node as DefaultTreeAdapterTypes.Element] : []),
    ...('childNodes' in node ? node.childNodes.flatMap(child => elementsByTag(child, tag)) : []),
  ];
}

// Parse the document so strings inside the bundled runtime are not counted as
// image elements. KaTeX includes an image builder even when no formula uses it.
function renderedImageTags(html: string): string[] {
  return elementsByTag(parse(html), 'img').map(node => serializeOuter(node));
}

describe('shareable HTML helpers', () => {
  it('derives the title from the first heading plain text', () => {
    const document = compileDoc('# **Bold** and `code` heading\n\nBody copy');
    expect(deriveDocumentTitle(document)).toBe('Bold and code heading');
  });

  it('falls back to the stable title when no heading exists', () => {
    expect(deriveDocumentTitle(compileDoc('Just prose.'))).toBe('Rhemlet document');
  });

  it('counts image nodes throughout the compiled tree', () => {
    const document = compileDoc(['![One](images/one.png)', '', '> ![Nested](images/nested.png)'].join('\n'));
    expect(countDocumentImages(document)).toBe(2);
    expect(countDocumentImages(compileDoc('No images here.'))).toBe(0);
  });

  it('counts differing exported parameters, including arrays', () => {
    const initial = { count: 1, name: 'Ann', tags: ['a', 'b'], internal: 'x' };
    const publicNames = ['count', 'name', 'tags'];
    expect(countParameterDifferences(initial, { ...initial }, publicNames)).toBe(0);
    expect(countParameterDifferences(initial, { ...initial, count: 2, tags: ['a', 'b'] }, publicNames)).toBe(1);
    expect(countParameterDifferences(initial, { ...initial, tags: ['b', 'a'] }, publicNames)).toBe(1);
    expect(countParameterDifferences(initial, { ...initial, tags: ['a'] }, publicNames)).toBe(1);
    expect(countParameterDifferences(
      initial,
      { count: 1, tags: ['a', 'b'], internal: 'changed' },
      publicNames,
    )).toBe(1);
  });

  it('reads the generator version from package JSON without throwing', () => {
    expect(readPackageVersion('{"name":"demo","version":"1.2.3"}')).toBe('1.2.3');
    expect(readPackageVersion('{}')).toBe('0.0.0');
    expect(readPackageVersion('not json')).toBe('0.0.0');
  });
});

describe('browser export of HTML tables', () => {
  it.each(['interactive', 'static'] as const)('preserves normalized merged cells and current state in %s output', async mode => {
    const source = '<counter bind="n" label="N" initial="2">\n\n<table><caption>Values</caption><tr><th colspan="2">Header</th></tr><tr><td>Current</td><td>{{ n }}</td></tr></table>';
    const state = stateFile(compileDoc(source), { n: 5 });
    const stages: string[] = [];
    const result = await buildShareableHtml({
      source,
      state,
      mode,
      onStage(stage) {
        stages.push(stage);
        throw new Error('observer failure');
      },
    });
    expect(stages).toEqual(['compile', 'assets', 'render']);
    const tree = parseFragment(result.html);
    expect(elementsByTag(tree, 'table')).toHaveLength(1);
    expect(elementsByTag(tree, 'tbody')).toHaveLength(1);
    expect(elementsByTag(tree, 'th')[0].attrs).toContainEqual({ name: 'colspan', value: '2' });
    expect(result.html.includes('>5</span>')).toBe(true);
  }, 30_000);
});

describe('HTML delivery profiles', () => {
  it('keeps old engines honest, or serves the same pre-rendered formula with two asset policies', async () => {
    const source = '# Identity\n\n$$ x^2 + y^2 $$';
    const options = { source, state: stateFile(compileDoc(source)), mode: 'static' } as const;
    if (!supportsExportProfiles) {
      await expect(buildShareableHtml({ ...options, profile: 'simplify' })).rejects.toThrow('Choose Full');
      expect((await buildShareableHtml(options)).html).not.toContain('<link rel="stylesheet"');
      return;
    }
    const full = await buildShareableHtml(options);
    const slim = await buildShareableHtml({ ...options, profile: 'simplify' });
    expect(full.resolvedProfile).toMatchObject({ profile: 'full', assembly: 'static', requiresNetwork: false });
    expect(slim.resolvedProfile).toMatchObject({ profile: 'simplify', assembly: 'static', requiresNetwork: true });
    for (const document of [full, slim]) {
      const tree = parse(document.html);
      expect(elementsByTag(tree, 'math')).toHaveLength(1);
      expect(elementsByTag(tree, 'script')).toHaveLength(0);
    }
    expect(elementsByTag(parse(full.html), 'link')).toHaveLength(0);
    const links = elementsByTag(parse(slim.html), 'link');
    expect(links.filter(link => link.attrs.some(a => a.name === 'href' && /\/katex@\d+\.\d+\.\d+\/dist\/katex\.min\.css$/.test(a.value)))).toHaveLength(1);
    for (const link of links) expect(link.attrs.some(a => a.name === 'integrity' && a.value.startsWith('sha384-'))).toBe(true);
    expect(slim.html.length).toBeLessThan(full.html.length);
  });
  it.runIf(supportsExportProfiles)('does not link math for an ordinary form, or substitute the stock renderer for a site plugin', async () => {
    const source = '<slider bind="n" label="N" min="1" max="9" initial="3">\n\nValue: {{ n }}';
    const form = await buildShareableHtml({ source, state: stateFile(compileDoc(source), { n: 5 }), profile: 'simplify', mode: 'interactive' });
    expect(form.resolvedProfile).toMatchObject({ profile: 'simplify', assembly: 'basic' });
    expect(elementsByTag(parse(form.html), 'link').some(link => link.attrs.some(a => a.name === 'href' && a.value.includes('katex')))).toBe(false);
    const offline = await buildShareableHtml({ source, state: stateFile(compileDoc(source), { n: 5 }), mode: 'interactive' });
    expect(offline.resolvedProfile).toMatchObject({ profile: 'full', assembly: 'basic', requiresNetwork: false });
    expect(offline.html).not.toMatch(/@font-face\s*\{[^}]*font-family:\s*['"]?KaTeX_/i);
    const custom = '<discount-selector bind="rate" label="Rate" state-key="quote" initial="15">';
    const customDoc = compileWithMode(custom, 'default');
    const extension = await buildShareableHtml({ source: custom, state: stateFile(customDoc, customDoc.initialState),
      profile: 'simplify', mode: 'interactive' });
    expect(extension.resolvedProfile).toMatchObject({ profile: 'full', assembly: 'standard', requiresNetwork: false });
    expect(extension.resolvedProfile?.reason).toBeTruthy();
    expect(extension.html).toContain('data-discount-static');
  }, 30_000);
  it.runIf(supportsExportProfiles)('retries with the full assets when a valid runtime snapshot cannot be sealed', async () => {
    const source = `<slider bind="n" label="N" initial="3">\n\n![Inline](data:image/png;base64,${PNG_BASE64})`;
    const doc = compileDoc(source);
    const output = await buildShareableHtml({ source, state: stateFile(doc, doc.initialState), mode: 'interactive', profile: 'simplify' });
    expect(output.resolvedProfile).toMatchObject({ profile: 'full', assembly: 'standard', requiresNetwork: false });
    expect(output.resolvedProfile?.reason).toMatch(/precompiled/);
    expect(renderedImageTags(output.html)).toHaveLength(1);
  });
  it.runIf(supportsExportProfiles)('keeps an interactive offline fallback if a compact asset cannot be downloaded', async () => {
    vi.resetModules();
    vi.doMock('virtual:rhemlet-export-profiles', async () => {
      const actual = await vi.importActual<typeof import('virtual:rhemlet-export-profiles')>('virtual:rhemlet-export-profiles');
      return { exportProfiles: { ...actual.exportProfiles, runtime: async () => { throw new Error('missing chunk'); } } };
    });
    try {
      const { buildShareableHtml: build } = await import('../src/export/export-html');
      const source = '<slider bind="n" label="N" initial="3">';
      const doc = compileDoc(source);
      const output = await build({ source, state: stateFile(doc, doc.initialState), mode: 'interactive', profile: 'simplify' });
      expect(output.resolvedProfile).toMatchObject({ profile: 'full', assembly: 'standard', requiresNetwork: false,
        reason: 'The smaller export assets could not be loaded.' });
    } finally { vi.doUnmock('virtual:rhemlet-export-profiles'); vi.resetModules(); }
  });
});

describe('browser image HTML export', () => {
  const imageSource = '# With images\n\n![Photo](images/photo.png)\n\n![Again](images/photo.png)';
  const imageState = stateFile(compileDoc(imageSource));

  it.each(['static', 'interactive'] as const)('renders embedded PNGs without a file manifest in %s HTML', async mode => {
    const source = `![Inline](data:image/png;base64,${PNG_BASE64})`;
    const output = await buildShareableHtml({ source, state: stateFile(compileDoc(source)), mode });
    expect(output.imageCount).toBe(1);
    expect(renderedImageTags(output.html)[0]).toContain(`src="data:image/png;base64,${PNG_BASE64}"`);
  });

  it.each(['static', 'interactive'] as const)('preserves aligned HTML containers around images in %s exports', async mode => {
    const aligned = '# Aligned image\n\n<div align="center">你好\n\n![Photo](images/photo.png)\n</div>';
    const compiled = compileLocal(aligned);
    if (!compiled.ok) throw new Error('aligned fixture failed');
    expect(compiled.diagnostics).toEqual([]);
    const asset = await createPngAsset();
    const output = await buildShareableHtml({
      source: aligned,
      state: stateFile(compiled.document),
      mode,
      imageAssets: [asset],
    });
    expect(/<div align="center">/.test(output.html)).toBe(true);
    expect(output.imageCount).toBe(1);
    const imageTags = renderedImageTags(output.html);
    expect(imageTags).toHaveLength(1);
    expect(imageTags[0]).toContain(`src="${asset.dataUrl}"`);
  });

  it('reports missing resources rather than exporting broken image references', async () => {
    await expect(buildShareableHtml({ source: imageSource, state: imageState, mode: 'static' }))
      .rejects.toThrow('images/photo.png');
  });

  it.each(['static', 'interactive'] as const)('inlines verified images in %s markup and runtime payload', async mode => {
    const asset = await createPngAsset();
    const result = await buildShareableHtml({
      source: imageSource,
      state: imageState,
      mode,
      imageAssets: [asset, { ...asset, url: 'unused.png' }],
    });
    expect(result.imageCount).toBe(2);
    const imageTags = renderedImageTags(result.html);
    expect(imageTags).toHaveLength(2);
    for (const tag of imageTags) expect(tag).toContain(`src="${asset.dataUrl}"`);
    expect(result.html).not.toContain('unused.png');
    if (mode === 'interactive') {
      expect(result.html).toContain('"images":{"images/photo.png":"data:image/png;base64,');
    } else {
      expect(result.html).not.toMatch(/<script\b/);
    }
  });

  it('rejects a forged manifest at the export boundary', async () => {
    await expect(buildShareableHtml({
      source: imageSource,
      state: imageState,
      mode: 'static',
      imageAssets: [
        { url: 'images/photo.png', name: 'bad.png', mime: 'image/png', size: 4, dataUrl: 'data:image/png;base64,ZXZpbA==' },
      ],
    })).rejects.toThrow();
  });
});

describe('Demo component profiles', () => {
  it('switches the builtin registry while retaining discovered packages', () => {
    const full = getDemoHost('default');
    const minimal = getDemoHost('minimal');
    expect(full.config.registry.some(item => item.name === 'counter')).toBe(true);
    expect(minimal.config.registry.some(item => item.name === 'counter')).toBe(false);
    expect(minimal.config.registry.map(item => item.name)).toEqual(expect.arrayContaining(['jump', 'anchor']));
    expect(minimal.config.components.length).toBeGreaterThan(0);
    expect(minimal.config.components).toEqual(full.config.components);
    expect(minimal.config.themes).toEqual(full.config.themes);
  });

  it('routes preparation and the build through the same export payload', () => {
    const plain = compileWithMode('# Plain\n\n<number bind="qty" label="Quantity" initial="2">', 'default');
    const minimal = compileWithMode('# Minimal\n\n<number bind="qty" label="Quantity" initial="2">', 'minimal');
    // Discovered themes are not guaranteed in every test host; only assert on
    // one when the installed configuration actually carries it.
    const customTheme = getDemoHost('default').config.themes.find(theme => theme.name !== 'default');

    expect(documentUsesExtensionBundle(plain, 'default')).toBe(false);
    expect(documentUsesExtensionBundle(minimal, 'minimal')).toBe(true);
    // No compiled document yet: fall back to the mode-level default.
    expect(documentUsesExtensionBundle(null, 'default')).toBe(false);
    if (customTheme) {
      const themed = compileWithMode(`<theme name="${customTheme.name}">\n\n# Themed`, 'default');
      expect(documentUsesExtensionBundle(themed, 'default')).toBe(true);
      expect(resolveShareableAssetPlan('interactive', 'default', true))
        .toEqual({ styles: 'base', runtime: false });
    }

    expect(resolveShareableAssetPlan('interactive', 'default', documentUsesExtensionBundle(plain, 'default')))
      .toEqual({ styles: 'base', runtime: true });
    expect(resolveShareableAssetPlan('interactive', 'minimal', documentUsesExtensionBundle(minimal, 'minimal')))
      .toEqual({ styles: 'minimal', runtime: false });
    // Static routes never need the runtime or a replay bundle.
    expect(resolveShareableAssetPlan('static', 'default', true))
      .toEqual({ styles: 'base', runtime: false });
  });

  it('selects the host for a used preset even without extension requirements', async () => {
    const source = '<discount-selector bind="rate" label="Rate" state-key="quote" initial="15">\n\nTotal: {{ 200 * (1 - rate / 100) }}';
    const document = compileWithMode(source, 'default');
    expect(document.extensions?.components ?? []).toHaveLength(0);
    expect(document.componentDefinitions?.some(d => d.name === 'discount-selector')).toBe(true);
    expect(documentUsesExtensionBundle(document)).toBe(true);
    const state = createLocalStateFile(document, document.initialState);
    for (const mode of ['static', 'interactive'] as const) {
      const { html } = await buildShareableHtml({ source, mode, state });
      expect(html).toContain('data-discount-static');
      expect(html).not.toContain('Unknown component &quot;discount-selector&quot;');
      const packed = /<script type="application\/rhemlet\+gzip" data-rhemlet-runtime>([A-Za-z0-9+/=]+)<\/script>/.exec(html);
      const runtime = packed ? gunzipSync(Buffer.from(packed[1], 'base64')).toString('utf8') : html;
      expect(runtime.includes('data-discount-previous')).toBe(mode === 'interactive');
      expect(html.includes('data-rhemlet-auto')).toBe(mode === 'interactive');
    }
    // A different preset profile cannot silently stand in for the installed host.
    await expect(buildShareableHtml({
      source, mode: 'interactive', state, compileOptions: getDemoHost('minimal').compileOptions,
    })).rejects.toThrow('not installed in the Demo');
  }, 30_000);

  it('renders PDF static HTML without extension config banners', async () => {
    const source = '# Clean PDF\n\nAmount <number bind="qty" label="Quantity" initial="2">: {{ qty }}';
    const document = compileWithMode(source, 'default');
    const state = createLocalStateFile(document, { qty: 7 });
    const { html } = await buildShareableHtml({ source, state, mode: 'static' });
    const body = html.split('</head>')[1] ?? '';
    expect(body).toContain('Clean PDF');
    expect(body).toContain('Amount');
    expect(body).not.toContain('local-extension-error');
    expect(body).not.toContain('The document compiler configuration differs');
  }, 30_000);

  it('does not assume matching component names mean the stock runtime is compatible', () => {
    const doc = compileWithMode('<number bind="qty" label="Quantity" initial="2">', 'default');
    const definition = doc.componentDefinitions!.find(item => item.name === 'number')!;
    expect(documentUsesExtensionBundle(doc)).toBe(false);
    for (const mismatch of [
      { id: 'other/number' },
      { version: '7.0.0' },
      { styles: ['alternative-number'] },
    ]) {
      expect(documentUsesExtensionBundle({ ...doc, componentDefinitions: [{ ...definition, ...mismatch }] })).toBe(true);
    }
  });

  it('exports the selected minimal registry and its state in both HTML modes', async () => {
    const source = '# Budget\n\n<jump to="total">Show total</jump>\n\n<number bind="qty" label="Quantity" initial="2">\n\n<anchor id="total">\n\nTotal {{ qty * 50 }}\n\n<counter label="Optional">';
    const { compileOptions } = getDemoHost('minimal');
    const state = createLocalStateFile(compileDoc(source, compileOptions), { qty: 3 });
    for (const mode of ['static', 'interactive'] as const) {
      const result = await buildShareableHtml({ source, state, mode, compileOptions, componentMode: 'minimal' });
      const body = result.html.split('</head>')[1];
      expect(body).toContain('150');
      expect(body).toContain('local-jump-static');
      expect(body).toContain('data-local-anchor');
      expect(body).toContain('&lt;counter');
      expect(body).not.toMatch(/class="[^"]*local-counter/);
      expect(body.includes('data-rhemlet-auto')).toBe(mode === 'interactive');
    }
  }, 30_000);
});

describe('registered Demo extensions in static export', () => {
  it('uses the installed renderer, CSS and attribution without caller wiring', async () => {
    const source = '# External game\n\n<tetris width="8">';
    const state = stateFile(compileDoc(source, { config: host.config }));
    const exported = await buildShareableHtml({ source, state, mode: 'static' });
    expect(exported.html).toContain('data-tetris-static');
    expect(exported.html).toContain('.local-document .rhm-tetris');
    expect(exported.html).toContain('original code written for this example');
    expect(exported.html).not.toMatch(/<script\b/);
  });
});

describe('export attempt lifecycle and diagnostics', () => {
  const SOURCE = '# Export lifecycle\n\nWorker boundary {{ 1 + 1 }}';
  const scope = createDiagnosticScope('export:lifecycle', 'Lifecycle', SOURCE, localCompileOptionsKey());

  function diagnostic(code: string, message = `Message for ${code}`): Diagnostic {
    return {
      code,
      message,
      severity: 'error',
      range: { start: 0, end: 0 },
      line: 1,
      column: 1,
    };
  }

  /** An attempt with a fixed trace id and a controllable task ownership. */
  function attempt(options: { current?: () => boolean; onObservation?: (observation: ScopedObservation) => void } = {}) {
    let clock = 1_000;
    let elapsed = 100;
    const observations: ScopedObservation[] = [];
    const created = new ExportAttempt({
      scope,
      traceId: 'export-lifecycle',
      isCurrent: options.current ?? (() => true),
      onObservation: (observation) => {
        observations.push(observation);
        options.onObservation?.(observation);
      },
      now: () => clock,
      elapsed: () => elapsed,
    });
    return {
      attempt: created,
      observations,
      advance(milliseconds: number) {
        clock += milliseconds;
        elapsed += milliseconds;
      },
    };
  }

  function events(observations: readonly ScopedObservation[]) {
    return observations.flatMap(observation => observation.kind === 'event' ? [observation.event] : []);
  }

  function diagnostics(observations: readonly ScopedObservation[]) {
    return observations.flatMap(observation => observation.kind === 'diagnostic' ? [observation.diagnostic] : []);
  }

  function archivedReport(observations: readonly ScopedObservation[]) {
    const journal = new DiagnosticJournal(scope);
    for (const observation of observations) journal.record(observation);
    const selection = selectReportObservations({
      scope,
      current: [],
      diagnostics: journal.diagnostics,
      events: journal.events,
    });
    return createDiagnosticReport(SOURCE, {
      diagnostics: selection.diagnostics,
      events: selection.events,
    });
  }

  describe('terminal state machine', () => {
    it('emits one start and one success end with status ok and the download stage', () => {
      const { attempt: run, observations, advance } = attempt();
      run.setStage('compile');
      run.setStage('render');
      run.setStage('download');
      advance(250);
      expect(run.succeed('ok')).toBe(true);

      const lifecycle = events(observations);
      expect(lifecycle.map(event => event.type)).toEqual(['export-start', 'export-end']);
      expect(lifecycle[1]).toMatchObject({
        traceId: 'export-lifecycle',
        status: 'ok',
        stage: 'download',
        durationMs: 250,
      });
      expect(lifecycle.every(event => event.traceId === 'export-lifecycle')).toBe(true);
      expect(run.done).toBe(true);
    });

    it('emits one failure with its diagnostics, status failed and the stage at failure', () => {
      const { attempt: run, observations, advance } = attempt();
      run.setStage('pdf');
      advance(40);
      const failure = diagnostic('local.export.failure');
      const compiler = diagnostic('local.binding.unknown');
      expect(run.fail(failure.code, [failure, compiler])).toBe(true);

      const lifecycle = events(observations);
      expect(lifecycle.map(event => event.type)).toEqual(['export-start', 'export-error']);
      expect(lifecycle[1]).toMatchObject({
        status: 'failed',
        stage: 'pdf',
        code: 'local.export.failure',
        durationMs: 40,
      });
      // The engine stamps phase and recoverable on the way to the observer.
      expect(diagnostics(observations).map(item => [item.code, item.phase])).toEqual([
        ['local.export.failure', 'export'],
        ['local.binding.unknown', 'semantic'],
      ]);
    });

    it('cancels once with status cancelled and keeps the stage that was running', () => {
      const { attempt: run, observations, advance } = attempt();
      run.setStage('compile');
      run.setStage('assets');
      run.setStage('pdf');
      advance(90);
      expect(run.cancel()).toBe(true);
      // Every later path of the same attempt is a no-op.
      expect(run.cancel()).toBe(false);
      expect(run.succeed('ok')).toBe(false);
      expect(run.fail('local.export.failure')).toBe(false);
      expect(run.setStage('download')).toBe(false);
      expect(run.stage).toBe('pdf');

      const lifecycle = events(observations);
      expect(lifecycle.map(event => event.type)).toEqual(['export-start', 'export-cancel']);
      expect(lifecycle[1]).toMatchObject({
        traceId: 'export-lifecycle',
        status: 'cancelled',
        stage: 'pdf',
        durationMs: 90,
      });
      expect(run.done).toBe(true);
    });

    it('does not cancel an attempt that already succeeded or failed', () => {
      const succeeded = attempt();
      succeeded.attempt.succeed('ok');
      expect(succeeded.attempt.cancel()).toBe(false);
      expect(events(succeeded.observations).map(event => event.type)).toEqual(['export-start', 'export-end']);

      const failed = attempt();
      failed.attempt.fail('local.export.failure');
      expect(failed.attempt.cancel()).toBe(false);
      expect(events(failed.observations).map(event => event.type)).toEqual(['export-start', 'export-error']);
    });

    it('drops late observations after cancel instead of archiving them', () => {
      const { attempt: run, observations } = attempt();
      run.setStage('bundle');
      emitLocalDiagnostic(run.observer, diagnostic('local.export.failure'));
      expect(run.cancel()).toBe(true);
      emitLocalDiagnostic(run.observer, diagnostic('late.export.failure'));
      expect(diagnostics(observations).map(item => item.code)).toEqual(['local.export.failure']);
      expect(events(observations).map(event => event.type)).toEqual(['export-start', 'export-cancel']);
    });

    it('reports the print path as printed once the print interaction finishes', () => {
      const { attempt: run, observations } = attempt();
      run.setStage('pdf');
      expect(run.succeed('printed')).toBe(true);

      expect(events(observations).map(event => event.type)).toEqual(['export-start', 'export-end']);
      expect(events(observations)[1]).toMatchObject({ status: 'printed', stage: 'pdf' });
    });

    it('stamps the scope and operation on every archived observation', () => {
      const { attempt: run, observations } = attempt();
      emitLocalDiagnostic(run.observer, diagnostic('local.binding.unknown'));
      run.cancel();

      expect(observations.every(observation => observation.scope === scope)).toBe(true);
      expect(observations.every(observation => observation.operationId === 'export-lifecycle')).toBe(true);
      expect(observations.every(observation => observation.origin === 'export')).toBe(true);
    });

    it('emits nothing once the caller has invalidated the task', () => {
      let current = false;
      const { attempt: run, observations } = attempt({ current: () => current });
      expect(run.cancel()).toBe(false);
      expect(run.succeed('ok')).toBe(false);
      expect(run.isCurrent()).toBe(false);
      expect(events(observations)).toEqual([]);

      current = true;
      const active = attempt();
      active.attempt.cancel();
      expect(events(active.observations)).toHaveLength(2);
    });
  });

  describe('diagnostic journal integration', () => {
    it('keeps a cancel under the same scope and clears an earlier export failure', () => {
      const journal = new DiagnosticJournal(scope);
      const failed = attempt();
      failed.attempt.fail('local.export.failure', [diagnostic('local.export.failure')]);
      for (const observation of failed.observations) journal.record(observation);
      expect(latestExportFailureId(scope, journal.events)).toBe('export-lifecycle');

      const cancelled = attempt();
      cancelled.attempt.cancel();
      for (const observation of cancelled.observations) journal.record(observation);
      expect(latestExportFailureId(scope, journal.events)).toBe(null);

      // Even when the event cap dropped the attempt's start, its cancel closes
      // the earlier failure instead of leaving it as the latest outcome.
      expect(latestExportFailureId(scope, [
        {
          scope,
          origin: 'export',
          operationId: 'export-lifecycle',
          event: { type: 'export-error', traceId: 'export-lifecycle', timestamp: 1 },
        },
        {
          scope,
          origin: 'export',
          operationId: 'export-lifecycle',
          event: { type: 'export-cancel', traceId: 'export-lifecycle', timestamp: 2, status: 'cancelled' },
        },
      ])).toBe(null);

      const selection = selectReportObservations({
        scope,
        current: [],
        diagnostics: journal.diagnostics,
        events: journal.events,
      });
      expect(selection.diagnostics).toEqual([]);
      expect(selection.events.map(event => event.type)).toEqual([
        'export-start',
        'export-error',
        'export-start',
        'export-cancel',
      ]);

      const report = createDiagnosticReport(SOURCE, { events: selection.events });
      expect(report.events?.map(event => [event.type, event.status])).toEqual([
        ['export-start', undefined],
        ['export-error', 'failed'],
        ['export-start', undefined],
        ['export-cancel', 'cancelled'],
      ]);
    });

    it('keeps the printed status in the report for the production print path', () => {
      const printed = attempt();
      printed.attempt.setStage('pdf');
      printed.attempt.succeed('printed');
      const report = createDiagnosticReport(SOURCE, {
        events: events(printed.observations),
      });
      expect(report.events?.map(event => [event.type, event.status, event.stage])).toEqual([
        ['export-start', undefined, undefined],
        ['export-end', 'printed', 'pdf'],
      ]);
    });
  });

  describe('terminal failure recoverability', () => {
    it('marks the wrapper that ends a failed attempt as not recoverable', () => {
      const failure = exportFailureDiagnostic({ stage: 'render', format: 'html', mode: 'interactive' });
      expect(failure.recoverable).toBe(false);
      const compiler = diagnostic('local.binding.unknown', 'Detailed compiler diagnostic');
      const observations: ScopedObservation[] = [];
      const tracked = new ExportAttempt({
        scope,
        traceId: 'export-failed',
        isCurrent: () => true,
        onObservation: observation => observations.push(observation),
        now: () => 1,
        elapsed: () => 1,
      });
      expect(tracked.fail(failure.code, [failure, compiler])).toBe(true);

      const report = archivedReport(observations);
      const wrapper = report.diagnostics.find(item => item.code === 'local.export.failure');
      expect(wrapper?.recoverable).toBe(false);
      expect(report.diagnostics.map(item => item.code)).toEqual([
        'local.export.failure',
        'local.binding.unknown',
      ]);
    });

    it('marks the wrapper of an asset preparation failure as not recoverable', () => {
      const observations: ScopedObservation[] = [];
      const operationId = 'export-assets';
      const observer = createScopedObserver({
        scope,
        operationId,
        onObservation: observation => observations.push(observation),
      });
      // Mirrors the dialog's preparation catch: one diagnostic, then the
      // export-error event that ends the operation.
      const failure = exportFailureDiagnostic({ stage: 'assets' });
      emitLocalDiagnostic(observer, failure);
      emitLocalTrace(observer, {
        type: 'export-error',
        traceId: operationId,
        timestamp: 1,
        stage: 'assets',
        code: failure.code,
      });

      const report = archivedReport(observations);
      const wrapper = report.diagnostics.find(item => item.code === 'local.export.failure');
      expect(wrapper?.recoverable).toBe(false);
      expect(report.diagnostics.map(item => item.code)).toEqual(['local.export.failure']);
    });
  });
});

describe('export asset preparation', () => {
  const MOCKED_VIRTUAL_ASSETS = [
    'virtual:rhemlet-assets/base-css',
    'virtual:rhemlet-assets/minimal-css',
    'virtual:rhemlet-assets/print-css',
    'virtual:rhemlet-assets/notices',
    'virtual:rhemlet-assets/package-json',
    'virtual:rhemlet-assets/runtime',
    'virtual:rhemlet-minimal-bundle',
    'virtual:rhemlet/bundle',
  ] as const;

  const loads: string[] = [];

  function asset(name: string, value: unknown) {
    loads.push(name);
    return { default: value };
  }

  beforeEach(() => {
    vi.resetModules();
    loads.length = 0;
    // Exercise the legacy manifest's per-route preparation independent of the
    // package installed for this test run.
    vi.doMock('virtual:rhemlet-export-profiles', () => ({ exportProfiles: null }));
    vi.doMock('virtual:rhemlet-assets/base-css', () => asset('base-css', '.base{}'));
    vi.doMock('virtual:rhemlet-assets/minimal-css', () => asset('minimal-css', '.minimal{}'));
    vi.doMock('virtual:rhemlet-assets/print-css', () => asset('print-css', '@media print{}'));
    vi.doMock('virtual:rhemlet-assets/notices', () => asset('notices', 'notices'));
    vi.doMock('virtual:rhemlet-assets/package-json', () => asset('package-json', JSON.stringify({ version: '9.9.9' })));
    vi.doMock('virtual:rhemlet-assets/runtime', () => asset('runtime', '/* standalone runtime */'));
    vi.doMock('virtual:rhemlet-minimal-bundle', () => asset('minimal-bundle', { script: '/* minimal bundle */' }));
    vi.doMock('virtual:rhemlet/bundle', () => asset('default-bundle', { script: '/* default bundle */' }));
  });

  afterEach(() => {
    vi.doUnmock('virtual:rhemlet-export-profiles');
    for (const id of MOCKED_VIRTUAL_ASSETS) vi.doUnmock(id);
    vi.resetModules();
  });

  it('routes each export to one stylesheet and one runtime payload', async () => {
    const { resolveShareableAssetPlan: resolvePlan } = await import('../src/export/export-html');

    expect(resolvePlan('interactive', 'default', false)).toEqual({ styles: 'base', runtime: true });
    expect(resolvePlan('static', 'default', false)).toEqual({ styles: 'base', runtime: false });
    expect(resolvePlan('interactive', 'minimal')).toEqual({ styles: 'minimal', runtime: false });
    expect(resolvePlan('interactive', 'default', true)).toEqual({ styles: 'base', runtime: false });
  });

  it('never loads the full stylesheet or baseline runtime for a minimal export', async () => {
    const { prepareShareableHtmlAssets } = await import('../src/export/export-html');

    const prepared = await prepareShareableHtmlAssets('interactive', 'minimal', { documentReady: true });

    expect(prepared.version).toBe('9.9.9');
    expect(loads).toContain('minimal-css');
    expect(loads).toContain('minimal-bundle');
    expect(loads).not.toContain('base-css');
    expect(loads).not.toContain('runtime');
  });

  it('does not warm a static export with the standalone runtime', async () => {
    const { prepareShareableHtmlAssets } = await import('../src/export/export-html');

    await prepareShareableHtmlAssets('static', 'default', { documentReady: true });

    expect(loads).toContain('base-css');
    expect(loads).not.toContain('runtime');
  });

  it('prepares only metadata until the source compiles', async () => {
    const { prepareShareableHtmlAssets } = await import('../src/export/export-html');

    const prepared = await prepareShareableHtmlAssets('interactive', 'default', { documentReady: false });

    expect(prepared.version).toBe('9.9.9');
    expect(loads).toEqual(['package-json']);
  });

  it('loads each route payload once across repeated preparation', async () => {
    const { prepareShareableHtmlAssets } = await import('../src/export/export-html');

    await prepareShareableHtmlAssets('interactive', 'default', { documentReady: true });
    await prepareShareableHtmlAssets('interactive', 'default', { documentReady: true });
    await prepareShareableHtmlAssets('static', 'default', { documentReady: true });

    expect(loads.filter(name => name === 'runtime')).toHaveLength(1);
    expect(loads.filter(name => name === 'base-css')).toHaveLength(1);
  });
});

describe('shareable HTML build option propagation', () => {
  const SOURCE = '<p>Native HTML export</p>';
  const COMPILE_OPTIONS: LocalCompileOptions = {
    enableCss: true,
    enableExtendedHtml: true,
  };

  const compileLocalSpy = vi.fn();
  const createShareableHtmlSpy = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    compileLocalSpy.mockReset();
    createShareableHtmlSpy.mockReset();
    // Vitest's CSS loader is inert; this unit checks option transport. The browser
    // acceptance opens a real exported file with the generated stylesheet/runtime.
    vi.doMock('react-dom/server', () => ({
      renderToString: () => '<article data-test="static"></article>',
    }));
    vi.doMock('@rhemlet/engine', async () => {
      const actual = await vi.importActual<typeof import('@rhemlet/engine')>('@rhemlet/engine');
      return {
        ...actual,
        compileLocal: (source: string, options?: Parameters<typeof actual.compileLocal>[1]) => {
          compileLocalSpy(source, options);
          return actual.compileLocal(source, options);
        },
        createShareableHtml: (options: Parameters<typeof actual.createShareableHtml>[0]) => {
          createShareableHtmlSpy(options);
          return actual.createShareableHtml(options);
        },
      };
    });
  });

  afterEach(() => {
    vi.doUnmock('react-dom/server');
    vi.doUnmock('@rhemlet/engine');
    vi.resetModules();
  });

  it('uses the same compile options for the document and the HTML envelope', async () => {
    const [{ buildShareableHtml: buildHtml }, { host: activeHost }] = await Promise.all([
      import('../src/export/export-html'),
      import('../extensions'),
    ]);
    const state = stateFile(compileDoc(SOURCE, COMPILE_OPTIONS), {}, { name: 'demo-test', version: '0.0.0' });
    compileLocalSpy.mockClear();

    const result = await buildHtml({
      source: SOURCE,
      state,
      mode: 'static',
      locale: 'en',
      colorScheme: 'light',
      compileOptions: COMPILE_OPTIONS,
    });

    const expected = { ...COMPILE_OPTIONS, config: activeHost.config };
    expect(compileLocalSpy).toHaveBeenCalledWith(SOURCE, expected);
    expect(createShareableHtmlSpy).toHaveBeenCalledTimes(1);
    const envelope = createShareableHtmlSpy.mock.calls[0][0] as { compileOptions?: LocalCompileOptions };
    expect(envelope.compileOptions).toEqual(expected);
    expect(result.html).toContain('rhemlet-html-format');
  });

  it('supplies the installed config without granting extra HTML capabilities', async () => {
    const [{ buildShareableHtml: buildHtml }, { host: activeHost }] = await Promise.all([
      import('../src/export/export-html'),
      import('../extensions'),
    ]);
    const state = stateFile(compileDoc('# Safe route'), {}, { name: 'demo-test', version: '0.0.0' });
    compileLocalSpy.mockClear();

    await buildHtml({
      source: '# Safe route',
      state,
      mode: 'static',
      locale: 'en',
      colorScheme: 'light',
    });

    expect(compileLocalSpy).toHaveBeenCalledWith('# Safe route', { config: activeHost.config });
    const envelope = createShareableHtmlSpy.mock.calls[0][0] as { compileOptions?: LocalCompileOptions };
    expect(envelope.compileOptions).toEqual(supportsExportProfiles ? {} : { config: activeHost.config });
    expect(compileLocalSpy).toHaveBeenCalledWith('# Safe route', envelope.compileOptions);
  });
});
