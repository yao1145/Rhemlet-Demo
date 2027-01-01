import { lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { OutlineTree } from '../documents/document-outline';
import { flattenOutline, type OutlineHeading } from '../documents/document-outline-model';
import { useCopy, useLanguage, type Language } from '../ui/i18n';
import { GuideDocument, prepareGuide } from './guide-examples';
import { localizedLink } from '../ui/language';
import { loadGuideSource } from './guide-sources';
import './guide-code.css';

const GUIDE_REPOSITORY = 'https://github.com/yao1145/Rhemlet/blob/main';

const rewriteGuideLinks = (source: string) => source.replace(/\]\(([^\s)]+)\)/g, (match, target: string) =>
  /^[a-z][a-z\d+.-]*:/i.test(target) || target.startsWith('#')
    ? match
    : `](${new URL(target, `${GUIDE_REPOSITORY}/docs/guides/`).href})`);

const lazyGuide = (language: Language) => lazy(async () => {
  const source = rewriteGuideLinks((await loadGuideSource(language)).default);
  return { default: ({ dark }: { dark: boolean }) =>
    <GuideContent source={source} language={language} dark={dark} /> };
});

const guides = { en: lazyGuide('en'), zh: lazyGuide('zh') };

function guideHeadingElements(paper: HTMLElement): HTMLElement[] {
  const article = paper.querySelector<HTMLElement>(':scope > .local-document');
  return article
    ? Array.from(article.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')).filter(el => el.closest('.local-document') === article)
    : [];
}

function GuideContent({ source: raw, language, dark }: { source: string; language: Language; dark: boolean }) {
  const zh = language === 'zh';
  const source = raw.replace(/^# Rhemlet /, '# *Rhemlet* ')
    .replace('](https://yaozi.raricy.com/playground/)', '](' + localizedLink('../playground/', language) + ')');
  const { outline } = useCopy();
  const prepared = useMemo(() => prepareGuide(source), [source]);
  const { headings } = prepared;
  const flat = useMemo(() => flattenOutline(headings), [headings]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<string | null>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const chapters = headings[0]?.children ?? [];
  const matches = query ? flat.filter(item => item.title.toLowerCase().includes(query))
    .map(item => ({ ...item, children: [] })) : chapters;

  // Section numbers keep links usable across languages and renderer-generated IDs.
  useLayoutEffect(() => {
    const paper = paperRef.current;
    if (!paper) return;
    const elements = guideHeadingElements(paper);
    elements.forEach((element, i) => { element.id = 'section-' + i; });
    const target = elements.find(element => '#' + element.id === location.hash);
    if (target) target.scrollIntoView({ block: 'start' });
  }, [flat]);

  useEffect(() => { setCollapsed(new Set()); setActive(null); }, [headings]);

  useEffect(() => {
    const paper = paperRef.current;
    if (!paper) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (!flat.length) { setActive(null); return; }
      const elements = guideHeadingElements(paper);
      if (!elements.length) return;
      const offset = Number.parseFloat(getComputedStyle(paper).getPropertyValue('--guide-sticky-offset')) || 0;
      let next = flat[0]?.key ?? null;
      for (let i = 0; i < flat.length; i++) {
        const el = elements[i];
        if (!el?.getClientRects().length) continue;
        if (el.getBoundingClientRect().top > offset + 32) break;
        next = flat[i].key;
      }
      setActive(next);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const observer = new MutationObserver(schedule);
    observer.observe(paper, { subtree: true, childList: true, characterData: true });
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [flat]);

  const navigate = (heading: OutlineHeading) => {
    const paper = paperRef.current;
    const el = paper && guideHeadingElements(paper)[flat.findIndex(item => item.key === heading.key)];
    if (!el) return;
    setActive(heading.key);
    setOpen(false);
    history.replaceState(history.state, '', '#' + el.id);
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };

  const toggle = (key: string) => setCollapsed(prev => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  return <>
    <nav className="guide-outline" aria-label={outline.heading} onKeyDown={event => {
      if (event.key === 'Escape') setOpen(false);
    }}>
      <button type="button" className="contents-toggle" aria-expanded={open}
        aria-controls="guide-contents" onClick={() => setOpen(!open)}>
        {zh ? '目录' : 'Contents'}<span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      <div className="guide-contents" id="guide-contents" data-open={open}>
        <label className="guide-search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
          </svg>
          <input type="search" value={search} onChange={event => setSearch(event.target.value)}
            placeholder={zh ? '搜索章节' : 'Find a section'} aria-label={zh ? '搜索章节' : 'Find a section'} />
        </label>
        <div className="outline-scroll guide-outline-scroll">
          {!query && headings[0] && <button type="button" className="guide-overview" onClick={() => navigate(headings[0])}
            aria-current={active === headings[0].key ? 'location' : undefined}>{zh ? '概览' : 'Overview'}</button>}
          {matches.length ? <OutlineTree items={matches} active={active} collapsed={collapsed} onToggle={toggle} onNavigate={navigate} />
            : <p className="outline-empty">{zh ? '没有匹配的章节' : 'No matching sections'}</p>}
        </div>
      </div>
    </nav>
    <div className="guide-paper" ref={paperRef}>
      <GuideDocument source={source} language={language} prepared={prepared} colorScheme={dark ? 'dark' : 'light'} />
    </div>
  </>;
}

export function GuideView({ dark }: { dark: boolean }) {
  const language = useLanguage();
  const Document = guides[language];
  return (
    <main className="guide-view">
      <div className="guide-layout"><Document dark={dark} /></div>
    </main>
  );
}
