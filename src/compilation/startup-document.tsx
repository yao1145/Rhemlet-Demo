import { useCallback } from 'react';

export interface StartupDocument {
  shell: HTMLElement;
  article: HTMLElement;
  id: string;
  source: string | null;
  language: string;
}

/** Only the build-rendered example can seed this read-only handoff.
 * Resolving storage, URL, locale and the source again in App remains authoritative. */
export function readStartupDocument(): StartupDocument | null {
  const shell = document.querySelector<HTMLElement>('#rmd-first-document[data-active]');
  const article = shell?.querySelector<HTMLElement>('article[data-rmd-startup]');
  const encoded = shell?.querySelector('script[data-source]');
  if (!shell || !article || !shell.dataset.example || !shell.dataset.active) return null;
  try {
    // Only welcome carries its full source in HTML. Every other example keeps
    // the normal raw-asset path. App fills this slot from that exact bundled
    // source (never a draft) before a changed source can use the preview.
    const source: unknown = encoded?.textContent ? JSON.parse(encoded.textContent) : null;
    if (source !== null && typeof source !== 'string') return null;
    return { shell, article, source, language: shell.dataset.active, id: shell.dataset.example };
  } catch { return null; }
}

/** Move the exact element, not an innerHTML copy. App's static and live articles
 * are never painted atop one another; on failure a real diagnostic replaces it. */
export function StartupFallback({ seed, colorScheme }: { seed: StartupDocument; colorScheme: string }) {
  const place = useCallback((slot: HTMLDivElement | null) => {
    if (slot) {
      seed.article.style.colorScheme = colorScheme;
      seed.article.dataset.colorScheme = colorScheme;
      if (seed.article.parentNode !== slot) slot.replaceChildren(seed.article);
    }
  }, [seed, colorScheme]);
  return <div ref={place} />;
}
