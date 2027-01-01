import { useLayoutEffect, useRef, useState } from 'react';

export type AppView = 'playground' | 'streaming' | 'guide';

function isGuidePage(pathname: string, search: string) {
  return /\/docs\/(?:index\.html)?$/.test(pathname)
    || new URLSearchParams(search).get('view') === 'guide';
}

export function resolveAppView(pathname: string, search: string): AppView {
  if (isGuidePage(pathname, search)) return 'guide';
  return new URLSearchParams(search).get('view') === 'streaming' ? 'streaming' : 'playground';
}

export function siteViewUrl(currentHref: string, next: AppView, workbenchHref: string): URL {
  const url = new URL(next === 'guide' ? '../docs/' : '../playground/', currentHref);
  if (next !== 'guide') {
    url.search = new URL(workbenchHref).search;
    url.searchParams.delete('view');
    if (next === 'streaming') url.searchParams.set('view', next);
  }
  const language = new URLSearchParams(new URL(currentHref).search).get('lang');
  if (language) url.searchParams.set('lang', language);
  return url;
}

export function playgroundDocumentUrl(currentHref: string, exampleId: string | null): URL {
  const url = new URL(currentHref);
  if (exampleId) url.searchParams.set('example', exampleId);
  else url.searchParams.delete('example');
  url.hash = '';
  return url;
}

function currentView(): AppView {
  return resolveAppView(location.pathname, location.search);
}

// Both entries can be opened directly. Within a session keep the editor, its
// draft and the compile worker alive while the reader consults the guide.
export function useSiteView() {
  const [view, setView] = useState(currentView);
  const workbench = useRef(new URL(location.href));

  useLayoutEffect(() => {
    if (new URLSearchParams(location.search).get('view') === 'guide') {
      const docs = new URL('../docs/', location.href);
      docs.search = location.search;
      docs.searchParams.delete('view');
      docs.hash = location.hash;
      history.replaceState(history.state, '', docs);
    }
    const restore = () => setView(currentView());
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  function navigate(next: AppView) {
    if (view === next) return;
    if (view !== 'guide') workbench.current = new URL(location.href);
    const url = siteViewUrl(location.href, next, workbench.current.href);
    history.pushState(null, '', url);
    setView(next);
    window.scrollTo(0, 0);
  }

  return [view, navigate] as const;
}
