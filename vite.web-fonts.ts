import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

// Standard's stylesheet is self-contained so the exact same document can be
// exported as one offline HTML file. That is the wrong transport for a website:
// inlined font bytes delay even a page containing no math. Change *only* normal
// CSS modules; embedded strings and standalone/export assets keep their fonts.
const inlineWoff2 = /url\((["']?)data:font\/woff2;base64,([A-Za-z0-9+/]+={0,2})\1\)/g;
const cache = 'node_modules/.cache/reactive-md-web-fonts';
export function websiteFonts(): Plugin {
  let cacheDir: string;
  const files = new Map<string, Promise<void>>();
  return {
    name: 'demo-demand-loaded-web-fonts',
    apply: 'build',
    enforce: 'pre',
    configResolved(config) { cacheDir = resolve(config.root, cache); },
    async transform(css, id) {
      if (!id.endsWith('.css') || !css.includes('data:font/woff2;base64,')) return;
      await mkdir(cacheDir, { recursive: true });
      const needed: Promise<void>[] = [];
      const code = css.replace(inlineWoff2, (original, _quote, base64: string) => {
        const bytes = Buffer.from(base64, 'base64');
        if (bytes.subarray(0, 4).toString('ascii') !== 'wOF2') return original;
        const name = 'rmd-' + createHash('sha256').update(bytes).digest('hex').slice(0, 20) + '.woff2';
        let writing = files.get(name);
        if (!writing) {
          writing = writeFile(resolve(cacheDir, name), bytes);
          files.set(name, writing);
        }
        needed.push(writing);
        // Vite fingerprints the file and resolves its final URL against the site
        // base (also when deployed in a subdirectory or with a relative base).
        return 'url("/' + cache + '/' + name + '?no-inline")';
      });
      if (!needed.length) return;
      await Promise.all(needed);
      return { code, map: null };
    },
  };
}
