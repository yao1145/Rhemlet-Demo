import { createHash } from 'node:crypto';
import { glob, readFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { loadLocalDirectoryHost } from '@rhemlet/engine/vite';
import { DEFAULT_HTML_OPTIONS } from './src/settings/html-options.ts';
import { exampleDocumentFunctions, exampleExpressionOptions } from './src/compilation/document-functions.ts';
import { playgroundFonts } from './vite.fonts.ts';
import { firstDocumentTemplates, staticOpening, type FirstDocument, type StaticOpening } from './vite.startup-document.ts';

/** Build only the checked-in examples. Drafts and library documents stay local. */
export function precompiledExamples(): Plugin {
  const assets = new Map<string, string>();
  const first: Partial<Record<'en' | 'zh', FirstDocument>> = {};
  const routes: Record<string, StaticOpening> = Object.create(null);
  return {
    name: 'demo-precompiled-examples',
    apply: 'build',
    async config(config) {
      const root = config.root ?? process.cwd();
      const { compileLocal, serializeLocalPrecompiled, localSourceDigest } = await import('@rhemlet/engine');
      const { renderLocalStaticMarkup } = await import('@rhemlet/engine/react/static/server');
      const { host } = await loadLocalDirectoryHost(root, { fonts: playgroundFonts });
      const options = { ...DEFAULT_HTML_OPTIONS, strict: true, markdownBreaks: true, htmlIslands: true, config: host.config };
      const manifest: Record<string, { url: string; source: string; integrity: string }> = {};
      for await (const file of glob('content/examples/*/*/{zh,en}.rmd', { cwd: root })) {
        const source = (await readFile(resolve(root, file), 'utf8')).replace(/\r\n?/g, '\n');
        const documentExpressions = exampleDocumentFunctions(basename(dirname(file)));
        const exampleOptions = { ...options, ...exampleExpressionOptions(documentExpressions) };
        const result = compileLocal(source, exampleOptions);
        if (!result.ok) continue; // Intentional diagnostics examples use the normal Worker.
        if (basename(dirname(file)) === 'welcome') {
          const language = basename(file).slice(0, 2) as 'en' | 'zh';
          const snapshot = renderLocalStaticMarkup({ document: result.document, reactConfig: host.reactConfig,
            locale: language, colorScheme: 'light' });
          // Do not show inert buttons or author code as if they were interactive.
          // If the home document becomes interactive, use its ordinary live path.
          if (snapshot.ok && !/<(?:button|input|select|textarea|iframe|script|object|embed)\b/i.test(snapshot.markup)) {
            first[language] = { source, markup: snapshot.markup };
          }
        }
        const exampleId = basename(dirname(file));
        const lang = basename(file).slice(0, 2);
        const opening = result.document.nodes[0];
        // No custom theme, author styles or live components are represented by
        // this shell. Only the compiler's complete first island may seed it.
        if (exampleId !== 'welcome' && result.document.theme === 'default' &&
          !result.document.capabilities?.styles.length && opening?.type === 'htmlIsland' && typeof opening.value === 'string') {
          const meta = JSON.parse(await readFile(resolve(root, dirname(file), 'meta.json'), 'utf8'));
          const snapshot = await staticOpening(opening.value, (lang === 'zh' ? meta.titleZh : meta.title) || exampleId);
          if (snapshot) routes[exampleId + ':' + lang] = snapshot;
        }
        const data = await serializeLocalPrecompiled(result, exampleOptions);
        const hash = createHash('sha256').update(data).digest();
        const url = 'assets/examples/' + hash.toString('hex').slice(0, 20) + '.rmdc';
        const id = 'example:' + basename(dirname(file)) + ':' + basename(file).slice(0, 2);
        manifest[id] = { url, source: localSourceDigest(source), integrity: 'sha256-' + hash.toString('base64') };
        assets.set(url, data);
      }
      return { define: { __RHM_PRECOMPILED__: JSON.stringify(manifest) } };
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html.replace('<!-- rhm-first-document-templates -->', firstDocumentTemplates(first))
          .replace('/* rhm-reading-map */ {}', () => JSON.stringify(routes).replace(/</g, '\u003c'));
      },
    },
    generateBundle() {
      for (const [fileName, source] of assets) this.emitFile({ type: 'asset', fileName, source });
    },
  };
}
