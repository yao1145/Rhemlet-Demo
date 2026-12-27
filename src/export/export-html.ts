import { createElement } from 'react';
import {
  applyLocalState, compileLocal, createLocalRuntime, createShareableHtml, resolveLocalStateBaseline,
  type Diagnostic, type LocalCompileOptions, type LocalDocument, type LocalMacroStateFile,
  type LocalNode, type LocalStateFile, type LocalValue,
} from '@rhemlet/engine';
import { LocalDocumentView, type LocalDocumentViewProps } from '@rhemlet/engine/react';
import { createLocalShareableHtml, validateLocalComponentContracts, type LocalStandaloneBundle } from '@rhemlet/engine/export';
import { getDefaultLocalConfig } from '@rhemlet/engine/sdk';
import type { EditorComponentMode } from '@rhemlet/editor';
import { exportProfiles } from 'virtual:rhemlet-export-profiles';
import { getDemoHost } from '../settings/component-mode';
import { toCapabilityGrants } from '../settings/html-options';
import { imagePolicy, resolveDocumentImages, validateImageManifest, type ImageAsset } from '../images/image-assets';

export const DEMO_GENERATOR_NAME = 'rhemlet-demo';
export const FALLBACK_DOCUMENT_TITLE = 'Rhemlet document';
const FALLBACK_PACKAGE_VERSION = '0.0.0';

export type ShareableHtmlMode = 'interactive' | 'static';
export type ShareableProfile = 'full' | 'simplify';
export interface ExportProfileResult {
  readonly profile: ShareableProfile; readonly assembly: 'static' | 'basic' | 'standard';
  readonly requiresNetwork: boolean; readonly reason?: string; readonly note?: string;
}
export const supportsExportProfiles = exportProfiles !== null;
export type ShareableColorScheme = 'light' | 'dark' | 'auto';
export type ShareableHtmlStage = 'compile' | 'assets' | 'bundle' | 'render';
export type ShareableStyleSet = 'base' | 'minimal';

export interface ShareableHtmlBuildOptions {
  onStage?: (stage: ShareableHtmlStage) => void;
  source: string;
  state: LocalStateFile;
  macroState?: LocalMacroStateFile;
  mode: ShareableHtmlMode;
  /** Full is self-contained. Simplify explicitly allows version-pinned CDN styles/fonts. */
  profile?: ShareableProfile;
  locale?: 'en' | 'zh';
  colorScheme?: ShareableColorScheme;
  compileOptions?: LocalCompileOptions;
  componentMode?: EditorComponentMode;
  title?: string;
  imageAssets?: readonly ImageAsset[];
}

export interface ShareableHtmlBuildResult {
  html: string;
  title: string;
  imageCount: number;
  document: LocalDocument;
  resolvedProfile?: ExportProfileResult;
}

export interface PreparedShareableAssets { version: string; }
export interface ShareableAssetPlan { readonly styles: ShareableStyleSet; readonly runtime: boolean; }
export interface ShareablePrepareOptions { readonly documentReady?: boolean; readonly usesExtensionBundle?: boolean; }

/** Whether an export must carry a host extension bundle instead of the baseline standalone runtime. */
export function documentUsesExtensionBundle(
  document: LocalDocument | null,
  componentMode: EditorComponentMode = 'default',
): boolean {
  if (componentMode === 'minimal') return true;
  if (!document) return false;
  const { config } = getDemoHost(componentMode);
  return Boolean(
    document.macroConfigKey
    || document.extensions?.components.length
    || config.themes.some(theme => theme.name === document.theme)
    || (document.componentDefinitions?.length && validateLocalComponentContracts({
      document, installed: getDefaultLocalConfig().registry,
    }).length > 0),
  );
}

/** Shared stylesheet/runtime plan used by both asset preparation and export build. */
export const resolveShareableAssetPlan = (
  mode: ShareableHtmlMode,
  componentMode: EditorComponentMode = 'default',
  usesExtensionBundle = componentMode === 'minimal',
): ShareableAssetPlan => ({
  styles: componentMode === 'minimal' ? 'minimal' : 'base',
  runtime: mode === 'interactive' && !usesExtensionBundle,
});

