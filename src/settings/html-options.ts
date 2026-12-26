import type { LocalCompileOptions, LocalHtmlOptions } from '@rhemlet/engine';

/** Explicit capability switches so CSS-off differs from an omitted default. */
export type DemoHtmlOptions = Required<LocalHtmlOptions>;

export const DEFAULT_HTML_OPTIONS: DemoHtmlOptions = Object.freeze({
  enableCss: true,
  enableJavaScript: false,
  enableExtendedHtml: false,
});

export const freshHtmlOptions = (): DemoHtmlOptions => ({ ...DEFAULT_HTML_OPTIONS });

export const isDefaultHtmlOptions = (options: DemoHtmlOptions): boolean =>
  options.enableCss === DEFAULT_HTML_OPTIONS.enableCss
  && options.enableJavaScript === DEFAULT_HTML_OPTIONS.enableJavaScript
  && options.enableExtendedHtml === DEFAULT_HTML_OPTIONS.enableExtendedHtml;

/** Derive mount grants from compile options, copying only the three capability flags. */
export function toCapabilityGrants(options?: LocalCompileOptions | null): LocalHtmlOptions | undefined {
  if (!options) return undefined;
  return {
    enableCss: options.enableCss ?? DEFAULT_HTML_OPTIONS.enableCss,
    enableJavaScript: options.enableJavaScript ?? DEFAULT_HTML_OPTIONS.enableJavaScript,
    enableExtendedHtml: options.enableExtendedHtml ?? DEFAULT_HTML_OPTIONS.enableExtendedHtml,
  };
}

/** Write all three flags explicitly so compile keys distinguish false from omitted. */
export function toCompileOptions(options?: LocalCompileOptions | null): LocalCompileOptions | undefined {
  const grants = toCapabilityGrants(options);
  return grants && (options?.limits ? { ...grants, limits: options.limits } : grants);
}
