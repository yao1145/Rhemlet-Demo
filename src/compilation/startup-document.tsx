import { useCallback } from 'react';

export interface StartupDocument {
  shell: HTMLElement;
  article: HTMLElement;
  id: string;
  source: string | null;
  language: string;
}

/** Read the build-rendered example handoff; App still resolves authoritative state. */
export function readStartupDocument(): StartupDocument | null {
  const shell = document.querySelector<HTMLElement>('#rhm-first-document[data-active]');
  const article = shell?.querySelector<HTMLElement>('article[data-rhm-startup]');
  const encoded = shell?.querySelector('script[data-source]');
  if (!shell || !article || !shell.dataset.example || !shell.dataset.active) return null;
  try {
    const source: unknown = encoded?.textContent ? JSON.parse(encoded.textContent) : null;
    if (source !== null && typeof source !== 'string') return null;
    return { shell, article, source, language: shell.dataset.active, id: shell.dataset.example };
  } catch { return null; }
}

/** Move the exact pre-rendered element rather than cloning innerHTML. */
export function StartupFallback({ seed, colorScheme }: { seed: StartupDocument; colorScheme: string }) {
  const place = useCallback((slot: HTMLDivElement | null) => {
    if (!slot) return;
    seed.article.style.colorScheme = colorScheme;
    seed.article.dataset.colorScheme = colorScheme;
    if (seed.article.parentNode !== slot) slot.replaceChildren(seed.article);
  }, [seed, colorScheme]);
  return <div ref={place} />;
}
