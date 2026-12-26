import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  compileLatex,
  compileLocal,
  createLocalRuntime,
  readLocalPrecompiled,
  serializeLocalPrecompiled,
  type LocalNode,
  type LocalValue,
} from '@rhemlet/engine';
import { analyzeLocalSource, localSignatureAt } from '@rhemlet/engine/authoring';
import { host, examples as extensionExamples } from '../extensions';
import {
  DISCOUNT_FUNCTIONS_EXAMPLE,
  exampleDocumentFunctions,
  exampleExpressionOptions,
} from '../src/compilation/document-functions';
import {
  DEFAULT_EXAMPLE_ID,
  EXAMPLE_SECTIONS,
  EXAMPLES,
  exampleSource,
  localizedExample,
  localizedExamples,
  resolveExampleId,
} from '../src/content/examples';
import {
  GUIDE_COMPILE_OPTIONS,
  GuideDocument,
  buildGuideExamples,
  prepareGuide,
} from '../src/content/guide-examples';
import { GUIDE_PATHS } from '../src/content/guide-sources';
import { flattenOutline } from '../src/documents/document-outline-model';
import { SITE_ORIGIN, buildLlmsAssets } from '../vite.llms';

function loadExample(id: string, language: 'en' | 'zh') {
  const example = EXAMPLES.find(item => item.id === id);
  if (!example) throw new Error(`Missing example ${id}`);
  return exampleSource(example, language);
}

function flatten<T extends { children?: T[] }>(nodes: T[]): T[] {
  return nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);
}

/** Dataset storage appears in document.computations under internal @ names. */
function evaluableComputations(computations: Record<string, unknown> | undefined): string[] {
  return Object.keys(computations ?? {}).filter(name => /^[A-Za-z_]\w*$/.test(name));
}

async function verifyExampleCompilesAndStarts(example: (typeof EXAMPLES)[number], language: 'en' | 'zh') {
  const result = compileLocal(await exampleSource(example, language), {
    config: host.config,
    documentExpressionsV2: exampleDocumentFunctions(example.id),
  });
  if (example.id === 'diagnostics') {
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.length).toBeGreaterThanOrEqual(language === 'zh' ? 9 : 8);
    expect(result.diagnostics.every(item => item.line > 0 && item.column > 0)).toBe(true);
    if (language === 'zh') {
      // Compiler diagnostics stay English even for Chinese documents.
      const messages = result.diagnostics.map(item => item.message).join('\n');
      expect(messages).toMatch(/undeclared parameter seat\b/);
    }
    return;
  }
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  const runtime = createLocalRuntime(result.document);
  try {
    const snapshot = runtime.snapshot();
    expect(snapshot.revision).toBe(0);
    expect(snapshot.state).toBeTypeOf('object');
    expect(runtime.validate()).toEqual([]);
    for (const name of evaluableComputations(result.document.computations)) {
      expect(() => runtime.evaluate(name)).not.toThrow();
    }
  } finally {
    runtime.dispose();
  }
}

describe('playground local documents consumed through the public package', () => {
  it('discovers the built-in examples and registered plugin examples', () => {
    expect(new Set(EXAMPLES.map(example => example.id)).size).toBe(EXAMPLES.length);
    for (const section of EXAMPLE_SECTIONS) {
      expect(EXAMPLES.some(example => example.section === section), section).toBe(true);
    }
    const contributedIds = new Set(extensionExamples.map(example => example.id));
    expect(EXAMPLES.filter(example => contributedIds.has(example.id)).map(example => example.id))
      .toEqual(extensionExamples.map(example => example.id));
    expect(EXAMPLES.length).toBeGreaterThan(contributedIds.size);
    expect(EXAMPLES.find(example => example.id === DEFAULT_EXAMPLE_ID)?.section).toBe('scenario');
  });

  for (const example of EXAMPLES) {
    it(`${example.id}: ${example.id === 'diagnostics' ? 'reports intentional errors' : 'compiles and starts'}`, async () => {
      await verifyExampleCompilesAndStarts(example, 'en');
    });
  }

  it('runs the sci-fi theme example through its public bindings', async () => {
    const result = compileLocal(await loadExample('sci-fi-theme', 'en'), { config: host.config });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const runtime = createLocalRuntime(result.document);
    try {
      const nodes = flatten(result.document.nodes);
      const people = nodes.find(node => node.attrs?.bind === 'people');
      const annual = nodes.find(node => node.attrs?.bind === 'annual');
      expect(people?.name).toBe('slider');
      expect(annual?.name).toBe('toggle');
      expect(runtime.get(people!)).toBe(2);
      expect(runtime.get(annual!)).toBe(false);
      expect(runtime.set(people!, 5)).toEqual([]);
      expect(runtime.set(annual!, true)).toEqual([]);
      expect(runtime.evaluate('people * (annual ? 80 : 100)')).toBe(400);
      expect(runtime.evaluate('crewMonthly')).toBe(400);
      expect(runtime.evaluate('crewAnnual')).toBe(4800);
      expect(runtime.text('Monthly total: {{ crewMonthly }} USD.')).toBe('Monthly total: 400 USD.');
    } finally {
      runtime.dispose();
    }
  });
});

