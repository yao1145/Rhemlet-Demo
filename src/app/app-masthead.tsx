import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { Brand } from '../ui/Brand';
import { DownloadIcon, GitHubIcon, MenuIcon, MoonIcon, SunIcon, SystemIcon } from '../ui/icons';
import { localizedLink } from '../ui/language';
import { COPY, type Language } from '../ui/i18n';
import type { ThemeMode } from '../documents/workspace-storage';
import type { AppView } from './site-view';

const REPO_URL = 'https://github.com/yao1145/Rhemlet';

export interface AppMastheadProps {
  view: AppView;
  onViewChange(view: AppView): void;
  language: Language;
  onSwitchLanguage(): void;
  themeMode: ThemeMode;
  onSelectTheme(mode: ThemeMode): void;
  showCompactControls: boolean;
  sidebarToggle: ReactNode;
  exportButton: ReactNode;
  statusChip: ReactNode;
  sourceReady: boolean;
  onOpenExport(): void;
}

export const AppMasthead = memo(function AppMasthead({
  view, onViewChange, language, onSwitchLanguage, themeMode, onSelectTheme,
  showCompactControls, sidebarToggle, exportButton, statusChip, sourceReady, onOpenExport,
}: AppMastheadProps) {
  const copy = COPY[language];
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) setMobileMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileMenuOpen(false); };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileMenuOpen]);

  const views: readonly [AppView, string][] = [
    ['playground', copy.masthead.playground],
    ['streaming', copy.streaming.nav],
    ['guide', copy.masthead.guide],
  ];
  const themes = [
    ['system', copy.authorTools.systemTheme, <SystemIcon />],
    ['light', copy.authorTools.lightTheme, <SunIcon />],
    ['dark', copy.authorTools.darkTheme, <MoonIcon />],
  ] as const;

  const renderLanguageToggle = (testId?: string, closeMenu = false) => (
    <button type="button" className="language-toggle" data-testid={testId} data-language={language}
      aria-label={copy.languageToggle.ariaLabel} title={copy.languageToggle.ariaLabel} lang={copy.languageToggle.labelLang}
      onClick={() => { onSwitchLanguage(); if (closeMenu) setMobileMenuOpen(false); }}>
      <span className={language === 'zh' ? 'is-active' : ''} lang="zh-CN">中文</span>
      <span className={language === 'en' ? 'is-active' : ''} lang="en">EN</span>
    </button>
  );

  return (
    <header className="masthead">
      <div className="masthead-lead">
        <h1><Brand href={localizedLink('../', language)} /></h1>
        {showCompactControls && sidebarToggle}
        <nav className="view-switch" aria-label={copy.masthead.viewSwitcher}>
          {views.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={view === id} onClick={() => onViewChange(id)}>{label}</button>
          ))}
        </nav>
        <div className="masthead-actions">
          {renderLanguageToggle('language-toggle')}
          <div className="theme-toggle" role="group" data-theme-mode={themeMode} aria-label={copy.masthead.theme}>
            {themes.map(([mode, label, icon]) => (
              <button key={mode} type="button" aria-pressed={themeMode === mode}
                aria-label={label} title={label} onClick={() => onSelectTheme(mode)}>{icon}</button>
            ))}
          </div>
          <a className="github-link" href={REPO_URL} target="_blank" rel="noreferrer noopener"
            aria-label={copy.masthead.repository} title={copy.masthead.repository}><GitHubIcon /></a>
          {showCompactControls && exportButton}
          {showCompactControls && statusChip}
          <div className="mobile-menu" ref={mobileMenuRef}>
            <button type="button" className="icon-button mobile-menu-toggle"
              aria-expanded={mobileMenuOpen} aria-controls="mobile-menu-panel"
              aria-label={copy.masthead.menu} title={copy.masthead.menu}
              onClick={() => setMobileMenuOpen(open => !open)}><MenuIcon /></button>
            {mobileMenuOpen && (
              <div id="mobile-menu-panel" className="mobile-menu-panel" role="menu" aria-label={copy.masthead.menu}>
                <div className="mobile-menu-row">
                  <span className="mobile-menu-label">{copy.masthead.language}</span>
                  {renderLanguageToggle(undefined, true)}
                </div>
                <a className="mobile-menu-item" href={REPO_URL} target="_blank" rel="noreferrer noopener"
                  role="menuitem" onClick={() => setMobileMenuOpen(false)}>
                  <GitHubIcon /><span>{copy.masthead.repository}</span>
                </a>
                {view === 'playground' && <button type="button" role="menuitem" className="mobile-menu-item" disabled={!sourceReady}
                  onClick={() => { onOpenExport(); setMobileMenuOpen(false); }}>
                  <DownloadIcon /><span>{copy.authorTools.exportDocument}</span>
                </button>}
                {views.map(([id, label]) => (
                  <button key={id} type="button" role="menuitem" className="mobile-menu-item"
                    aria-pressed={view === id} onClick={() => { onViewChange(id); setMobileMenuOpen(false); }}>{label}</button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
});