/** A build failure with optional compiler or state diagnostics. */
export class ShareableHtmlBuildError extends Error {
  readonly diagnostics: readonly Diagnostic[];
  constructor(message: string, diagnostics: readonly Diagnostic[] = []) {
    super(message);
    this.name = 'ShareableHtmlBuildError';
    this.diagnostics = diagnostics;
  }
}

/** The generated CSS/runtime/notices artifacts are unavailable. */
export class ShareableAssetsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ShareableAssetsError';
  }
}

const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** Parse the version from a package.json payload; never fail on bad input. */
export function readPackageVersion(raw: string): string {
  try {
    const value = JSON.parse(raw) as unknown;
    const version = value && typeof value === 'object' && !Array.isArray(value)
      ? (value as { version?: unknown }).version : undefined;
    if (typeof version === 'string' && version.trim()) return version.trim();
  } catch { /* Fall through to the placeholder. */ }
  return FALLBACK_PACKAGE_VERSION;
}

const plainText = (node: LocalNode): string =>
  node.type === 'image' ? (node.alt ?? '')
    : node.type === 'break' ? ' '
    : (typeof node.value === 'string' ? node.value : '') + (node.children ?? []).map(plainText).join('');

function firstHeadingTitle(nodes: LocalNode[]): string | null {
  for (const node of nodes) {
    if (node.type === 'htmlIsland' && node.islandMeta?.headings?.length) {
      const title = node.islandMeta.headings[0].title.replace(/\s+/g, ' ').trim();
      if (title) return title;
    }
    if (node.type === 'heading') return plainText(node).replace(/\s+/g, ' ').trim();
    const nested = firstHeadingTitle(node.children ?? []);
    if (nested !== null) return nested;
  }
  return null;
}

/** Plain text of the first heading, or the stable fallback title. */
export const deriveDocumentTitle = (document: LocalDocument): string =>
  firstHeadingTitle(document.nodes) || FALLBACK_DOCUMENT_TITLE;

/** All Markdown image nodes, including images inside component children. */
export function collectImageNodes(document: LocalDocument): LocalNode[] {
  const images: LocalNode[] = [];
  const walk = (nodes: LocalNode[]) => {
    for (const node of nodes) {
      if (node.type === 'image') images.push(node);
      if (node.children) walk(node.children);
    }
  };
  walk(document.nodes);
  return images;
}

export const countDocumentImages = (document: LocalDocument): number => collectImageNodes(document).length;

const sameLocalValue = (left: LocalValue, right: LocalValue): boolean =>
  Array.isArray(left) || Array.isArray(right)
    ? Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((v, i) => v === right[i])
    : Object.is(left, right);

/** Count exported parameters whose values differ (arrays compare by order and content). */
export function countParameterDifferences(
  initial: Readonly<Record<string, LocalValue>>,
  current: Readonly<Record<string, LocalValue>>,
  names?: readonly string[],
): number {
  const keys = new Set(names ?? [...Object.keys(initial), ...Object.keys(current)]);
  let count = 0;
  for (const name of keys) {
    if (!Object.hasOwn(initial, name) || !Object.hasOwn(current, name) || !sameLocalValue(initial[name], current[name])) count += 1;
  }
  return count;
}

type HostBundle = LocalStandaloneBundle & { configKey: string; notices: string };
type HostBundleModule = { readonly default: HostBundle | { error: string; diagnostics: readonly Diagnostic[] } };

/** Cache a loader promise; failed loads clear the cache so reopening retries. */
function cachedLoader<T>(load: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | null = null;
  return () => (cached ??= load().catch((error: unknown) => {
    cached = null;
    throw error instanceof ShareableAssetsError ? error : new ShareableAssetsError(errorText(error));
  }));
}

const cssLoader = (importer: () => Promise<{ default: string }>, emptyMessage: string) =>
  cachedLoader(async () => {
    const [css, printCss] = await Promise.all([importer(), import('virtual:rhemlet-assets/print-css')]);
    if (!css.default.trim()) throw new ShareableAssetsError(emptyMessage);
    return `${css.default}\n${printCss.default}`;
  });