describe('localized playground examples', () => {
  it('ships English and Chinese metadata and sources for every example', async () => {
    for (const example of EXAMPLES) {
      const [en, zh] = await Promise.all([exampleSource(example, 'en'), exampleSource(example, 'zh')]);
      expect(example.title.trim().length, example.id).toBeGreaterThan(0);
      expect(example.titleZh.trim().length, example.id).toBeGreaterThan(0);
      expect(zh, example.id).not.toBe(en);
      expect(example.titleZh, example.id).not.toBe(example.title);
      for (const source of [en, zh]) {
        expect(source.trim().length, example.id).toBeGreaterThan(0);
        expect(source, example.id).not.toContain('```@rhemlet/engine');
        expect(source, example.id).not.toContain(':::');
        expect(source, example.id).not.toContain('\r');
      }
    }
  });

  it.each(['en', 'zh'] as const)('resolves %s catalog metadata without loading source', language => {
    const localized = localizedExamples(language);
    expect(localized).toHaveLength(EXAMPLES.length);
    localized.forEach((example, index) => {
      const source = EXAMPLES[index];
      expect(example).toEqual({
        id: source.id,
        section: source.section,
        title: language === 'zh' ? source.titleZh : source.title,
      });
      expect(localizedExample(source, language)).toEqual(example);
    });
  });

  for (const example of EXAMPLES) {
    it(`zh ${example.id}: ${example.id === 'diagnostics' ? 'reports intentional errors' : 'compiles and starts'}`, async () => {
      await verifyExampleCompilesAndStarts(example, 'zh');
    });
  }
});

describe.each(['en', 'zh'] as const)('%s author capability examples', language => {
  async function compileExample(id: string, options?: Parameters<typeof compileLocal>[1]) {
    const result = compileLocal(await loadExample(id, language), { ...options, config: host.config });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    return result.document;
  }

  it('restores the built-in function example only with the preview v2 declaration', async () => {
    const source = await loadExample(DISCOUNT_FUNCTIONS_EXAMPLE, language);
    const declaration = exampleDocumentFunctions(DISCOUNT_FUNCTIONS_EXAMPLE)!;
    expect(exampleExpressionOptions(undefined)).toEqual({});
    const options = { config: host.config, ...exampleExpressionOptions(declaration) };
    expect(options.documentExpressionsV2).toBe(declaration);
    const result = compileLocal(source, options);
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.document.documentExpressions).toBeUndefined();
    expect(result.document.documentExpressionsV2?.key).toBe(declaration.key);
    const file = await serializeLocalPrecompiled(result, options);
    expect(await readLocalPrecompiled(file, source, options)).toEqual({ ok: true, result });
    expect(await readLocalPrecompiled(file, source, { config: host.config })).toEqual({ ok: false, reason: 'options' });
  });

  it('scopes signatures and live discount totals to the approved example in both backends', async () => {
    const source = await loadExample(DISCOUNT_FUNCTIONS_EXAMPLE, language);
    expect(exampleDocumentFunctions('welcome')).toBeUndefined();
    expect(exampleDocumentFunctions(undefined)).toBeUndefined();
    expect(compileLocal(source, { config: host.config }).ok).toBe(false);
    const options = { config: host.config, documentExpressionsV2: exampleDocumentFunctions(DISCOUNT_FUNCTIONS_EXAMPLE) };
    const analysis = analyzeLocalSource(source, options);
    expect(analysis.functions?.[0].calls).toHaveLength(2);
    expect(localSignatureAt(analysis, source.indexOf('rate)'))?.activeParameter).toBe(1);
    for (const backend of ['v2', 'v3'] as const) {
      const result = compileLocal(source, options, { backend });
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      const runtime = createLocalRuntime(result.document);
      try {
        expect(runtime.evaluate('total')).toBe(170);
        expect(runtime.setParameter('rate', 20)).toEqual([]);
        expect(runtime.evaluate('total')).toBe(160);
      } finally {
        runtime.dispose();
      }
    }
  });

  it('demonstrates document and component CSS with a bound slider', async () => {
    const document = await compileExample('author');
    expect(document.capabilities?.styles[0].text).toContain('h1');
    expect(Object.values(document.capabilities?.componentStyles ?? {})).toEqual([
      'max-width: 24rem; border-inline-start: 4px solid #0f766e; padding-inline-start: 1rem',
    ]);
    expect(document.bindings.copies.initial).toBe(2);
  });

  it('keeps JavaScript and extended HTML behind their own switches', async () => {
    expect((await compileExample('author')).capabilities?.scripts).toEqual([]);
    const scripted = await compileExample('author', { enableJavaScript: true });
    expect(scripted.capabilities?.scripts[0].text).toContain('rmd.handleAction');
    expect(scripted.capabilities?.actionTargets['stamp-card']).toBeDefined();
    expect(scripted.bindings.stamps.initial).toBe(1);

    expect(flatten((await compileExample('author')).nodes).some(node => node.type === 'extendedHtml')).toBe(false);
    const extended = await compileExample('author', { enableExtendedHtml: true });
    expect(flatten(extended.nodes).filter(node => node.type === 'extendedHtml')).toHaveLength(2);
    expect(extended.bindings.reminder.initial).toBe(false);
  });
});

