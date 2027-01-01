// Keep independent of React, extension registries and the compiler.
const sources = import.meta.glob<string>('../../content/examples/*/*/*.rmd', { query: '?raw', import: 'default' });
let loaded: { id: string; language: string; source: string } | undefined;

export const earlyExampleSource = (id: string, language: string): string | null =>
  loaded?.id === id && loaded.language === language ? loaded.source : null;

function readSetting(suffix: string): string | null {
  const current = localStorage.getItem(`rhemlet:${suffix}`);
  if (current !== null || localStorage.getItem('rhemlet:legacy-migration:v1') === '1') return current;
  return localStorage.getItem(`reactive-md:${suffix}`);
}

export function prefetchExample(worker?: Worker): void {
  if (!import.meta.env.PROD) return;
  try {
    const requested = new URLSearchParams(location.search).get('example');
    if (!requested && readSetting('documents:mode') === 'documents') return;
    const id = requested || readSetting('selection') || 'welcome';
    if (!/^[a-z0-9-]+$/.test(id)) return;
    const language = document.documentElement.lang === 'zh-CN' ? 'zh' : 'en';
    if (readSetting(`local:source:${language}:${id}`) !== null
      || (language === 'en' && readSetting(`local:source:${id}`) !== null)) return;
    const seed = document.getElementById('rhm-first-document');
    if (id === 'welcome' && seed?.dataset.example === id && seed.dataset.active === language) {
      worker?.postMessage({ prefetchExample: `example:${id}:${language}` });
      return;
    }
    const path = Object.keys(sources).find(file => file.endsWith(`/${id}/${language}.rmd`));
    if (!path) return;
    void sources[path]().then(source => {
      loaded = { id, language, source: source.replace(/\r\n?/g, '\n') };
    }).catch(() => { /* App handles missing assets on the normal route. */ });
    worker?.postMessage({ prefetchExample: `example:${id}:${language}` });
  } catch { /* Unavailable storage: let App load the selection. */ }
}
