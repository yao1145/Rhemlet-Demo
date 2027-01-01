import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, resolveConfig, type ViteDevServer } from 'vite';
import { compileLocal, createLocalRuntime } from '@rhemlet/engine';
import type { LocalStandaloneBuild } from '@rhemlet/engine/build';
import { renderLocalStaticDocument } from '@rhemlet/engine/react/server';
import { localVersionSatisfies } from '@rhemlet/engine/sdk';
import { rhemlet } from '@rhemlet/engine/vite';
import { host } from '../extensions';
import bitcoinPackage from '../plugin/bitcoin';
import { parseBinanceTicker } from '../plugin/bitcoin/host/binance';
import game2048Entry from '../plugin/game-2048';
import tetrisEntry from '../plugin/tetris';
import { EXAMPLES, exampleSource } from '../src/content/examples';
import { getQuestionnaireNetwork } from '../src/network/questionnaire-network';

const repoUrl = new URL('../', import.meta.url);
const repository = fileURLToPath(repoUrl);

function startMiddlewareServer(root: string, options?: Parameters<typeof rhemlet>[0]) {
  return createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [rhemlet(options)],
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true },
  });
}

describe('extension build capability reporting', () => {
  it('keeps a preview-only package usable and reports its missing offline capability', async () => {
    const artifacts = path.join(repository, 'artifacts', 'demo-extensions');
    await mkdir(artifacts, { recursive: true });
    const directory = await mkdtemp(path.join(artifacts, 'capabilities-'));
    try {
      const packageDirectory = path.join(directory, 'node_modules', 'preview-only-package');
      await mkdir(packageDirectory, { recursive: true });
      await writeFile(path.join(packageDirectory, 'package.json'), JSON.stringify({
        name: 'preview-only-package', type: 'module', exports: './index.js',
      }));
      await writeFile(path.join(packageDirectory, 'index.js'), `
import { defineReactComponentPackage } from '@rhemlet/engine/react';
export const componentPackage = defineReactComponentPackage({
  id: 'test/preview', name: 'preview-only', version: '1.0.0',
  capabilities: { interactive: true, static: true, ssr: true, offline: false },
  render: () => null,
});
`);
      const entry = path.join(directory, 'extensions.ts');
      await writeFile(entry, `
import { createReactHost } from '@rhemlet/engine/react';
import { componentPackage } from 'preview-only-package';
export const host = createReactHost({ packages: [componentPackage] });
`);
      const plugin = rhemlet({ extensions: entry });
      await resolveConfig({ root: directory, configFile: false, logLevel: 'silent', plugins: [plugin] }, 'serve');
      const load = plugin.load as (this: { addWatchFile(file: string): void }, id: string) => Promise<string | null>;
      const code = await load.call({ addWatchFile: () => {} }, '\0virtual:rhemlet/bundle');
      if (!code) throw new Error('Expected a bundle module.');
      const result = JSON.parse(code.replace(/^export default /, '').replace(/;\s*$/, ''));
      expect('error' in result).toBe(true);
      expect(result.error).toContain('test/preview@1.0.0 does not support offline');
      expect(result.diagnostics.map((item: { code: string }) => item.code)).toEqual(['local.extension.export-capability']);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('installed vendor candidates and lockfile integrity', () => {
  const readJson = async (relativePath: string) => JSON.parse(await readFile(new URL(relativePath, repoUrl), 'utf8'));

  it('uses one immutable engine for the editor, preview and four public-entry packages', async () => {
    const pkg = await readJson('package.json');
    const lock = (await readJson('package-lock.json')).packages;
    const installed = (await readJson('node_modules/.package-lock.json')).packages;
    const inventories = await Promise.all(['README.md', 'README-ch.md']
      .map(file => readFile(new URL('vendor/' + file, repoUrl), 'utf8')));
    const engine = await readJson('node_modules/@rhemlet/engine/package.json');
    const editor = await readJson('node_modules/@rhemlet/editor/package.json');
    const engineSpec = pkg.dependencies['@rhemlet/engine'];
    const builtWith = editor.devDependencies['@rhemlet/engine'];
    if (engineSpec.startsWith('file:vendor/')) {
      expect(builtWith).toBe(engineSpec);
    } else {
      const digestPattern = new RegExp('@rhemlet/engine@' + engine.version.replaceAll('.', '\\.') + ' SHA-256: `([a-f0-9]{64})`');
      for (const inventory of inventories) {
        const digest = digestPattern.exec(inventory)?.[1];
        expect(digest).toBeDefined();
        expect(builtWith).toBe(`file:vendor/rhemlet-engine-${engine.version}-${digest?.slice(0, 12)}.tgz`);
      }
    }
    expect(editor.peerDependencies['@rhemlet/engine']).toBe('^' + engine.version);

    for (const name of [
      '@rhemlet/engine',
      '@rhemlet/editor',
      'rhemlet-game-2048-package',
      'rhemlet-tetris-package',
      'rhemlet-sci-fi-theme',
      'rhemlet-discount-selector',
    ]) {
      const section = name in pkg.dependencies ? 'dependencies' : 'devDependencies';
      const dir = 'node_modules/' + name;
      const spec = pkg[section][name];
      const metadata = await readJson(dir + '/package.json');
      for (const tree of [lock, installed]) {
        expect(Object.keys(tree).filter(key => key === dir || key.endsWith('/' + dir))).toEqual([dir]);
      }
      expect((await lstat(new URL(dir, repoUrl))).isSymbolicLink()).toBe(false);
      expect(metadata.name).toBe(name);
      if (!spec.startsWith('file:')) {
        expect(section).toBe('dependencies');
        expect(['@rhemlet/engine', '@rhemlet/editor']).toContain(name);
        expect(spec).toBe(metadata.version);
        const resolved = `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${spec}.tgz`;
        const integrity = lock[dir].integrity;
        expect(integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
        for (const inventory of inventories) {
          expect(inventory).toContain(`${name}@${spec} npm SRI: \`${integrity}\``);
        }
        expect(lock[''][section][name]).toBe(spec);
        for (const tree of [lock, installed]) {
          expect(tree[dir]).toMatchObject({
            version: spec,
            resolved,
            integrity,
            peerDependencies: metadata.peerDependencies,
          });
        }
        continue;
      }
      expect(spec).toMatch(/^file:vendor\/[\w.-]+\.tgz$/);
      const bytes = await readFile(new URL(spec.slice(5), repoUrl));
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const prefix = sha256.slice(0, 12);
      for (const inventory of inventories) {
        expect(inventory).toContain('`' + spec.slice('file:vendor/'.length) + '`');
        expect(inventory).toContain(name + '@' + metadata.version + ': `' + sha256 + '`');
      }
      const archivePrefix = name.startsWith('@') ? name.slice(1).replace('/', '-') : name;
      expect(spec).toBe('file:vendor/' + archivePrefix + '-' + metadata.version + '-' + prefix + '.tgz');
      expect(lock[''][section][name]).toBe(spec);
      for (const tree of [lock, installed]) {
        expect(tree[dir]).toMatchObject({
          version: metadata.version,
          resolved: spec,
          integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
          peerDependencies: metadata.peerDependencies,
        });
      }
      if (section === 'devDependencies') {
        const peerRange = metadata.peerDependencies?.['@rhemlet/engine'];
        expect(metadata.private).toBe(true);
        expect(typeof peerRange).toBe('string');
        expect(peerRange.length).toBeGreaterThan(0);
        expect(localVersionSatisfies(engine.version, peerRange)).toBe(true);
        expect(lock[dir].peerDependencies['@rhemlet/engine']).toBe(peerRange);
      }
    }
  });
});

describe('local game directories', () => {
  it('declares implementations without hand-written style resources', () => {
    expect(tetrisEntry.definition.id).toBe('example/tetris');
    expect(tetrisEntry.components.map(component => component.definition.name)).toEqual(['tetris']);
    expect(tetrisEntry.resources).toEqual([]);
    expect(tetrisEntry.components[0].definition.styles).toBeUndefined();

    expect(game2048Entry.definition.id).toBe('example/game-2048');
    expect(game2048Entry.components.map(component => component.definition.name)).toEqual(['game-2048']);
    expect(game2048Entry.resources).toEqual([]);
    expect(game2048Entry.components[0].definition.styles).toBeUndefined();
  });
});

describe('Demo repository directory host (Vite SSR)', () => {
  let server: ViteDevServer;

  beforeAll(async () => {
    server = await startMiddlewareServer(repository);
  }, 120_000);

  afterAll(async () => {
    await server?.close();
  });

  it('collects component.css through the directory host and renders both games', async () => {
    let runtime: ReturnType<typeof createLocalRuntime> | undefined;
    try {
      const { host: discoveredHost } = (await server.ssrLoadModule('virtual:rhemlet/host')) as { host: any };
      expect(discoveredHost.config.components.map((item: { name: string }) => item.name))
        .toEqual(expect.arrayContaining(['tetris', 'game-2048']));
      expect(discoveredHost.resources.map((item: { id: string }) => item.id))
        .toEqual(expect.arrayContaining(['directory-plugin/tetris.css', 'directory-plugin/game-2048.css']));
      expect(discoveredHost.css).toContain('.rhm-tetris');
      expect(discoveredHost.css).toContain('.rhm-2048');
      expect(discoveredHost.notices.map((item: { text?: string }) => item.text ?? '').join('\n'))
        .toContain('original code written for this example');

      const config = structuredClone(discoveredHost.config);
      const compiled = compileLocal('<tetris width="8">\n\n<game-2048 size="4">', { config });
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      runtime = createLocalRuntime(compiled.document);
      const rendered = renderLocalStaticDocument({
        document: compiled.document,
        runtime,
        reactConfig: discoveredHost.reactConfig,
        resources: discoveredHost.resources,
      });
      if (!rendered.ok) throw new Error(JSON.stringify(rendered.diagnostics));
      expect(rendered.markup).toContain('data-tetris-static');
      expect(rendered.markup).toContain('data-game-2048-static');
    } finally {
      runtime?.dispose();
    }
  }, 120_000);

  it('builds the Demo offline bundle with bitcoin registered', async () => {
    const discovered = (await server.ssrLoadModule('virtual:rhemlet/host')) as {
      host: { config: { registry: readonly { name: string }[] } };
    };
    expect(discovered.host.config.registry.map(item => item.name)).toContain('bitcoin');

    const bundleModule = (await server.ssrLoadModule('virtual:rhemlet/bundle')) as {
      default: LocalStandaloneBuild | { readonly error: string; readonly diagnostics: readonly unknown[] };
    };
    const bundle = bundleModule.default;
    if ('error' in bundle) throw new Error(`The Demo offline bundle rejected the host: ${bundle.error}`);
    expect(bundle.manifest.components.map(component => component.name)).toContain('bitcoin');
  }, 120_000);
});

describe('sci-fi local theme directory', () => {
  const themeDirectory = path.join(repository, 'theme', 'sci-fi');

  interface DiscoveredTheme {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly protocol: string;
    readonly colorSchemes: readonly string[];
    readonly fonts?: Record<string, string>;
  }

  interface HostSnapshot {
    readonly config: { readonly themes: readonly DiscoveredTheme[] };
    readonly resources: readonly { readonly id: string; readonly css: string }[];
    readonly css: string;
  }

  it('registers the copied directory as the only theme resource and inlines its CSS', async () => {
    const artifacts = path.join(repository, 'artifacts', 'local-theme-directory');
    await mkdir(artifacts, { recursive: true });
    const root = await mkdtemp(path.join(artifacts, 'consumer-'));
    await mkdir(path.join(root, 'theme'), { recursive: true });
    await cp(themeDirectory, path.join(root, 'theme', 'sci-fi'), { recursive: true });
    const server = await startMiddlewareServer(root);
    try {
      const { host: discoveredHost } = await server.ssrLoadModule('virtual:rhemlet/host') as { host: HostSnapshot };
      expect(discoveredHost.config.themes).toHaveLength(1);
      const [theme] = discoveredHost.config.themes;
      expect({
        id: theme.id,
        name: theme.name,
        version: theme.version,
        protocol: theme.protocol,
        colorSchemes: theme.colorSchemes,
      }).toEqual({
        id: 'rhemlet/theme-sci-fi',
        name: 'sci-fi',
        version: '1.0.0',
        protocol: 'rhemlet-theme-1',
        colorSchemes: ['light', 'dark'],
      });
      expect(discoveredHost.resources.map(resource => resource.id)).toEqual(['directory-theme/sci-fi.css']);
      expect(theme.fonts).toEqual({ display: 'Bahnschrift', telemetry: 'Consolas' });
      expect(discoveredHost.css).not.toContain('@import');
      expect(discoveredHost.css).toContain('--sf-neutral-0: #ffffff;');
      expect(discoveredHost.css).toContain('--control-height: 34px;');
      expect(discoveredHost.css).toContain('[data-rhm-theme="sci-fi"][data-color-scheme="dark"]');
      expect(discoveredHost.css).toContain('[data-rhm-theme="sci-fi"].md-document');
      expect(discoveredHost.css).toContain('[data-rhm-theme="sci-fi"] .local-panel');
      expect(discoveredHost.css).toContain('[data-rhm-theme="sci-fi"] .md-button');
      expect(discoveredHost.css).toContain('[data-rhm-theme="sci-fi"] .md-text-input');
    } finally {
      await server.close();
      if (path.dirname(path.resolve(root)) !== path.resolve(artifacts)) throw new Error('Unexpected theme test cleanup path.');
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  it('keeps the entry stylesheet local and out of the application imports', async () => {
    const metadata = JSON.parse(await readFile(path.join(themeDirectory, 'theme.json'), 'utf8'));
    expect(metadata).toEqual({
      id: 'rhemlet/theme-sci-fi',
      name: 'sci-fi',
      version: '1.0.0',
      fonts: { display: 'Bahnschrift', telemetry: 'Consolas' },
    });
    const entry = await readFile(path.join(themeDirectory, 'theme.css'), 'utf8');
    expect(entry).toContain("@import './assets/tokens.css';");
    expect(entry).toContain("@import './assets/components.css';");
    const main = await readFile(path.join(repository, 'src', 'main.tsx'), 'utf8');
    expect(main).not.toContain('rhemlet-sci-fi-theme');
    expect(main).toContain("import '@rhemlet/engine/styles.css';");
    expect(main).toContain("import '@rhemlet/editor/styles.css';");
  });
});

describe('minimal host from one discovery snapshot', () => {
  const PRESET_ID = 'fixture/third-party';

  function presetEntry(folder: string): string {
    return `import { defineReactComponent, defineReactPreset } from '@rhemlet/engine/react';
import { defineLocalComponent, defineLocalPreset } from '@rhemlet/engine/sdk';

const definition = defineLocalComponent({
  id: '${PRESET_ID}/${folder}', name: '${folder}', version: '1.0.0',
  protocol: 'rhemlet-component/v1', form: 'leaf', props: {},
  capabilities: { interactive: true, static: true, ssr: true, offline: true },
});
export default defineReactPreset({
  protocol: 'rhemlet-react-preset/v1',
  preset: defineLocalPreset({
    protocol: 'rhemlet-preset/v1', id: '${PRESET_ID}', version: '1.0.0', components: [definition],
  }),
  components: [defineReactComponent(definition, { render: () => null })],
});`;
  }

  async function fixture(): Promise<string> {
    const parent = path.resolve('artifacts/minimal-host-discovery');
    await mkdir(parent, { recursive: true });
    const root = await mkdtemp(path.join(parent, 'consumer-'));
    await writeFile(path.join(root, 'package.json'), '{"type":"module"}');
    await mkdir(path.join(root, 'plugin', 'third-party'), { recursive: true });
    await writeFile(path.join(root, 'plugin', 'third-party', 'index.ts'), presetEntry('third-party'));
    await mkdir(path.join(root, 'theme', 'paper'), { recursive: true });
    await writeFile(path.join(root, 'theme', 'paper', 'theme.css'), '.paper { color: black; }');
    return root;
  }

  it('keeps third-party preset identity, dependencies, order and resources in both modes', async () => {
    const root = await fixture();
    const server = await startMiddlewareServer(root, { includeMinimal: true });
    try {
      const full = await server.ssrLoadModule('virtual:rhemlet/host');
      const minimal = await server.ssrLoadModule('virtual:rhemlet-minimal-host');
      for (const view of [full, minimal]) {
        const names = view.host.config.registry.map((item: { name: string }) => item.name);
        expect(names).toContain('third-party');
        expect(view.host.config.presets.map((item: { id: string }) => item.id)).toContain(PRESET_ID);
        expect(view.host.config.themes.map((item: { name: string }) => item.name)).toEqual(['paper']);
      }
      // The mode swaps the base preset only; discovered identity is unchanged.
      expect(minimal.host.config.presets.map((item: { id: string }) => item.id))
        .toEqual([PRESET_ID, 'rhemlet/minimal']);
      expect(full.host.config.presets.map((item: { id: string }) => item.id))
        .toEqual([PRESET_ID, 'rhemlet/default']);
      expect(minimal.host.config.registry.map((item: { name: string }) => item.name)).not.toContain('counter');
      expect(full.host.config.registry.map((item: { name: string }) => item.name)).toContain('counter');
      expect(minimal.host.config.key).not.toBe(full.host.config.key);

      const fullBundle = (await server.ssrLoadModule('virtual:rhemlet/bundle')).default;
      const minimalBundle = (await server.ssrLoadModule('virtual:rhemlet-minimal-bundle')).default;
      expect(minimalBundle.error).toBeUndefined();
      expect(minimalBundle.configKey).toBe(minimal.host.config.key);
      expect(fullBundle.configKey).toBe(full.host.config.key);
      expect(minimalBundle.manifest.components.map((item: { name: string }) => item.name))
        .toEqual(minimal.host.config.registry.map((item: { name: string }) => item.name));
    } finally {
      await server.close();
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  it('invalidates the minimal virtual modules when an implementation changes', async () => {
    const root = await fixture();
    try {
      const plugin = rhemlet({ includeMinimal: true });
      await resolveConfig({ root, configFile: false, logLevel: 'silent', plugins: [plugin] }, 'serve');
      // Prime the snapshot so the plugin knows the current discovery files.
      const load = plugin.load as (this: { addWatchFile(file: string): void }, id: string) => Promise<string | null>;
      await load.call({ addWatchFile: () => {} }, '\0virtual:rhemlet-minimal-host');

      const invalidated: string[] = [];
      const send = vi.fn();
      const server = {
        ws: { send },
        moduleGraph: {
          getModuleById: (id: string) => ({ id }),
          invalidateModule: (module: { id: string }) => { invalidated.push(module.id); },
        },
        config: { logger: { error: vi.fn() } },
      } as unknown as ViteDevServer;
      const handle = plugin.handleHotUpdate as unknown as (context: never) => Promise<unknown>;
      await handle.call({}, {
        file: path.join(root, 'plugin', 'third-party', 'index.ts'),
        server,
        modules: [],
        timestamp: 0,
        read: async () => '',
      } as never);

      expect(send).toHaveBeenCalledWith({ type: 'full-reload' });
      expect(invalidated).toEqual(expect.arrayContaining([
        '\0virtual:rhemlet/host',
        '\0virtual:rhemlet/registration',
        '\0virtual:rhemlet-minimal-host',
        '\0virtual:rhemlet/registration-minimal',
        '\0virtual:rhemlet-minimal-bundle',
      ]));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('bitcoin component package and Demo host registration', () => {
  const RAW_TICKER = {
    e: '24hrTicker',
    E: 1_735_689_600_000,
    s: 'BTCUSDT',
    c: '97000.12',
    P: '2.34',
    h: '98250.50',
    l: '94100.25',
    q: '1195000000',
    o: '95000.00',
  } as const;

  it('registers the bitcoin tag with preview, static and offline rendering', () => {
    expect(bitcoinPackage.definition.name).toBe('bitcoin');
    expect(bitcoinPackage.definition.form).toBe('leaf');
    expect(bitcoinPackage.definition.props.channel).toMatchObject({ default: 'binance' });
    expect(bitcoinPackage.definition.capabilities).toMatchObject({
      interactive: true,
      static: true,
      ssr: true,
      offline: true,
    });
    expect(bitcoinPackage.components).toHaveLength(1);
    expect(bitcoinPackage.components[0].definition.name).toBe('bitcoin');
    expect(bitcoinPackage.components[0].render).toBeTypeOf('function');
    expect(bitcoinPackage.components[0].renderStatic).toBeTypeOf('function');
  });

  it('maps a valid Binance ticker and rejects malformed or foreign payloads', () => {
    expect(parseBinanceTicker(RAW_TICKER, 'BTCUSDT')).toEqual({
      symbol: 'BTCUSDT',
      price: 97_000.12,
      changePercent: 2.34,
      high: 98_250.5,
      low: 94_100.25,
      quoteVolume: 1_195_000_000,
      eventTime: 1_735_689_600_000,
    });
    expect(parseBinanceTicker(RAW_TICKER, 'btcusdt')).not.toBeNull();

    const rejected = [
      null,
      undefined,
      [],
      'BTCUSDT',
      { ...RAW_TICKER, e: 'trade' },
      { ...RAW_TICKER, s: 'ETHUSDT' },
      { ...RAW_TICKER, c: 'not-a-number' },
      { ...RAW_TICKER, h: null },
      { ...RAW_TICKER, q: '-1' },
    ];
    for (const raw of rejected) expect(parseBinanceTicker(raw, 'BTCUSDT')).toBeNull();
  });

  it('keeps the bitcoin card inside the merged questionnaire example', async () => {
    const questionnaire = EXAMPLES.find(example => example.id === 'network-questionnaire');
    if (!questionnaire) throw new Error('Missing the Bitcoin questionnaire example.');
    expect(await exampleSource(questionnaire, 'en')).toContain('<bitcoin label="BTC/USDT">');
    expect(await exampleSource(questionnaire, 'zh')).toContain('<bitcoin label="BTC/USDT">');
    expect(EXAMPLES.some(example => example.id === 'bitcoin')).toBe(false);
  });

  it('grants binance and survey channels to the merged example', () => {
    const channels = getQuestionnaireNetwork()?.channels;
    expect(channels?.binance).toBeDefined();
    expect(channels?.answers).toBeDefined();
    expect(channels?.results).toBeDefined();
    expect(getQuestionnaireNetwork()).toBe(getQuestionnaireNetwork());
  });

  it('collects the directory component and style, then renders the static frame', () => {
    expect(host.config.registry.map(item => item.name)).toContain('bitcoin');
    expect(host.resources.map(item => item.id)).toContain('directory-plugin/bitcoin.css');
    const stylesheet = host.resources.find(item => item.id === 'directory-plugin/bitcoin.css');
    expect(stylesheet?.css).toContain('.rhm-bitcoin');

    const compiled = compileLocal('<bitcoin label="BTC/USDT">', { config: host.config });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    const runtime = createLocalRuntime(compiled.document);
    try {
      const rendered = renderLocalStaticDocument({
        document: compiled.document,
        runtime,
        reactConfig: host.reactConfig,
        resources: host.resources,
      });
      if (!rendered.ok) throw new Error(JSON.stringify(rendered.diagnostics));
      expect(rendered.markup).toContain('data-rhm-component="bitcoin"');
      expect(rendered.markup).toContain('rhm-bitcoin-static');
      expect(rendered.markup).toContain('data-status="static"');
      expect(rendered.markup).toContain('BTC/USDT');
    } finally {
      runtime.dispose();
    }
  });
});

describe('data-analysis component suite and Demo example', () => {
  it('registers all three data-analysis components with CSS and renders the bilingual example statically', async () => {
    const names = host.config.registry.map(item => item.name);
    expect(names).toEqual(expect.arrayContaining(['calibration-report', 'scientific-chart', 'table-export']));
    const stylesheet = host.resources.find(item => item.id === 'rhemlet-market/data-analysis.css');
    expect(stylesheet?.css).toContain('.rhm-da-card');

    const example = EXAMPLES.find(item => item.id === 'data-analysis');
    expect(example?.section).toBe('integration');
    for (const language of ['en', 'zh'] as const) {
      const source = await exampleSource(example!, language);
      const compiled = compileLocal(source, { config: host.config });
      if (!compiled.ok) throw new Error(`${language}: ${JSON.stringify(compiled.diagnostics)}`);
      const runtime = createLocalRuntime(compiled.document);
      try {
        const rendered = renderLocalStaticDocument({
          document: compiled.document,
          runtime,
          reactConfig: host.reactConfig,
          resources: host.resources,
          locale: language,
        });
        if (!rendered.ok) throw new Error(`${language}: ${JSON.stringify(rendered.diagnostics)}`);
        expect(rendered.markup).toContain('data-calibration-report');
        expect(rendered.markup).toContain('data-scientific-chart');
        expect(rendered.markup).toContain('data-table-export');
      } finally {
        runtime.dispose();
      }
    }
  });
});