describe('user guide live examples', () => {
  for (const language of ['en', 'zh'] as const) {
    const source = readFileSync(new URL(`../${GUIDE_PATHS[language]}`, import.meta.url), 'utf8');

    it(`${language}: retains every code block and adds a working independent document immediately after it`, () => {
      const guide = buildGuideExamples(source);
      const result = compileLocal(guide.source, GUIDE_COMPILE_OPTIONS);
      expect(result.ok).toBe(true);
      expect(result.diagnostics).toEqual([]);
      if (!result.ok) return;
      const nodes = result.document.nodes;
      const code = flatten(nodes).filter(node => node.type === 'code');
      expect(code).toHaveLength(29);
      expect(Object.values(guide.examples)).toEqual(code.map(node => node.value));
      for (const node of code) {
        const next = nodes[nodes.indexOf(node) + 1];
        expect(next).toMatchObject({ type: 'hostComponent', name: 'guide-example' });
        const example = compileLocal(guide.examples[`guide:${next.attrs?.ref}`]);
        expect(example.ok, JSON.stringify(example.diagnostics)).toBe(true);
        expect(example.diagnostics).toEqual([]);
      }
      const html = renderToStaticMarkup(<GuideDocument source={source} language={language} />);
      expect((html.match(/class="guide-example"/g) ?? [])).toHaveLength(code.length);
      expect(html).not.toContain('local-host-unavailable');
    });

    it(`${language}: builds its outline from rendered headings only`, () => {
      const headings = flattenOutline(prepareGuide(source).headings);
      expect(headings[0]?.title).toBe(language === 'zh' ? 'Rhemlet 新用户指南' : 'Rhemlet beginner guide');
      expect(headings.some(heading => heading.title === (language === 'zh' ? '费用估算' : 'Cost estimate'))).toBe(false);
      expect(headings.some(heading => heading.title === (language === 'zh' ? '5. 输入控件' : '5. Input controls'))).toBe(true);
    });

    it(`${language}: interactions in one example leave the next example unchanged`, () => {
      const { examples } = buildGuideExamples(source);
      const first = compileLocal(examples['guide:1']);
      const second = compileLocal(examples['guide:2']);
      expect(first.ok && second.ok).toBe(true);
      if (!first.ok || !second.ok) return;
      const a = createLocalRuntime(first.document);
      const b = createLocalRuntime(second.document);
      try {
        expect(a.setParameters({ people: 5 })).toEqual([]);
        expect(a.getParameter('people')).toBe(5);
        expect(b.getParameter('people')).toBe(2);
      } finally {
        a.dispose();
        b.dispose();
      }
    });
  }
});

