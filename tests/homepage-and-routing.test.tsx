import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { compileLocal } from '@rhemlet/engine';
import { playgroundDocumentUrl, resolveAppView, siteViewUrl } from '../src/app/site-view';
import { ViewLoading } from '../src/app/view-loading';
import { ContentLoading } from '../src/content/content-load';
import { WaveDemo } from '../src/home/WaveDemo';
import { LanguageProvider } from '../src/ui/i18n';
import { initialLanguage, LANGUAGE_STORAGE_KEY, localizedLink, rememberLanguage } from '../src/ui/language';
import { LoadingWave } from '../src/ui/loading-wave';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

function extractInlineScript(relativePath: string): string {
  const html = readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!match) throw new Error(`Missing inline script in ${relativePath}`);
  return match[1];
}

function runBootScript(
  relativePath: string,
  options: { href: string; storage?: Record<string, string>; languages?: string[]; dark?: boolean },
) {
  const url = new URL(options.href);
  const replaced: string[] = [];
  const meta = { content: '#fcfbf7' };
  const documentElement = { lang: 'en', dataset: {} as Record<string, string> };
  const storage = memoryStorage(options.storage);
  runInNewContext(extractInlineScript(relativePath), {
    URLSearchParams,
    location: {
      href: url.href,
      search: url.search,
      hash: url.hash,
      replace(target: string) { replaced.push(target); },
    },
    localStorage: storage,
    navigator: { languages: options.languages ?? ['en-US'], language: (options.languages ?? ['en-US'])[0] },
    matchMedia: () => ({ matches: Boolean(options.dark) }),
    document: {
      documentElement,
      querySelector: () => meta,
    },
  });
  return { replaced, lang: documentElement.lang, theme: documentElement.dataset.theme, themeColor: meta.content };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('language detection and link localization', () => {
  function stubBrowser(href: string, storage: Record<string, string> = {}, languages = ['en-US']) {
    const url = new URL(href);
    const localStorage = memoryStorage(storage);
    const replaced: string[] = [];
    const location = { href: url.href, search: url.search, pathname: url.pathname };
    const history = {
      state: null,
      replaceState(_state: unknown, _title: string, next: URL | string) {
        const nextUrl = new URL(String(next), url.href);
        location.href = nextUrl.href;
        location.search = nextUrl.search;
        location.pathname = nextUrl.pathname;
        replaced.push(nextUrl.href);
      },
    };
    vi.stubGlobal('window', { location, localStorage });
    vi.stubGlobal('location', location);
    vi.stubGlobal('localStorage', localStorage);
    vi.stubGlobal('history', history);
    vi.stubGlobal('navigator', { languages, language: languages[0] });
    return { localStorage, replaced };
  }

  it('prefers query parameter, then saved/legacy preference, then browser locale', () => {
    stubBrowser('https://yaozi.raricy.com/?lang=zh', { [LANGUAGE_STORAGE_KEY]: 'en' }, ['en-US']);
    expect(initialLanguage()).toBe('zh');

    stubBrowser('https://yaozi.raricy.com/', { [LANGUAGE_STORAGE_KEY]: 'zh' }, ['en-US']);
    expect(initialLanguage()).toBe('zh');

    stubBrowser('https://yaozi.raricy.com/', { 'reactive-md:language': 'zh' }, ['en-US']);
    expect(initialLanguage()).toBe('zh');

    stubBrowser('https://yaozi.raricy.com/', {}, ['fr-FR', 'zh-HK', 'en-US']);
    expect(initialLanguage()).toBe('zh');

    stubBrowser('https://yaozi.raricy.com/', {}, ['en-GB', 'zh-CN']);
    expect(initialLanguage()).toBe('en');
  });

  it('persists manual language choice and only propagates ?lang= when active in the URL', () => {
    const plain = stubBrowser('https://yaozi.raricy.com/');
    rememberLanguage('zh');
    expect(plain.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('zh');
    expect(plain.replaced).toEqual([]);
    expect(localizedLink('./docs/', 'zh')).toBe('https://yaozi.raricy.com/docs/');

    const overridden = stubBrowser('https://yaozi.raricy.com/?lang=en');
    rememberLanguage('zh');
    expect(overridden.replaced).toEqual(['https://yaozi.raricy.com/?lang=zh']);
    expect(localizedLink('./playground/?example=classroom', 'zh'))
      .toBe('https://yaozi.raricy.com/playground/?example=classroom&lang=zh');
  });
});

describe('site view routing between Playground, Streaming and Docs', () => {
  it('resolves the active view from pathname and query parameters', () => {
    expect(resolveAppView('/docs/', '')).toBe('guide');
    expect(resolveAppView('/docs/index.html', '')).toBe('guide');
    expect(resolveAppView('/playground/', '?view=guide')).toBe('guide');
    expect(resolveAppView('/playground/', '?view=streaming')).toBe('streaming');
    expect(resolveAppView('/playground/', '?example=classroom')).toBe('playground');
  });

  it('builds sibling URLs while preserving workbench selection and explicit language overrides', () => {
    const docsUrl = siteViewUrl(
      'https://yaozi.raricy.com/playground/?example=classroom&lang=zh',
      'guide',
      'https://yaozi.raricy.com/playground/?example=classroom&lang=zh',
    );
    expect(docsUrl.href).toBe('https://yaozi.raricy.com/docs/?lang=zh');

    const backToPlayground = siteViewUrl(
      'https://yaozi.raricy.com/docs/?lang=en',
      'playground',
      'https://yaozi.raricy.com/playground/?example=classroom&view=streaming',
    );
    expect(backToPlayground.href).toBe('https://yaozi.raricy.com/playground/?example=classroom&lang=en');

    const streaming = siteViewUrl(
      'https://yaozi.raricy.com/playground/?example=classroom',
      'streaming',
      'https://yaozi.raricy.com/playground/?example=classroom',
    );
    expect(streaming.href).toBe('https://yaozi.raricy.com/playground/?example=classroom&view=streaming');
  });

  it('updates or clears ?example= in the Playground URL while preserving other query parameters', () => {
    expect(playgroundDocumentUrl(
      'https://yaozi.raricy.com/playground/?example=classroom&lang=zh#section-2',
      'data-analysis',
    ).href).toBe('https://yaozi.raricy.com/playground/?example=data-analysis&lang=zh');

    expect(playgroundDocumentUrl(
      'https://yaozi.raricy.com/playground/?compiler=v2',
      'controls-and-layout',
    ).href).toBe('https://yaozi.raricy.com/playground/?compiler=v2&example=controls-and-layout');

    expect(playgroundDocumentUrl(
      'https://yaozi.raricy.com/playground/?example=classroom&lang=en#top',
      null,
    ).href).toBe('https://yaozi.raricy.com/playground/?lang=en');
  });
});

describe('homepage and docs pre-paint bootstrap scripts', () => {
  it('redirects legacy root Playground and Docs query links to their new entries', () => {
    expect(runBootScript('index.html', { href: 'https://yaozi.raricy.com/?example=classroom#top' }).replaced)
      .toEqual(['./playground/?example=classroom#top']);
    expect(runBootScript('index.html', { href: 'https://yaozi.raricy.com/?compiler=v2' }).replaced)
      .toEqual(['./playground/?compiler=v2']);
    expect(runBootScript('index.html', { href: 'https://yaozi.raricy.com/?view=streaming' }).replaced)
      .toEqual(['./playground/?view=streaming']);
    expect(runBootScript('index.html', { href: 'https://yaozi.raricy.com/?view=guide&lang=zh#section-4' }).replaced)
      .toEqual(['./docs/?lang=zh#section-4']);
    expect(runBootScript('index.html', { href: 'https://yaozi.raricy.com/?view=guide#section-2' }).replaced)
      .toEqual(['./docs/#section-2']);
  });

  it('sets pre-paint language and theme (with legacy storage fallback) on homepage and docs', () => {
    const homeZh = runBootScript('index.html', {
      href: 'https://yaozi.raricy.com/',
      storage: { 'reactive-md:theme': 'dark' },
      languages: ['zh-HK'],
    });
    expect(homeZh.replaced).toEqual([]);
    expect(homeZh.lang).toBe('zh-CN');
    expect(homeZh.theme).toBe('dark');
    expect(homeZh.themeColor).toBe('#141517');

    const docsEn = runBootScript('docs/index.html', {
      href: 'https://yaozi.raricy.com/docs/?lang=en',
      storage: { 'rhemlet:language': 'zh', 'reactive-md:theme': 'dark' },
      languages: ['zh-CN'],
    });
    expect(docsEn.lang).toBe('en');
    expect(docsEn.theme).toBe('dark');
  });
});

describe('homepage WaveDemo snippet', () => {
  function decodeText(html: string): string {
    return html
      .replace(/<[^>]+>/g, '')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&amp;', '&');
  }

  it.each([false, true])('renders and displays valid strict Rhemlet source (zh=%s)', zh => {
    const markup = renderToStaticMarkup(<WaveDemo zh={zh} />);
    const codeMatch = markup.match(/<code>([\s\S]*?)<\/code>/);
    expect(codeMatch).toBeTruthy();
    const source = decodeText(codeMatch![1]);
    const result = compileLocal(source, { strict: true, markdownBreaks: true, htmlIslands: true });
    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(markup).toContain('2.5 Hz');
  });
});

describe('redesigned wave loading indicators', () => {
  it('renders feature and compact travelling sine-wave loaders with unique gradient IDs', () => {
    const html = renderToStaticMarkup(
      <LanguageProvider language="zh">
        <ViewLoading view="guide" />
        <ContentLoading />
        <LoadingWave size="compact" />
      </LanguageProvider>,
    );
    expect(html).toContain('view-loading');
    expect(html).toContain('正在加载使用指南…');
    expect(html).toContain('正在加载内容…');
    expect(html).toContain('rhm-wave-loader is-feature');
    expect(html).toContain('rhm-wave-loader is-compact');
    const gradientIds = [...html.matchAll(/<linearGradient id="([^"]+)"/g)].map(match => match[1]);
    expect(gradientIds).toHaveLength(3);
    expect(new Set(gradientIds).size).toBe(3);
  });
});
