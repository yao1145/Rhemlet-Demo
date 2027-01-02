import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { init, parse as parseEsm } from 'es-module-lexer';
import type { Plugin } from 'vite';

const MODULE_ID = 'virtual:rhemlet-dev-meta';
const RESOLVED_ID = `\0${MODULE_ID}`;

const API_GROUPS = [
  { id: 'engine', label: '@rhemlet/engine' },
  { id: 'react', label: '@rhemlet/engine/react' },
  { id: 'editor', label: '@rhemlet/editor' },
  { id: 'authoring', label: '@rhemlet/engine/authoring' },
] as const;

async function readVersion(pkgName: string): Promise<string> {
  const file = fileURLToPath(import.meta.resolve(`${pkgName}/package.json`));
  const pkg = JSON.parse(await readFile(file, 'utf8')) as { version?: string };
  return pkg.version ?? '0.0.0';
}

async function readExportNames(specifier: string): Promise<string[]> {
  await init;
  const visited = new Set<string>();
  const names = new Set<string>();

  async function collect(file: string): Promise<void> {
    if (visited.has(file)) return;
    visited.add(file);
    const source = await readFile(file, 'utf8');
    const [imports, exports] = parseEsm(source);
    for (const exp of exports) {
      if (exp.n && exp.n !== 'default' && !exp.n.startsWith('__')) names.add(exp.n);
    }
    // Follow bare `export * from '...'` re-exports if a future package version splits chunks.
    for (const match of source.matchAll(/^\s*export\s*\*\s*from\s*['"]([^'"]+)['"]/gm)) {
      const target = match[1];
      if (target.startsWith('.') && imports.some(i => i.n === target)) {
        await collect(resolve(dirname(file), target));
      }
    }
  }

  await collect(fileURLToPath(import.meta.resolve(specifier)));
  return [...names].sort((a, b) => a.localeCompare(b));
}

export function devMeta(): Plugin {
  return {
    name: 'rhemlet-demo-dev-meta',
    resolveId(id) {
      return id === MODULE_ID ? RESOLVED_ID : null;
    },
    async load(id) {
      if (id !== RESOLVED_ID) return null;
      const [engineVersion, editorVersion, viteVersion, ...groupNames] = await Promise.all([
        readVersion('@rhemlet/engine'),
        readVersion('@rhemlet/editor'),
        readVersion('vite'),
        ...API_GROUPS.map(group => readExportNames(group.label)),
      ]);
      const apiGroups = API_GROUPS.map((group, index) => ({
        id: group.id,
        label: group.label,
        names: groupNames[index],
      }));
      return [
        `export const engineVersion = ${JSON.stringify(engineVersion)};`,
        `export const editorVersion = ${JSON.stringify(editorVersion)};`,
        `export const viteVersion = ${JSON.stringify(viteVersion)};`,
        `export const apiGroups = ${JSON.stringify(apiGroups)};`,
      ].join('\n');
    },
  };
}