describe('scenario catalog and capability coverage', () => {
  const COMPONENT_NAMES = 'input textarea number slider toggle checkbox date select choices radio-group option counter timer checklist progress panel card grid tabs tab accordion disclosure if else alert badge tooltip table chart plot timeline diagram node edge jump anchor text section multi-select range-slider coordinate quiz steps step validation data-table column'.split(' ');

  function componentNames(nodes: LocalNode[]): string[] {
    return flatten(nodes)
      .filter((node): node is LocalNode & { name: string } => node.type === 'component' && typeof node.name === 'string')
      .map(node => node.name);
  }

  it('opens with the welcome page and groups examples by purpose', () => {
    expect(DEFAULT_EXAMPLE_ID).toBe('welcome');
    expect(EXAMPLES.find(item => item.section === 'scenario')?.id).toBe('welcome');
    expect(EXAMPLES.find(item => item.id === 'inputs')?.section).toBe('capability');
    expect(EXAMPLES.find(item => item.id === 'network-questionnaire')?.section).toBe('integration');
    expect(EXAMPLES.find(item => item.id === 'diagnostics')?.section).toBe('debug');
    expect(EXAMPLES.some(item => item.id === 'network-survey')).toBe(false);
    expect(EXAMPLES.some(item => item.id === 'bitcoin')).toBe(false);
  });

  it('spreads the old component tour across focused capability documents', () => {
    expect(EXAMPLES.filter(example => example.section === 'capability').length).toBeGreaterThan(5);
    expect(EXAMPLES.some(example => example.id === 'features')).toBe(false);
    expect(EXAMPLES.some(example => ['explore', 'gallery'].includes(example.id))).toBe(false);
  });

  it('drops retired tours and redirects merged examples', () => {
    const expectations: ReadonlyArray<readonly [string, string | undefined]> = [
      ['explore', undefined],
      ['gallery', undefined],
      ['statistics', undefined],
      ['features', undefined],
      ['missing', undefined],
      ['tetris', 'games'],
      ['game-2048', 'games'],
      ['network-survey', 'network-questionnaire'],
      ['bitcoin', 'network-questionnaire'],
      ['minimal-budget', 'proposal'],
      ['repair-desks', 'workshop-macros'],
      ['blog', 'welcome'],
      ['feedback', 'actions'],
      ['visuals', 'layout'],
      ['author-css', 'author'],
      ['author-javascript', 'author'],
      ['extended-html', 'author'],
    ];
    for (const [id, expected] of expectations) {
      expect(resolveExampleId(id), id).toBe(expected);
    }
  });

  it('reads the named dataset through lookup, row and column selectors', async () => {
    const example = EXAMPLES.find(item => item.id === 'data');
    if (!example) throw new Error('Missing data example');
    expect(example.section).toBe('capability');
    for (const language of ['en', 'zh'] as const) {
      const result = compileLocal(await exampleSource(example, language));
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      const runtime = createLocalRuntime(result.document);
      const lead = language === 'zh' ? '负责人' : 'Lead';
      try {
        expect(runtime.text(`{{ lookup(stations, 'bikes', '${lead}') }}`)).toBe('Sam');
        expect(runtime.text(`{{ join(row(stations, 'bikes'), ' · ') }}`)).toContain(language === 'zh' ? '自行车' : 'Bicycles');
        expect(runtime.text(`{{ len(column(stations, '${lead}')) }}`)).toBe('3');
      } finally {
        runtime.dispose();
      }
    }
  });

  for (const language of ['en', 'zh'] as const) {
    it(`${language}: all ${COMPONENT_NAMES.length} component names work across capability documents`, async () => {
      const found = new Set<string>();
      for (const example of EXAMPLES.filter(example => example.section === 'capability')) {
        // Optional capabilities are compiled enabled so their author tags stay quiet.
        const result = compileLocal(await exampleSource(example, language), {
          config: host.config,
          enableJavaScript: true,
          enableExtendedHtml: true,
        });
        expect(result.ok, example.id + JSON.stringify(result.diagnostics)).toBe(true);
        expect(result.diagnostics, example.id).toEqual([]);
        if (result.ok) componentNames(result.document.nodes).forEach(name => found.add(name));
      }
      expect([...found].sort()).toEqual([...COMPONENT_NAMES].sort());
    });
  }
});

