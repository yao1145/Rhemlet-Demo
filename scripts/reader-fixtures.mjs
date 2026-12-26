import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const specs = [
  ['Long doc', '星辰之链'],
  ['Long md', '计算概论（B）期末 Cheat Sheet'],
  ['Multi conponents', '全语法压力文档'],
];

export function fixtureDirectory(env = process.env) {
  return env.RHM_FIXTURES ?? env.RMD_FIXTURES;
}

export async function loadReaderFixtures(directory) {
  if (!directory) return [];
  return Promise.all(specs.map(async ([stem, title]) => {
    for (const suffix of ['.rmd', '.reactive.md']) {
      const name = stem + suffix;
      try {
        return { name, title, source: await readFile(join(directory, name), 'utf8') };
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    throw new Error(`Missing ${stem}.rmd or ${stem}.reactive.md in ${directory}`);
  }));
}

// Select the key the compared build actually consumes, without seeding both
// namespaces or accidentally verifying the welcome page against itself.
export function readerStoragePrefix(html) {
  const body = html.match(/<body\b[^>]*>/i)?.[0];
  const classes = body?.match(/\bclass\s*=\s*["']([^"']*)["']/i)?.[1]?.split(/\s+/) ?? [];
  if (classes.includes('rhemlet-theme')) return 'rhemlet';
  if (classes.includes('reactive-md-theme')) return 'reactive-md';
  throw new Error('Cannot identify Playground build from its HTML body class.');
}
