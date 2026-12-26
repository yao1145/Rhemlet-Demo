import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import * as engineApi from '@rhemlet/engine';
import * as reactApi from '@rhemlet/engine/react';
import * as editorApi from '@rhemlet/editor';
import * as authoringApi from '@rhemlet/engine/authoring';
import engineManifest from '@rhemlet/engine/package.json';
import editorManifest from '@rhemlet/editor/package.json';
import viteManifest from 'vite/package.json';
import { version as reactVersion } from 'react';
import type { EditorComponentMode, EditorViewMode } from '@rhemlet/editor';
import { isDefaultHtmlOptions, type DemoHtmlOptions } from '../settings/html-options';
import { localizeMessages, type Language, type Localized } from '../ui/i18n';
import { createDiagnosticReport, formatLocalDiagnostic, type Diagnostic } from '@rhemlet/engine/observability';
import {
  sameDiagnosticScope, scopeLabel, selectReportObservations,
  type DiagnosticJournal, type DiagnosticScope,
} from '../compilation/diagnostic-scope';
import { useScrollContainer } from '../ui/use-scroll-container';
import {
  CheckIcon, ChevronRightIcon, CodeIcon, CopyIcon, DownloadIcon, FileIcon,
  FilesIcon, InfoIcon, PlayIcon, PuzzleIcon, RestoreIcon, SlidersIcon, UploadIcon,
} from '../ui/icons';
import './developer-tools.css';

const MESSAGES = {
  heading: ['Developer tools', '开发者工具'],
  resetDefaults: ['Reset defaults', '恢复默认设置'],
  defaultBadge: ['Defaults', '默认'],
  modifiedBadge: ['Modified', '已修改'],
  copied: ['Copied', '已复制'],
  cards: {
    compiler: {
      title: ['Compiler', '编译器'],
      markdownBreaks: ['Markdown line breaks', 'Markdown 换行'],
      strict: ['Strict parsing', '严格解析'],
      backend: ['Compiler', '编译器'],
      wasm: ['Default: Wasm with JavaScript fallback', '默认优先使用 Wasm，受限时使用 JavaScript'],
      componentMode: ['Component mode', '组件模式'],
      modes: { default: ['Default', '默认'], minimal: ['Minimal', '精简'] },
    },
    html: { title: ['HTML', 'HTML'], css: ['CSS', 'CSS'], javascript: ['JavaScript', 'JavaScript'], extendedHtml: ['Extended HTML', '扩展 HTML'] },
    editor: {
      title: ['Editor', '编辑器'],
      viewMode: ['View', '视图'],
      views: { edit: ['Edit', '编辑'], split: ['Split', '分栏'], preview: ['Preview', '预览'] },
      toolbar: ['Formatting toolbar', '格式化工具栏'],
      authoring: ['Authoring panel', '创作面板'],
      trial: ['Keep trial state', '保留试算状态'],
    },
    export: { title: ['Export', '导出'], open: ['Open export dialog', '打开导出对话框'], markdown: ['Download Markdown source', '下载 Markdown 源码'] },
    document: {
      title: ['Document', '文档操作'],
      import: ['Import document, CSV or JSON', '导入文档、CSV 或 JSON'],
      saveCopy: ['Save example copy', '保存示例副本'],
      restoreExample: ['Restore example', '恢复示例'],
      runAgain: ['Run again', '重新运行'],
    },
    extensions: { title: ['Extensions', '扩展'], loaded: ['Loaded', '已加载'] },
    runtime: {
      title: ['Runtime', '运行信息'],
      engine: ['Engine', '引擎'],
      editor: ['Editor', '编辑器'],
      document: ['Active document', '当前文档'],
      mode: ['Compile mode', '编译模式'],
      duration: ['Last compile', '最近编译'],
      roundTrip: ['Last Worker round trip', '上次 Worker 往返'],
      preview: ['First preview commit', '预览首次提交'],
      cached: ['Cached', '已复用'],
      diagnostics: ['Diagnostics', '诊断'],
      documents: ['Documents', '文档'],
      folders: ['Folders', '文件夹'],
      trash: ['Trash', '回收站'],
    },
    trace: {
      title: ['Diagnostic events', '诊断事件'],
      empty: ['No events yet.', '暂无事件。'],
      copy: ['Copy diagnostic report', '复制诊断报告'],
      failure: ['Could not copy the report.', '无法复制报告。'],
      scope: ['Report scope', '报告范围'],
      scopeHint: ['Copied reports contain only this document and source.', '复制的报告仅包含当前文档和源码。'],
      history: ['Earlier document or source', '较早的文档或源码'],
    },
    api: {
      title: ['Interfaces', '接口'],
      copyImport: [
        (name: string, pkg: string) => `Copy import for ${name} from ${pkg}`,
        (name: string, pkg: string) => `复制 ${name}（来自 ${pkg}）的 import`,
      ],
      expandGroup: [(name: string) => `Expand ${name}`, (name: string) => `展开 ${name}`],
      collapseGroup: [(name: string) => `Collapse ${name}`, (name: string) => `收起 ${name}`],
    },
  },
} as const;

