import { lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { OutlineTree } from '../documents/document-outline';
import { flattenOutline, type OutlineHeading } from '../documents/document-outline-model';
import { useCopy, useLanguage, type Language } from '../ui/i18n';
import { GuideDocument, prepareGuide } from './guide-examples';
import { loadGuideSource } from './guide-sources';
import './guide-code.css';

const GUIDE_REPOSITORY = 'https://github.com/yao1145/ReactiveMD/blob/main';

const rewriteGuideLinks = (source: string) => source.replace(/\]\(([^\s)]+)\)/g, (match, target: string) =>
  /^[a-z][a-z\d+.-]*:/i.test(target) || target.startsWith('#')
    ? match
    : `](${new URL(target, `${GUIDE_REPOSITORY}/docs/guides/`).href})`);

const lazyGuide = (language: Language) => lazy(async () => {
  const source = rewriteGuideLinks((await loadGuideSource(language)).default);
  return { default: () => <GuideContent source={source} language={language} /> };
});

const guides = { en: lazyGuide('en'), zh: lazyGuide('zh') };

function guideHeadingElements(paper: HTMLElement): HTMLElement[] {
  const article = paper.querySelector<HTMLElement>(':scope > .local-document');
  return article
    ? Array.from(article.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')).filter(el => el.closest('.local-document') === article)
    : [];
}

function GuideContent({ source, language }: { source: string; language: Language }) {
  const { outline } = useCopy();
  const prepared = useMemo(() => prepareGuide(source), [source]);
  const { headings } = prepared;
  const flat = useMemo(() => flattenOutline(headings), [headings]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<string | null>(null);
  const paperRef = useRef<HTMLDivElement>(null);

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
    <nav className="guide-outline" aria-label={outline.heading}>
      <h3 className="guide-outline-title">{outline.heading}</h3>
      <div className="outline-scroll guide-outline-scroll">
        <OutlineTree items={headings} active={active} collapsed={collapsed} onToggle={toggle} onNavigate={navigate} />
      </div>
    </nav>
    <div className="guide-paper" ref={paperRef}>
      <GuideDocument source={source} language={language} prepared={prepared} />
    </div>
  </>;
}

export function GuideView({ onBack }: { onBack(): void }) {
  const language = useLanguage();
  const { guide } = useCopy();
  const Document = guides[language];
  const walkthrough = new URL(window.location.href);
  walkthrough.searchParams.set('intro', '1');
  const viewRef = useRef<HTMLElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const view = viewRef.current;
    const toolbar = toolbarRef.current;
    if (!view || !toolbar) return;
    const update = () => view.style.setProperty('--guide-sticky-offset', `${toolbar.offsetHeight + 12}px`);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, []);

  return (
    <main className="guide-view" ref={viewRef}>
      <div className="guide-toolbar" ref={toolbarRef}>
        <div><h2>{guide.title}</h2></div>
        <div className="guide-actions">
          <button type="button" className="button button-secondary" onClick={onBack}>{guide.back}</button>
          <a className="button" href={walkthrough.href}>{language === 'zh' ? '观看开场演示' : 'Watch the walkthrough'}</a>
        </div>
      </div>
      <div className="guide-layout"><Document /></div>
    </main>
  );
}
