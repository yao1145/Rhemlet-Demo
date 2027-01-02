import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { LocalDocument, SourceRange } from '@rhemlet/engine';
import type { EditorViewMode, ReactiveMarkdownEditorHandle } from '@rhemlet/editor';
import { useSelectionOffset, type SelectionStore } from '../app/selection-store';
import { documentOutline, flattenOutline, outlineHeadingAt, type OutlineHeading } from './document-outline-model';
import { useCopy } from '../ui/i18n';
import { CloseIcon, FilesIcon, OutlineIcon, SlidersIcon } from '../ui/icons';
import { useScrollContainer } from '../ui/use-scroll-container';
import './document-outline.css';

export type SidebarTab = 'documents' | 'outline' | 'devtools';

/** Matches --motion-base, the length of the drawer's closing animation. */
const DRAWER_LEAVE_MS = 220;

export function OutlineTree({ items, active, collapsed, disabled, onToggle, onNavigate }: {
  items: readonly OutlineHeading[];
  active: string | null;
  collapsed: ReadonlySet<string>;
  disabled?: boolean;
  onToggle(key: string): void;
  onNavigate(heading: OutlineHeading): void;
}) {
  const { outline } = useCopy();
  const branch = (nodes: readonly OutlineHeading[]): ReactNode => (
    <ul className="outline-list">{nodes.map(heading => {
      const expanded = !collapsed.has(heading.key);
      const title = heading.title || outline.untitled;
      const hasChildren = heading.children.length > 0;
      const hasActiveChild = flattenOutline(heading.children).some(item => item.key === active);
      return <li key={heading.key}>
        <div className={`outline-row${active === heading.key ? ' is-active' : ''}${hasActiveChild ? ' has-active-child' : ''}`}>
          {hasChildren ? <button type="button" className="outline-disclosure" aria-expanded={expanded}
            aria-label={expanded ? outline.collapse(title) : outline.expand(title)}
            onClick={() => onToggle(heading.key)}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d={expanded ? 'm3 6 5 5 5-5' : 'm6 3 5 5-5 5'} />
            </svg>
          </button> : <span className="outline-leaf" aria-hidden="true" />}
          <button type="button" className="outline-link" title={title} disabled={disabled}
            aria-current={active === heading.key ? 'location' : undefined}
            onClick={() => onNavigate(heading)}>{title}</button>
        </div>
        {hasChildren && <div hidden={!expanded}>{branch(heading.children)}</div>}
      </li>;
    })}</ul>
  );
  return items.length ? branch(items) : <p className="outline-empty">{outline.empty}</p>;
}

export interface OutlineWorkspaceProps {
  document: LocalDocument | null;
  source: string;
  documentKey: string;
  mode: EditorViewMode;
  selectionStart?: number;
  selectionStore?: SelectionStore;
  onRevealSource(range: SourceRange, mode?: 'edit'): void;
  editor: RefObject<ReactiveMarkdownEditorHandle | null>;
  editorMounted: boolean;
  sidebarOpen: boolean;
  onSidebarOpenChange(open: boolean): void;
  mobileBar: ReactNode;
  sidebarHeader?: ReactNode;
  sidebarTab: SidebarTab;
  onSidebarTabChange(tab: SidebarTab): void;
  documentsPanel: ReactNode;
  devtoolsPanel: ReactNode;
  children: ReactNode;
}