export type DeveloperToolsCopy = Localized<typeof MESSAGES>;
const COPY: Record<Language, DeveloperToolsCopy> = localizeMessages(MESSAGES);

export interface DeveloperToolsProps {
  language: Language;
  visible: boolean;
  markdownBreaks: boolean;
  onMarkdownBreaksChange(checked: boolean): void;
  strict: boolean;
  backend: 'v2' | 'v3';
  onBackendChange(backend: 'v2' | 'v3'): void;
  componentMode: EditorComponentMode;
  onComponentModeChange(mode: EditorComponentMode): void;
  onStrictChange(checked: boolean): void;
  htmlOptions: DemoHtmlOptions;
  onHtmlOptionsChange(next: DemoHtmlOptions): void;
  editorToolbar: boolean;
  onEditorToolbarChange(checked: boolean): void;
  editorAuthoring: boolean;
  onEditorAuthoringChange(checked: boolean): void;
  viewMode: EditorViewMode;
  onViewModeChange(mode: EditorViewMode): void;
  onResetDefaults(): void;
  retainPreviewState: boolean;
  onRetainPreviewStateChange(checked: boolean): void;
  onImport(source: string, editor: typeof editorApi.ReactiveMarkdownEditor): void;
  onExport(): void;
  onDownloadMarkdown(): void;
  onRunAgain(): void;
  onRestoreExample(): void;
  onSaveCopy(): void;
  sourceReady: boolean;
  activeKind: 'example' | 'documents';
  activeName: string;
  documentCount: number;
  folderCount: number;
  trashCount: number;
  diagnosticsCount: number;
  compileDuration: number;
  roundTripMs?: number;
  cached: boolean;
  previewDocument: engineApi.LocalDocument | null;
  compileMode: string;
  extensions: readonly { id: string; title: string }[];
  scope: DiagnosticScope;
  currentDiagnostics: readonly Diagnostic[];
  journal: DiagnosticJournal;
  source: string;
}

const subscribeWhileHidden = () => () => {};
const apiNames = (ns: Record<string, unknown>) =>
  Object.keys(ns).filter(name => name !== 'default' && !name.startsWith('__')).sort((a, b) => a.localeCompare(b));

const API_GROUPS = [
  { id: 'engine', label: '@rhemlet/engine', names: apiNames(engineApi as Record<string, unknown>) },
  { id: 'react', label: '@rhemlet/engine/react', names: apiNames(reactApi as Record<string, unknown>) },
  { id: 'editor', label: '@rhemlet/editor', names: apiNames(editorApi as Record<string, unknown>) },
  { id: 'authoring', label: '@rhemlet/engine/authoring', names: apiNames(authoringApi as Record<string, unknown>) },
];
const TOTAL_APIS = API_GROUPS.reduce((sum, group) => sum + group.names.length, 0);