const loadPackageMetadata = cachedLoader(async () => ({
  packageVersion: readPackageVersion((await import('virtual:rhemlet-assets/package-json')).default),
}));
const loadBaseCss = cssLoader(() => import('virtual:rhemlet-assets/base-css'), 'The generated document stylesheet is empty.');
const loadMinimalCss = cssLoader(() => import('virtual:rhemlet-assets/minimal-css'), 'The generated minimal stylesheet is empty.');
const loadProfileCss = cachedLoader(async () => {
  const [core, print] = await Promise.all([exportProfiles!.core(), import('virtual:rhemlet-assets/print-css')]);
  if (!core.trim()) throw new ShareableAssetsError('The core export stylesheet is empty.');
  // Exact published bytes are needed to verify that this pair can be linked by URL.
  return `${core}\n${print.default}`;
});
const loadProfileNotices = cachedLoader(async (): Promise<{ reader: string; basic: string; math: string }> => {
  const notices = JSON.parse(await exportProfiles!.notices());
  if (!notices || !['reader', 'basic', 'math'].every(key => typeof notices[key] === 'string' && notices[key].trim())) {
    throw new ShareableAssetsError('The notices for the selected export assets are missing.');
  }
  return notices;
});
async function loadSelectedAssets(assembly: 'static' | 'basic', hasMath: boolean, profile: ShareableProfile) {
  const [css, runtimeScript, mathCss, notices] = await Promise.all([
    loadProfileCss(), assembly === 'basic' ? exportProfiles!.runtime() : '',
    hasMath && profile === 'full' ? exportProfiles!.math() : undefined, loadProfileNotices(),
  ]);
  return { css, runtimeScript, mathCss, notices };
}
const loadNotices = cachedLoader(async () => (await import('virtual:rhemlet-assets/notices')).default);
const loadRuntimeScript = cachedLoader(async () => {
  const { default: script } = await import('virtual:rhemlet-assets/runtime');
  if (!script.trim()) throw new ShareableAssetsError('The generated standalone runtime is empty.');
  return script;
});
const loadMinimalBundle = cachedLoader<HostBundleModule>(() => import('virtual:rhemlet-minimal-bundle'));
const loadDefaultBundle = cachedLoader<HostBundleModule>(() => import('virtual:rhemlet/bundle'));

/** Route-selected stylesheet; preparation and build share this function. */
export const loadShareableStyles = (styles: ShareableStyleSet): Promise<string> =>
  styles === 'minimal' ? loadMinimalCss() : loadBaseCss();

/** Preload only the stylesheet and runtime/bundle required by the active export route. */
export async function prepareShareableHtmlAssets(
  mode: ShareableHtmlMode,
  componentMode: EditorComponentMode = 'default',
  options: ShareablePrepareOptions = {},
): Promise<PreparedShareableAssets> {
  const hostBundle = options.usesExtensionBundle ?? componentMode === 'minimal';
  const plan = resolveShareableAssetPlan(mode, componentMode, hostBundle);
  const warm: Promise<unknown>[] = [];
  if (options.documentReady !== false && (!exportProfiles || hostBundle)) {
    warm.push(loadShareableStyles(plan.styles));
    if (plan.runtime) warm.push(loadRuntimeScript());
    else if (mode === 'interactive') warm.push((componentMode === 'minimal' ? loadMinimalBundle : loadDefaultBundle)());
  }
  const [info] = await Promise.all([loadPackageMetadata(), Promise.all(warm)]);
  return { version: info.packageVersion };
}

export function formatBuildError(error: unknown): string {
  if (error instanceof ShareableHtmlBuildError && error.diagnostics.length) {
    const detail = error.diagnostics.slice(0, 3).map(d => `${d.line}:${d.column} ${d.message}`).join(' ');
    return detail ? `${error.message} ${detail}` : error.message;
  }
  return errorText(error);
}