describe.each(['en', 'zh'] as const)('%s everyday documents', language => {
  async function start(id: string) {
    const source = await loadExample(id, language);
    const result = compileLocal(source);
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.diagnostics).toEqual([]);
    const runtime = createLocalRuntime(result.document);
    return {
      source,
      runtime,
      set(name: string, value: LocalValue) {
        expect(runtime.setParameter(name, value)).toEqual([]);
      },
    };
  }

  it('uses odd Fourier coefficients and makes every partial sum zero at the jump', async () => {
    const { source, runtime, set } = await start('classroom');
    try {
      set('terms', 1);
      set('probe', 1);
      expect(runtime.evaluate('approx')).toBeCloseTo(4 / Math.PI * Math.sin(1));
      set('terms', 3);
      expect(runtime.evaluate('approx')).toBeCloseTo(4 / Math.PI * (Math.sin(1) + Math.sin(3) / 3 + Math.sin(5) / 5));
      const formulas = [...source.match(/<plot[\s\S]*?<\/plot>/)![0].matchAll(/\$\$([\s\S]*?)\$\$/g)]
        .map(match => compileLatex(match[1]));
      expect(formulas[0].evaluate(-1, {})).toBe(-1);
      expect(formulas[0].evaluate(0, {})).toBe(0);
      expect(formulas[0].evaluate(1, {})).toBe(1);
      expect(formulas[1].evaluate(1, runtime.snapshot().state as Record<string, number>))
        .toBeCloseTo(runtime.evaluate('approx') as number);
      set('n', 2);
      expect(runtime.evaluate('coefficient')).toBe(0);
      set('n', 3);
      expect(runtime.evaluate('coefficient')).toBeCloseTo(4 / (3 * Math.PI));
      set('probe', 0);
      set('terms', 8);
      expect(runtime.evaluate('approx')).toBe(0);
    } finally {
      runtime.dispose();
    }
  });

  it('keeps procurement, contingency and budget decisions on the same estimate', async () => {
    const { runtime, set } = await start('proposal');
    try {
      expect(runtime.evaluate('total')).toBeCloseTo(4356);
      expect(runtime.evaluate('budget - total')).toBeCloseTo(644);
      set('reuse', true);
      expect(runtime.evaluate('total')).toBeCloseTo(4092);
      set('budget', 4000);
      expect(runtime.evaluate('total > budget')).toBe(true);
      set('books', 70);
      expect(runtime.evaluate('total <= budget')).toBe(true);
    } finally {
      runtime.dispose();
    }
  });

  it('builds an individual survey response from preferences and handles a blank nickname', async () => {
    const { runtime, set } = await start('survey');
    try {
      set('name', '  River  ');
      set('topics', ['photos', 'writing']);
      set('pace', 'independent');
      expect(runtime.evaluate('displayName')).toBe('River');
      expect(runtime.evaluate('len(topics)')).toBe(2);
      expect(runtime.evaluate('sessionMinutes')).toBe(120);
      set('name', '  ');
      expect(runtime.evaluate('displayName')).toBe(language === 'zh' ? '这位同学' : 'This participant');
    } finally {
      runtime.dispose();
    }
  });
});