type Tone = 'blue' | 'green' | 'orange' | 'purple' | 'cyan' | 'pink';

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    try {
      const area = Object.assign(document.createElement('textarea'), { value: text });
      Object.assign(area.style, { position: 'fixed', opacity: '0' });
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch { return false; }
  }
}

function DevCard({ title, icon, tone, badge, defaultOpen = false, children }: {
  title: string; icon: ReactNode; tone: Tone; badge?: string; defaultOpen?: boolean; children: ReactNode | (() => ReactNode);
}) {
  const [open, setOpen] = useState(defaultOpen);
  return <section className={`dev-card tone-${tone}${open ? ' is-open' : ''}`}>
    <button type="button" className="dev-card-head" aria-expanded={open} onClick={() => setOpen(v => !v)}>
      <span className="dev-card-icon" aria-hidden="true">{icon}</span>
      <span className="dev-card-titles"><strong>{title}</strong></span>
      {badge && <span className="dev-card-badge">{badge}</span>}
      <ChevronRightIcon className="dev-card-chevron" size={16} />
    </button>
    {open && <div className="dev-card-body">{typeof children === 'function' ? children() : children}</div>}
  </section>;
}

function DevToggle({ label, checked, onChange }: { label: string; checked: boolean; onChange(checked: boolean): void }) {
  return <button type="button" role="switch" aria-checked={checked} className="dev-option" onClick={() => onChange(!checked)}>
    <span className="dev-option-copy"><strong>{label}</strong></span>
    <span className={`dev-switch${checked ? ' is-on' : ''}`} aria-hidden="true"><span /></span>
  </button>;
}

function DevSegmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly { value: T; label: string; title?: string }[]; onChange(value: T): void;
}) {
  return <div className="dev-option dev-option-static">
    <span className="dev-option-copy"><strong>{label}</strong></span>
    <span className="dev-segment" role="group" aria-label={label}>
      {options.map(opt => (
        <button key={opt.value} type="button" aria-pressed={value === opt.value} title={opt.title} onClick={() => onChange(opt.value)}>
          {opt.label}
        </button>
      ))}
    </span>
  </div>;
}

function DevAction({ label, icon, onClick, disabled }: { label: string; icon: ReactNode; onClick(): void; disabled?: boolean }) {
  return <button type="button" className="dev-action" onClick={onClick} disabled={disabled}>
    <span className="dev-action-icon" aria-hidden="true">{icon}</span>
    <span>{label}</span>
    <ChevronRightIcon size={14} />
  </button>;
}