/** Compile, rebase state, SSR-render markup, and assemble the shareable HTML document. */
export async function buildShareableHtml(options: ShareableHtmlBuildOptions): Promise<ShareableHtmlBuildResult> {
  const reportStage = (stage: ShareableHtmlStage) => { try { options.onStage?.(stage); } catch { /* telemetry only */ } };
  reportStage('compile');
  const minimal = options.componentMode === 'minimal';
  const { config: demoConfig, reactConfig, resources, notices } = getDemoHost(options.componentMode);
  const { source, state, mode } = options;
  const profile = options.profile ?? 'full';
  if (profile === 'simplify' && !exportProfiles) {
    throw new ShareableAssetsError('The installed engine does not support Simplify. Choose Full instead.');
  }
  const locale: 'en' | 'zh' = options.locale === 'zh' ? 'zh' : 'en';
  const colorScheme: ShareableColorScheme = options.colorScheme ?? 'auto';

  const { htmlIslands: _unused, ...exportCompileOptions } = options.compileOptions ?? {};
  const compileOptions = { ...exportCompileOptions, config: exportCompileOptions.config ?? demoConfig };
  const compiled = compileLocal(source, compileOptions);
  if (!compiled.ok) throw new ShareableHtmlBuildError('The document does not compile.', compiled.diagnostics);

  const document = compiled.document;
  reportStage('assets');
  const usesExtensions = documentUsesExtensionBundle(document, options.componentMode);
  if (usesExtensions && compileOptions.config.key !== demoConfig.key) {
    throw new ShareableHtmlBuildError('This document requires an extension configuration that is not installed in the Demo.');
  }
  const imageCount = collectImageNodes(document).length;
  const resolved = resolveDocumentImages(document, validateImageManifest(options.imageAssets ?? []));
  if (resolved.missing.length > 0) {
    throw new ShareableHtmlBuildError(`Choose files for these image references before exporting: ${resolved.missing.join(', ')}`);
  }

  const macroState = mode === 'interactive' ? options.macroState : undefined;
  const baseline = resolveLocalStateBaseline(document, state, macroState);
  if (!baseline.ok) throw new ShareableHtmlBuildError('The selected state does not match this document.', baseline.diagnostics);

  const plan = resolveShareableAssetPlan(mode, options.componentMode, usesExtensions);
  const metadata = await loadPackageMetadata();
  let bundle: LocalStandaloneBundle | undefined;
  let extensionNotices = usesExtensions
    ? notices.map(n => [n.id, n.license, n.text].filter(Boolean).join('\n')).join('\n\n')
    : '';
  if (usesExtensions && mode === 'interactive') {
    reportStage('bundle');
    const { default: built } = await (minimal ? loadMinimalBundle() : loadDefaultBundle());
    if ('error' in built) throw new ShareableHtmlBuildError(built.error, built.diagnostics);
    if (built.configKey !== demoConfig.key) throw new ShareableAssetsError('The extension bundle is stale. Restart or rebuild the Demo.');
    bundle = built;
    extensionNotices = built.notices;
  }

  const title = options.title?.trim() || deriveDocumentTitle(document);
  reportStage('render');
  const runtime = createLocalRuntime(baseline.baseline.document);
  let staticMarkup: string;
  try {
    if (macroState !== undefined) {
      const errors = applyLocalState(runtime, state, { macroState });
      if (errors.length) throw new ShareableHtmlBuildError('The macro state could not be restored.', errors);
    }
    const { renderToString } = await import('react-dom/server');
    const viewProps: LocalDocumentViewProps & { staticFirst?: boolean } = {
      ...imagePolicy(resolved.images), document: baseline.baseline.document, runtime, reactConfig,
      capabilityGrants: toCapabilityGrants(compileOptions), mode, staticFirst: mode === 'interactive', locale, colorScheme,
    };
    if (usesExtensions) {
      const { renderLocalStaticDocument } = await import('@rhemlet/engine/react/server');
      const rendered = renderLocalStaticDocument({ ...viewProps, resources });
      if (!rendered.ok) throw new ShareableHtmlBuildError('Extension static rendering failed.', rendered.diagnostics);
      staticMarkup = rendered.markup;
    } else {
      staticMarkup = renderToString(createElement(LocalDocumentView, viewProps));
    }
  } finally {
    runtime.dispose();
  }

  const runtimeConfig = plan.runtime ? getDefaultLocalConfig() : compileOptions.config;
  const reuseCompilation = runtimeConfig.key === compileOptions.config.key;
  const common = {
    title, source, state, macroState, staticMarkup, mode, locale, colorScheme, profile,
    generator: { name: DEMO_GENERATOR_NAME, version: metadata.packageVersion },
    assets: 'inline' as const, imageCount, images: resolved.images,
  };
  const result = (html: string, resolvedProfile?: ExportProfileResult) => ({
    html, title, imageCount, document: baseline.baseline.document, resolvedProfile,
  });
  let selection: ExportProfileResult | undefined;
  let fallbackReason: string | undefined;
  const onProfileResolved = (actual: ExportProfileResult) => { selection = actual; };
  const stockConfig = getDefaultLocalConfig();
  // The Demo host has additional packages installed even for plain text. Only
  // use standard compilation after checking actual component contracts, themes
  // and macros against that host. Never pass a bank of custom options to a
  // smaller renderer by merely throwing away the user's capability grants.
  if (exportProfiles && !usesExtensions && (compileOptions.config.key === demoConfig.key || compileOptions.config.key === stockConfig.key)) {
    const { config: _host, ...stockOptions } = compileOptions;
    const stock = compileOptions.config.key === stockConfig.key ? compiled : compileLocal(source, stockOptions);
    const inspect = exportProfiles.inspect({ source, compiled: stock, mode, compileOptions: stockOptions, macroState });
    fallbackReason = inspect.reason;
    if (stock.ok && inspect.assembly !== 'standard') {
      let simplifyAssets: Awaited<ReturnType<typeof loadSelectedAssets>> | undefined;
      try { simplifyAssets = await loadSelectedAssets(inspect.assembly, inspect.hasMath, profile); }
      catch { fallbackReason = 'The smaller export assets could not be loaded.'; }
      if (simplifyAssets) {
        try {
          const opts = { ...common, css: simplifyAssets.css, compiled: stock, compileOptions: stockOptions, onProfileResolved, simplifyAssets };
          const html = createShareableHtml(opts);
          // Final SDK validation (sealed IR, formula budget) can still require
          // the full implementation and its matching CSS.
          if (selection?.profile === profile && selection.assembly === inspect.assembly && !selection.reason) return result(html, selection);
        } catch (error) {
          if (!(error && typeof error === 'object' && 'code' in error && error.code === 'RHEMLET_FULL_RUNTIME_REQUIRED')) throw error;
          // A failed attempt need not call onProfileResolved. Preserve its
          // explanation rather than reporting the subsequent full host as the cause.
          fallbackReason = error instanceof Error
            ? error.message.replace(/^Cannot use smaller playback: /, '').replace(/ Supply runtimeScript for the full offline fallback\.$/, '')
            : 'The compact runtime cannot restore this document.';
        }
      }
    }
  }
  const [css, runtimeScript, standardNotices] = await Promise.all([
    loadShareableStyles(plan.styles), plan.runtime ? loadRuntimeScript() : undefined, loadNotices(),
  ]);
  const firstReason = selection?.reason ?? fallbackReason;
  const opts = {
    ...common, css, runtimeScript, onProfileResolved, notices: `${standardNotices}\n${extensionNotices}`,
    compiled: reuseCompilation ? compiled : undefined,
    compileOptions: reuseCompilation ? compileOptions : { ...compileOptions, config: runtimeConfig },
  };
  const html = usesExtensions
    ? createLocalShareableHtml({ ...opts, document, config: demoConfig, resources, bundle })
    : createShareableHtml(opts);
  if (profile === 'simplify' && !selection) throw new ShareableAssetsError('The engine did not confirm the Simplify export profile.');
  return result(html, firstReason && selection ? { ...selection, reason: firstReason } : selection);
}