describe('LLM-readable site index', () => {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const assetsPromise = buildLlmsAssets(root);

  function markdownLinks(source: string): string[] {
    return [...source.matchAll(/\]\(([^)\s]+)\)/g)].map(match => match[1]);
  }

  it('publishes the index, full text, robots.txt and static sources', async () => {
    const assets = await assetsPromise;
    const byPath = new Map(assets.map(asset => ['/' + asset.fileName, asset]));
    expect(new Set(assets.map(asset => asset.fileName)).size).toBe(assets.length);
    for (const fileName of ['llms.txt', 'llms-full.txt', 'robots.txt', 'llms/guides/user-guide-en.md', 'llms/guides/user-guide-zh.md']) {
      expect(byPath.has('/' + fileName), fileName).toBe(true);
    }
    for (const [assetPath, sourcePath] of [
      ['/llms/guides/user-guide-en.md', 'content/guides/user-guide/en.md'],
      ['/llms/guides/user-guide-zh.md', 'content/guides/user-guide/zh.md'],
    ]) {
      const source = (await readFile(resolve(root, sourcePath), 'utf8')).replace(/\r\n?/g, '\n');
      expect(byPath.get(assetPath)?.source).toBe(source);
    }
    for (const example of EXAMPLES) {
      for (const language of ['en', 'zh'] as const) {
        const asset = byPath.get(`/llms/examples/${example.id}-${language}.rmd`);
        expect(asset?.source, `${example.id}:${language}`).toBe(await exampleSource(example, language));
        const legacy = byPath.get(`/llms/examples/${example.id}-${language}.reactive.md`);
        expect(legacy?.source, `old source URL: ${example.id}:${language}`).toBe(asset?.source);
        expect(legacy?.contentType).toBe(asset?.contentType);
      }
    }
    for (const asset of assets) {
      expect(asset.contentType).toBe(
        asset.fileName.endsWith('.md') || asset.fileName.endsWith('.rmd') ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8',
      );
    }
  });

  it('llms.txt introduces Rhemlet and the Playground and indexes every example', async () => {
    const byPath = new Map((await assetsPromise).map(asset => ['/' + asset.fileName, asset]));
    const llms = byPath.get('/llms.txt')!.source;
    expect(llms).toMatch(/^# Rhemlet\n\n> Interactive Markdown documents that run on the reader's device\.\n/);
    expect(llms).toContain('client-rendered single-page app');
    expect(llms).toContain('?example=<id>');
    expect(llms).toContain('crawl restriction');
    expect(llms).toContain(`${SITE_ORIGIN}/llms/guides/user-guide-en.md`);
    expect(llms).toContain(`${SITE_ORIGIN}/llms/guides/user-guide-zh.md`);
    const ids = [...llms.matchAll(new RegExp(`${SITE_ORIGIN}/\\?example=([a-z0-9-]+)`, 'g'))].map(match => match[1]);
    expect(ids).toHaveLength(EXAMPLES.length);
    expect(new Set(ids)).toEqual(new Set(EXAMPLES.map(example => example.id)));
    for (const example of EXAMPLES) {
      expect(llms).toContain(`${SITE_ORIGIN}/llms/examples/${example.id}-en.rmd`);
      expect(llms).toContain(`${SITE_ORIGIN}/llms/examples/${example.id}-zh.rmd`);
    }
    expect(llms).toContain('https://raw.githubusercontent.com/yao1145/Rhemlet/main/docs/');
    expect(llms).toContain('https://raw.githubusercontent.com/yao1145/Rhemlet-Demo/main/docs/');
    expect(llms).not.toContain('https://github.com/yao1145/Rhemlet/blob/');
    expect(llms).not.toContain('https://github.com/yao1145/Rhemlet-Demo/blob/');
  });

  it('links only to published static copies and bundles the English sources', async () => {
    const byPath = new Map((await assetsPromise).map(asset => ['/' + asset.fileName, asset]));
    const llms = byPath.get('/llms.txt')!.source;
    const full = byPath.get('/llms-full.txt')!.source;
    const localLinks = [...markdownLinks(llms), ...markdownLinks(full)]
      .filter(url => url.startsWith(`${SITE_ORIGIN}/llms`) || url.startsWith(`${SITE_ORIGIN}/?example=`))
      .map(url => url.slice(SITE_ORIGIN.length));
    expect(localLinks.length).toBeGreaterThan(0);
    for (const path of localLinks) {
      if (path.startsWith('/?')) continue;
      expect(byPath.has(path), path).toBe(true);
    }
    expect(full).toContain('## Docs');
    expect(full).toContain('## Optional');
    expect(full).not.toContain(`${SITE_ORIGIN}/llms-full.txt`);
    expect(full).toContain('## Diagnostics (intentionally invalid)');
    expect(full).toContain('Note: Uses Playground host-granted channels');
    expect(full).toContain('Note: Uses the Playground host-provided discount(price, rate) function');
    expect(full).toContain('Note: Uses the Playground extension component <discount-selector>.');
    expect(full).toContain('Note: Uses the Playground extension components <tetris> and <game-2048>.');
    expect(full).toContain(byPath.get('/llms/guides/user-guide-en.md')!.source.trim());
    for (const example of EXAMPLES) {
      expect(full).toContain((await exampleSource(example, 'en')).trim());
    }
    const robots = byPath.get('/robots.txt')!.source;
    expect(robots).toContain('Allow: /');
    expect(robots).toContain(`${SITE_ORIGIN}/llms.txt`);
  });
});
