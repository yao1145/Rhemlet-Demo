import { codeHighlightAliases } from './vite.code-highlights.ts';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { rhemlet } from '@rhemlet/engine/vite';
import { precompiledExamples } from './vite.precompiled.ts';
import { exportAssets } from './vite.export-assets.ts';
import { devMeta } from './vite.dev-meta.ts';
import { playgroundFonts } from './vite.fonts.ts';
import { websiteFonts } from './vite.web-fonts.ts';
import { recordStartupOwnership } from './vite.startup-budget.ts';
import { llms } from './vite.llms.ts';
import { pdfExport } from './vite.pdf-export.ts';
import { surveyApi } from './vite.survey.ts';

function earlyWorker(): Plugin {
  let base = '/';
  return {
    name: 'demo-early-worker',
    apply: 'build',
    configResolved(config) { base = config.base; },
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle, path }) {
        if (!path.endsWith('/playground/index.html')) return;
        const entry = Object.values(bundle ?? {}).find(asset =>
          asset.type === 'chunk' && asset.isEntry && asset.name === 'worker-boot');
        if (!entry) return;
        return [{ tag: 'script', attrs: { type: 'module', async: true, src: base + entry.fileName }, injectTo: 'head-prepend' }];
      },
    },
  };
}

/** Let the stylesheet shared by the reader and editor win over speculative
 * module preloads. The complete graph still preloads in parallel. */
function firstStylesheet(): Plugin {
  return {
    name: 'demo-first-stylesheet', apply: 'build',
    transformIndexHtml: { order: 'post', handler(html) {
      const link = /<link\b[^>]*\brel="stylesheet"[^>]*>/g;
      const styles = html.match(link);
      if (!styles?.length) return html;
      return html.replace(link, '').replace(/<meta charset="[^"]*"\s*\/?>/i,
        meta => meta + '\n' + styles.map(tag => tag.replace('<link ', '<link fetchpriority="high" ')).join('\n'));
    } },
  };
}

/** Omit engine-emitted standalone bundle files that the Demo site never references. */
function omitStandaloneAssets(): Plugin {
  return {
    name: 'demo-omit-standalone-assets',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      delete bundle['rhemlet-standalone.js'];
      delete bundle['rhemlet-export.json'];
    },
  };
}

export default defineConfig(({ mode }) => ({
  appType: 'mpa',
  // Keep optional highlight grammars out of the compiler's initial bundle.
  worker: { format: 'es' },
  resolve: { alias: codeHighlightAliases },
  plugins: [react(), websiteFonts(), earlyWorker(), precompiledExamples(), rhemlet({
    includeMinimal: true, fonts: playgroundFonts,
    // Keep acceptance-only SDK examples out of the production registry.
    ...(mode === 'v3-plugins' ? { pluginDir: 'scripts/fixtures/v3-plugins' } : {}),
  }), devMeta(), exportAssets(), pdfExport(), surveyApi(), llms(), firstStylesheet(), omitStandaloneAssets(), recordStartupOwnership()],
  // Vitest and the host bundle builder use their own Vite instances.
  cacheDir: 'node_modules/.vite-demo',
  // The export dialog imports the server renderer on demand. Pre-bundle it so
  // the first use in a dev session cannot hit a stale optimized-dependency URL
  // after Vite discovers it late.
  optimizeDeps: { include: ['react-dom/server'] },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  build: {
    rolldownOptions: {
      input: { home: 'index.html', docs: 'docs/index.html', main: 'playground/index.html', 'worker-boot': 'src/compilation/worker-boot.ts' },
    },
  },
}));
