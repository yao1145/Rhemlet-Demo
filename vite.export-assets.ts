import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';
import {
  listExportAssets,
  readExportAsset,
  resolveExportAsset,
  type ExportAssetId,
} from '@rhemlet/engine/export-assets';

/**
 * Inline the engine's export assets through `@rhemlet/engine/export-assets`.
 *
 * `virtual:rhemlet-minimal-bundle` is served by `rhemlet({ includeMinimal: true })`
 * so the minimal host and its bundle come from one discovery snapshot and keep
 * the same packages, preset identities and resources as the default host.
 */
const PREFIX = 'virtual:rhemlet-assets/';
const PROFILES = 'virtual:rhemlet-export-profiles';
const ASSET_IDS = new Set<string>(listExportAssets().assets.map(asset => asset.id));
const PROFILE_ASSETS = { core: 'core-css', math: 'offline-math-css', runtime: 'simplify-runtime', notices: 'adaptive-notices' };

// An older published engine can still export Full. Only a matching asset
// manifest enables the new SDK call and its lazy assets in the built Demo.
function profileModule(): string {
  if (!Object.values(PROFILE_ASSETS).every(id => ASSET_IDS.has(id))) return 'export const exportProfiles = null;';
  const loaders = Object.entries(PROFILE_ASSETS).map(([key, id]) =>
    `${key}: () => import(${JSON.stringify(PREFIX + id)}).then(m => m.default)`);
  return `import { inspectShareableExport as inspect } from '@rhemlet/engine/export';
    export const exportProfiles = { inspect, ${loaders.join(', ')} };`;
}

function exportAssetId(name: string): ExportAssetId {
  if (!ASSET_IDS.has(name)) throw new Error('Unknown engine export asset: ' + name);
  return name as ExportAssetId;
}

export function exportAssets(): Plugin {
  return {
    name: 'rhemlet-demo-export-assets',
    resolveId(id) { return id === PROFILES || id.startsWith(PREFIX) ? '\0' + id : null; },
    async load(id) {
      if (id === '\0' + PROFILES) return profileModule();
      if (!id.startsWith('\0' + PREFIX)) return null;
      const asset = id.slice(PREFIX.length + 1);
      if (asset === 'minimal-css') {
        const file = fileURLToPath(import.meta.resolve('@rhemlet/engine/styles/minimal.css'));
        this.addWatchFile(file);
        return 'export default ' + JSON.stringify(await readFile(file, 'utf8')) + ';';
      }
      const name = exportAssetId(asset);
      this.addWatchFile(fileURLToPath(resolveExportAsset(name)));
      return 'export default ' + JSON.stringify(readExportAsset(name)) + ';';
    },
  };
}