export function DeveloperTools(props: DeveloperToolsProps) {
  const copy = COPY[props.language];
  const { cards } = copy;
  const observations = useSyncExternalStore(
    props.visible ? props.journal.subscribe : subscribeWhileHidden,
    props.journal.getSnapshot,
  );
  const file = useRef<HTMLInputElement>(null);
  const scrollRef = useScrollContainer<HTMLDivElement>();
  const [importError, setImportError] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const [reportFeedback, setReportFeedback] = useState('');
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set(['engine']));

  const htmlDefault = isDefaultHtmlOptions(props.htmlOptions);
  const defaults = props.markdownBreaks && props.backend === 'v3' && props.componentMode === 'default'
    && props.strict && props.editorToolbar && props.editorAuthoring && props.retainPreviewState && htmlDefault;
  const badge = defaults ? copy.defaultBadge : copy.modifiedBadge;

  const panelDiagnostics = [...new Map([
    ...props.currentDiagnostics.map(diagnostic => ({ diagnostic, scope: props.scope })),
    ...observations.diagnostics.map(({ diagnostic, scope }) => ({ diagnostic, scope })),
  ].map(entry => [
    `${entry.scope.documentKey}|${entry.scope.sourceDigest}|${entry.scope.compileKey}|${entry.diagnostic.code}|${entry.diagnostic.range.start}|${entry.diagnostic.range.end}|${entry.diagnostic.message}`,
    entry,
  ])).values()];

  async function copyImport(packageName: string, name: string) {
    await copyText(`import { ${name} } from '${packageName}';`);
    const key = `${packageName}:${name}`;
    setCopied(key);
    window.setTimeout(() => setCopied(current => current === key ? null : current), 1400);
  }

  async function copyReport() {
    const selection = selectReportObservations({
      scope: props.scope, current: props.currentDiagnostics,
      diagnostics: observations.diagnostics, events: observations.events,
    });
    const report = createDiagnosticReport(props.source, {
      package: { editor: editorManifest.version, react: reactVersion, vite: viteManifest.version },
      diagnostics: selection.diagnostics, events: selection.events,
    });
    setReportFeedback(await copyText(JSON.stringify(report, null, 2)) ? copy.copied : cards.trace.failure);
  }

  const runtimeRows: [string, string | number][] = [
    [cards.runtime.engine, engineManifest.version],
    [cards.runtime.editor, editorManifest.version],
    [cards.runtime.document, props.activeName],
    [cards.runtime.mode, `${props.cached ? `${cards.runtime.cached} · ` : ''}${props.compileMode}`],
    [cards.runtime.duration, `${props.compileDuration} ms`],
    ...(props.roundTripMs !== undefined ? [[cards.runtime.roundTrip, `${props.roundTripMs} ms`] as [string, string]] : []),
    ...(observations.preview?.document === props.previewDocument
      ? [[cards.runtime.preview, `${observations.preview.duration} ms`] as [string, string]] : []),
    [cards.runtime.diagnostics, props.diagnosticsCount],
    [cards.runtime.documents, props.documentCount],
    [cards.runtime.folders, props.folderCount],
    [cards.runtime.trash, props.trashCount],
  ];

  const htmlToggles: [keyof DemoHtmlOptions, string][] = [
    ['enableCss', cards.html.css], ['enableJavaScript', cards.html.javascript], ['enableExtendedHtml', cards.html.extendedHtml],
  ];

  return <section className="developer-tools" aria-label={copy.heading}>
    <div className="devtools-head">
      <h2><SlidersIcon />{copy.heading}</h2>
      <button type="button" className="icon-button" title={copy.resetDefaults} aria-label={copy.resetDefaults}
        onClick={props.onResetDefaults}><RestoreIcon /></button>
    </div>

    <div className="devtools-scroll" ref={scrollRef}>
      <div className="devtools-cards">
        <DevCard title={cards.compiler.title} icon={<CodeIcon />} tone="green" badge={badge}>
          <DevSegmented label={cards.compiler.backend} value={props.backend} onChange={props.onBackendChange}
            options={[{ value: 'v2', label: 'V2' }, { value: 'v3', label: 'V3', title: cards.compiler.wasm }]} />
          <DevSegmented label={cards.compiler.componentMode} value={props.componentMode} onChange={props.onComponentModeChange}
            options={(['default', 'minimal'] as const).map(value => ({ value, label: cards.compiler.modes[value] }))} />
          <DevToggle label={cards.compiler.markdownBreaks} checked={props.markdownBreaks} onChange={props.onMarkdownBreaksChange} />
          <DevToggle label={cards.compiler.strict} checked={props.strict} onChange={props.onStrictChange} />
        </DevCard>

        <DevCard title={cards.html.title} icon={<FilesIcon />} tone="blue" badge={htmlDefault ? copy.defaultBadge : copy.modifiedBadge}>
          {htmlToggles.map(([key, label]) => (
            <DevToggle key={key} label={label} checked={props.htmlOptions[key]}
              onChange={checked => props.onHtmlOptionsChange({ ...props.htmlOptions, [key]: checked })} />
          ))}
        </DevCard>

        <DevCard title={cards.editor.title} icon={<SlidersIcon />} tone="orange">
          <DevSegmented label={cards.editor.viewMode} value={props.viewMode} onChange={props.onViewModeChange}
            options={(['edit', 'split', 'preview'] as const).map(value => ({ value, label: cards.editor.views[value] }))} />
          <DevToggle label={cards.editor.toolbar} checked={props.editorToolbar} onChange={props.onEditorToolbarChange} />
          <DevToggle label={cards.editor.authoring} checked={props.editorAuthoring} onChange={props.onEditorAuthoringChange} />
          <DevToggle label={cards.editor.trial} checked={props.retainPreviewState} onChange={props.onRetainPreviewStateChange} />
        </DevCard>

        <DevCard title={cards.export.title} icon={<DownloadIcon />} tone="cyan">
          <DevAction label={cards.export.open} icon={<DownloadIcon />} onClick={props.onExport} disabled={!props.sourceReady} />
          <DevAction label={cards.export.markdown} icon={<FileIcon />} onClick={props.onDownloadMarkdown} disabled={!props.sourceReady} />
        </DevCard>

        <DevCard title={cards.document.title} icon={<FileIcon />} tone="purple">
          <DevAction label={cards.document.import} icon={<UploadIcon />} onClick={() => file.current?.click()} />
          {importError && <p className="dev-empty" role="alert">{importError}</p>}
          {props.activeKind === 'example' && <>
            <DevAction label={cards.document.saveCopy} icon={<CopyIcon />} onClick={props.onSaveCopy} disabled={!props.sourceReady} />
            <DevAction label={cards.document.restoreExample} icon={<RestoreIcon />} onClick={props.onRestoreExample} />
          </>}
          <DevAction label={cards.document.runAgain} icon={<PlayIcon />} onClick={props.onRunAgain} />
        </DevCard>

        <DevCard title={cards.extensions.title} icon={<PuzzleIcon />} tone="pink" badge={String(props.extensions.length)}>
          {props.extensions.length ? <ul className="dev-extension-list">
            {props.extensions.map(ext => <li key={ext.id}>
              <span><code>{ext.id}</code><small>{ext.title}</small></span>
              <span className="dev-loaded">{cards.extensions.loaded}</span>
            </li>)}
          </ul> : <p className="dev-empty">{copy.defaultBadge}</p>}
        </DevCard>

        <DevCard title={cards.runtime.title} icon={<InfoIcon />} tone="blue" badge={engineManifest.version.split('-')[0]}>
          <div className="dev-info-list">
            {runtimeRows.map(([label, value]) => <div key={label}><span>{label}</span><code>{value}</code></div>)}
          </div>
        </DevCard>

        <DevCard title={cards.trace.title} icon={<InfoIcon />} tone="cyan" badge={String(observations.events.length)}>
          {() => <>
            <DevAction label={cards.trace.copy} icon={<CopyIcon />} onClick={() => { void copyReport(); }} />
            <p className="dev-empty" role="status">{reportFeedback}</p>
            <p className="dev-scope-line" data-testid="report-scope" title={cards.trace.scopeHint}>
              <span>{cards.trace.scope}</span><code>{scopeLabel(props.scope)}</code>
            </p>
            {observations.events.length ? <ol className="dev-trace-events" aria-label={cards.trace.title}>
              {observations.events.slice().reverse().map((entry, index) => {
                const { event } = entry;
                const current = sameDiagnosticScope(entry.scope, props.scope);
                const meta = [
                  event.status, event.stage,
                  event.requestId !== undefined ? `#${event.requestId}` : undefined,
                  event.sourceRevision !== undefined ? `rev ${event.sourceRevision}` : undefined,
                  event.durationMs !== undefined ? `${event.durationMs} ms` : undefined,
                ].filter(item => item !== undefined);
                return <li key={`${event.traceId}-${event.type}-${index}`} data-scope={current ? 'current' : 'history'}>
                  {!current && <span className="dev-scope-tag" title={cards.trace.history}>{scopeLabel(entry.scope)}</span>}
                  <time>{new Date(event.timestamp).toLocaleTimeString()}</time>
                  <code>{event.type}</code>
                  {meta.map((item, i) => <span key={i}>{item}</span>)}
                </li>;
              })}
            </ol> : <p className="dev-empty">{cards.trace.empty}</p>}
            {panelDiagnostics.length > 0 && <ul className="dev-trace-events" aria-label={cards.runtime.diagnostics}>
              {panelDiagnostics.map((entry, index) => {
                const current = sameDiagnosticScope(entry.scope, props.scope);
                return <li key={`${entry.diagnostic.code}-${index}`} data-scope={current ? 'current' : 'history'}>
                  {!current && <span className="dev-scope-tag" title={cards.trace.history}>{scopeLabel(entry.scope)}</span>}
                  <code>{entry.diagnostic.code}</code>
                  <span>{formatLocalDiagnostic(entry.diagnostic, props.language)}</span>
                </li>;
              })}
            </ul>}
          </>}
        </DevCard>

        <DevCard title={cards.api.title} icon={<CodeIcon />} tone="green" badge={String(TOTAL_APIS)}>
          {() => API_GROUPS.map(group => {
            const open = openGroups.has(group.id);
            const label = open ? cards.api.collapseGroup(group.label) : cards.api.expandGroup(group.label);
            return <div className="dev-api-group" key={group.id}>
              <button type="button" className="dev-api-group-head" aria-expanded={open} title={label} aria-label={label}
                onClick={() => setOpenGroups(prev => { const next = new Set(prev); if (!next.delete(group.id)) next.add(group.id); return next; })}>
                <ChevronRightIcon size={14} className={open ? 'is-open' : undefined} />
                <code>{group.label}</code>
                <span>{group.names.length}</span>
              </button>
              {open && <div className="dev-api-grid">
                {group.names.map(name => {
                  const key = `${group.label}:${name}`;
                  const chipLabel = cards.api.copyImport(name, group.label);
                  return <button key={name} type="button" className={`dev-api-chip${copied === key ? ' is-copied' : ''}`}
                    title={chipLabel} aria-label={chipLabel} onClick={() => { void copyImport(group.label, name); }}>
                    <code>{name}</code>
                    {copied === key ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                  </button>;
                })}
              </div>}
            </div>;
          })}
        </DevCard>
      </div>

      <input ref={file} type="file" hidden
        accept=".md,.markdown,.rmd,.html,.htm,.csv,.json,text/markdown,text/plain,text/html,text/csv,application/json"
        onChange={async event => {
          const control = event.currentTarget;
          const selected = control.files?.[0];
          control.value = '';
          if (!selected) return;
          setImportError('');
          try {
            const suffix = selected.name.toLowerCase().split('.').pop();
            let source: string;
            if (suffix === 'csv' || suffix === 'json') {
              if (selected.size > 4_000_000) throw new Error(props.language === 'zh' ? '文件超过 4 MB。' : 'File exceeds 4 MB.');
              source = authoringApi.importLocalDataset(new Uint8Array(await selected.arrayBuffer()), { format: suffix });
              const result = engineApi.compileLocal(source);
              if (!result.ok) throw new Error(formatLocalDiagnostic(result.diagnostics[0], props.language));
            } else {
              source = await selected.text();
            }
            props.onImport(source, editorApi.ReactiveMarkdownEditor);
          } catch (error) {
            setImportError((props.language === 'zh' ? '导入失败：' : 'Import failed. ') + (error instanceof Error ? error.message : String(error)));
          }
        }} />
    </div>
  </section>;
}