function OutlinePanel({
  document, source, documentKey, mode, selectionStart, selectionStore,
  outlineVisible, outlineActive, onRevealSource, editor, editorMounted, root, onCloseOnMobile,
}: {
  document: LocalDocument | null;
  source: string;
  documentKey: string;
  mode: EditorViewMode;
  selectionStart?: number;
  selectionStore?: SelectionStore;
  outlineVisible: boolean;
  outlineActive: boolean;
  onRevealSource(range: SourceRange, mode?: 'edit'): void;
  editor: RefObject<ReactiveMarkdownEditorHandle | null>;
  editorMounted: boolean;
  root: RefObject<HTMLElement | null>;
  onCloseOnMobile(): void;
}) {
  const { outline: outlineCopy } = useCopy();
  const outlineScroll = useScrollContainer<HTMLElement>();
  const outlineDocument = outlineActive ? document : null;
  const headings = useMemo(() => documentOutline(outlineDocument), [outlineDocument]);
  const flat = useMemo(() => flattenOutline(headings), [headings]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<string | null>(null);
  const current = document?.source === source;
  const storeSelectionStart = useSelectionOffset(selectionStore, outlineVisible);
  const effectiveSelectionStart = selectionStore ? storeSelectionStart : selectionStart;

  useEffect(() => { setCollapsed(new Set()); setActive(null); }, [documentKey]);

  const editorHasFocus = () => Boolean(editor.current?.getEditorElement()?.contains(window.document.activeElement));

  const previewHeadings = () => {
    const article = root.current?.querySelector('.preview-stage > .local-document');
    return new Map(
      Array.from(article?.querySelectorAll<HTMLElement>('[data-rhm-source-type="heading"][data-rhm-source-node]') ?? [])
        .filter(el => el.closest('.local-document') === article)
        .map(el => [el.dataset.rhmSourceNode!, el]),
    );
  };

  useEffect(() => {
    if (!outlineVisible || !current || mode === 'preview' || (mode === 'split' && !editorHasFocus())) return;
    setActive(outlineHeadingAt(flat, effectiveSelectionStart ?? editor.current?.getSelection().start ?? 0)?.key ?? null);
  }, [effectiveSelectionStart, outlineVisible, current, mode, flat, editor]);

  useEffect(() => {
    if (!outlineVisible || !current || mode === 'edit') return;
    const preview = root.current?.querySelector('.editor-preview');
    if (!preview) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (mode === 'split' && editorHasFocus()) return;
      const top = Math.max(0, preview.getBoundingClientRect().top) + 32;
      let next: string | null = flat[0]?.key ?? null;
      const elements = previewHeadings();
      for (const heading of flat) {
        const el = elements.get(heading.nodeId);
        if (!el?.getClientRects().length) continue;
        if (el.getBoundingClientRect().top > top) break;
        next = heading.key;
      }
      setActive(next);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    preview.addEventListener('scroll', schedule, true);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    const observer = new MutationObserver(schedule);
    observer.observe(preview, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'open'] });
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      preview.removeEventListener('scroll', schedule, true);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [flat, mode, current, editor, editorMounted, outlineVisible, root]);

  function navigate(heading: OutlineHeading) {
    if (!current) return;
    setActive(heading.key);
    if (mode === 'edit') {
      onRevealSource(heading.range);
    } else {
      root.current?.querySelector('.preview-stage > [data-rhm-progressive]')?.dispatchEvent(new Event('rmd:reveal'));
      const el = previewHeadings().get(heading.nodeId);
      if (el && !el.closest('[hidden]')) {
        if (mode === 'split') onRevealSource(heading.range);
        for (let p = el.parentElement; p && p !== root.current; p = p.parentElement) {
          if (p instanceof HTMLDetailsElement) p.open = true;
        }
        if (mode === 'preview') { el.tabIndex = -1; el.focus({ preventScroll: true }); }
        const preview = el.closest<HTMLElement>('.editor-preview');
        if (preview) {
          const margin = Number.parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
          preview.scrollTop += el.getBoundingClientRect().top - preview.getBoundingClientRect().top - preview.clientTop - margin;
        }
      } else {
        onRevealSource(heading.range, 'edit');
      }
    }
    if (window.matchMedia('(max-width: 1099px)').matches) onCloseOnMobile();
  }

  const toggleCollapsed = (key: string) => setCollapsed(prev => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  return (
    <nav id="document-outline" aria-label={outlineCopy.heading} className="outline-scroll" ref={outlineScroll}>
      <OutlineTree items={headings} active={active} collapsed={collapsed} disabled={!current} onToggle={toggleCollapsed} onNavigate={navigate} />
    </nav>
  );
}

export function OutlineWorkspace({
  document, source, documentKey, mode, selectionStart, selectionStore, onRevealSource, editor, editorMounted,
  sidebarOpen, onSidebarOpenChange, mobileBar, sidebarHeader, sidebarTab, onSidebarTabChange,
  documentsPanel, devtoolsPanel, children,
}: OutlineWorkspaceProps) {
  const { sidebar: sidebarCopy } = useCopy();
  const root = useRef<HTMLElement>(null);
  const outlineVisible = sidebarOpen && sidebarTab === 'outline';

  const [leaving, setLeaving] = useState(false);
  const [wasOpen, setWasOpen] = useState(sidebarOpen);
  if (wasOpen !== sidebarOpen) {
    setWasOpen(sidebarOpen);
    setLeaving(!sidebarOpen && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  const open = sidebarOpen || leaving;

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(false), DRAWER_LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const close = () => { onSidebarOpenChange(false); window.document.getElementById('sidebar-toggle')?.focus(); };
  const closeOnMobile = () => onSidebarOpenChange(false);

  const tabs: { id: SidebarTab; title: string; label: string; icon: ReactNode; domId?: string }[] = [
    { id: 'documents', title: sidebarCopy.documents, label: sidebarCopy.documents, icon: <FilesIcon /> },
    { id: 'outline', title: sidebarCopy.outline, label: sidebarCopy.outline, icon: <OutlineIcon />, domId: 'outline-toggle' },
    { id: 'devtools', title: sidebarCopy.developerTools, label: sidebarCopy.developerToolsShort, icon: <SlidersIcon /> },
  ];

  return <main ref={root} className={`workbench workspace has-editor${open ? ' has-sidebar' : ''}${leaving ? ' is-sidebar-leaving' : ''}`}>
    {mobileBar}
    {open && <button type="button" className={`sidebar-backdrop${leaving ? ' is-leaving' : ''}`} aria-label={sidebarCopy.close} onClick={close} />}
    <aside id="document-sidebar" className={`workspace-sidebar${leaving ? ' is-leaving' : ''}`} hidden={!open} aria-label={sidebarCopy.region}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close(); } }}>
      {open ? sidebarHeader : null}
      <div className="sidebar-tabs-bar">
        <div className="sidebar-tabs" role="tablist" aria-label={sidebarCopy.region}>
          {tabs.map(tab => (
            <button key={tab.id} id={tab.domId} type="button" role="tab" aria-selected={sidebarTab === tab.id}
              title={tab.title} aria-label={tab.title} className="sidebar-tab" onClick={() => onSidebarTabChange(tab.id)}>
              {tab.icon}
              <span className="sidebar-tab-label">{tab.label}</span>
            </button>
          ))}
        </div>
        <button type="button" className="icon-button sidebar-close" title={sidebarCopy.close} aria-label={sidebarCopy.close} onClick={close}>
          <CloseIcon />
        </button>
      </div>
      <div className="sidebar-body" role="tabpanel" hidden={sidebarTab !== 'documents'}>{documentsPanel}</div>
      <div className="sidebar-body" role="tabpanel" hidden={sidebarTab !== 'outline'}>
        <OutlinePanel document={document} source={source} documentKey={documentKey} mode={mode}
          selectionStart={selectionStart} selectionStore={selectionStore}
          outlineVisible={outlineVisible} outlineActive={sidebarTab === 'outline'}
          onRevealSource={onRevealSource} editor={editor} editorMounted={editorMounted}
          root={root} onCloseOnMobile={closeOnMobile} />
      </div>
      <div className="sidebar-body" role="tabpanel" hidden={sidebarTab !== 'devtools'}>{devtoolsPanel}</div>
    </aside>
    {children}
  </main>;
}
