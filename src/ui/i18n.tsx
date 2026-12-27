import { createContext, useContext, type ReactNode } from 'react';

export type Language = 'en' | 'zh';

/** The demo opens in English unless the visitor has chosen Chinese before. */
export const DEFAULT_LANGUAGE: Language = 'en';

/** Persisted choice shared by the Playground and the embed page. */
export const LANGUAGE_STORAGE_KEY = 'rhemlet:language';

const compiledStatus = (zh: boolean) => (diagnostics: number, duration: number | null, fallback: boolean) => {
  const status = zh ? (duration === null ? '已复用' : '已编译') : (duration === null ? 'Cached' : 'Compiled');
  const base = diagnostics
    ? `${status} · ${diagnostics} ${zh ? '条诊断' : `diagnostic${diagnostics === 1 ? '' : 's'}`}`
    : duration === null ? status : `${status} · ${duration} ms`;
  return fallback ? `${base} · ${zh ? '主线程' : 'main thread'}` : base;
};

/**
 * Single bilingual source of truth for demo chrome. Each leaf is `[en, zh]`,
 * keeping both translations aligned and guaranteeing identical recursive shape.
 */
const MESSAGES = {
  htmlLang: ['en', 'zh-CN'],
  documentTitle: ['Rhemlet · Interactive Document Lab', 'Rhemlet · 交互文档实验室'],
  languageToggle: {
    label: ['中', 'EN'],
    labelLang: ['zh-CN', 'en'],
    ariaLabel: ['Switch to Chinese', '切换到英文'],
  },
  masthead: {
    eyebrow: ['Local interactive document lab', '本地交互文档实验室'],
    viewSwitcher: ['View switcher', '页面切换'],
    playground: ['Playground', 'Playground'],
    guide: ['User Guide', '使用指南'],
    theme: ['Theme', '主题'],
    repository: ['GitHub repository', 'GitHub 仓库'],
    menu: ['Menu', '菜单'],
    language: ['Language', '语言'],
  },
  guide: {
    title: ['User Guide', '使用指南'],
    back: ['Back to Playground', '返回 Playground'],
  },
  content: {
    loading: ['Loading content…', '正在加载内容…'],
    failed: ['Could not load this content.', '内容加载失败。'],
    reload: ['Reload page', '重新加载页面'],
  },
  viewLoading: {
    streaming: ['Loading the streaming sample…', '正在加载流式示例…'],
    guide: ['Loading the user guide…', '正在加载使用指南…'],
  },
  authorTools: {
    ariaLabel: ['Document tools', '文档工具'],
    lightTheme: ['Light theme', '浅色主题'],
    darkTheme: ['Dark theme', '深色主题'],
    systemTheme: ['System theme', '跟随系统主题'],
    showSource: ['Show source', '显示源码'],
    simpleView: ['Presentation mode', '演示模式'],
    importDocument: ['Import', '导入'],
    exportDocument: ['Export', '导出'],
  },
  exportDialog: {
    title: ['Export document', '导出文档'],
    close: ['Close export dialog', '关闭导出对话框'],
    formatLegend: ['Output format', '输出格式'],
    interactive: ['Interactive HTML', '交互式 HTML'],
    static: ['Static HTML', '静态 HTML'],
    pdf: ['PDF', 'PDF'],
    resourcesLegend: ['HTML resources', 'HTML 资源'],
    profileFull: ['Full · offline', '完整版 · 离线'],
    fullHint: ['Embed the resources this document needs to work offline.', '将文档所需资源嵌入 HTML，断网也能打开。'],
    profileSimplify: ['Simplify · allow CDN', '简化版 · 允许联网'],
    simplifyHint: [
      'Pre-render fixed formulas and let readers load styles and fonts from a CDN as needed. Custom components that need the full runtime stay embedded.',
      '固定公式在导出时排版。读者打开文件时按需从 CDN 加载样式和字体；需要完整运行时的组件仍会内嵌。',
    ],
    profileUnavailable: ['The installed engine supports Full only.', '当前安装的引擎仅支持完整版。'],
    exportedFallback: ['Downloaded the full, offline HTML to preserve this document’s features.', '已下载可离线使用的完整版 HTML，以保留文档功能。'],
    fallbackDetails: ['Why Full was used', '查看引擎的判定原因'],
    resourceDetails: ['Resource details', '查看资源说明'],
    exportedCdn: ['Downloaded Simplify HTML. Readers need a connection to load its linked styles or fonts.', '已下载简化版 HTML。读者需要联网加载其中引用的样式或字体。'],
    exportedInline: ['Downloaded Simplify HTML. This document needs no external resources.', '已下载简化版 HTML。这份文档无需外部资源。'],
    stateLegend: ['Starting values', '起始值'],
    authorInitial: ['Author initial values', '作者初值'],
    currentPreview: ['Current preview state', '当前预览状态'],
    currentUnavailable: [
      'The current preview state is unavailable because no matching document is running.',
      '当前没有正在运行且匹配的文档，无法使用预览状态。',
    ],
    staticMacroState: [
      'Static HTML uses the author initial values for private macro controls. Public parameters keep their preview values.',
      '静态 HTML 中，宏内私有控件使用作者初值，公开参数保留当前预览值。',
    ],
    staticMacroRangeRecovery: [
      'Choose Author initial values for Static HTML or Interactive HTML to keep the current preview state.',
      '请选择“作者初值”导出静态 HTML，或选择“交互 HTML”保留当前预览状态。',
    ],
    summaryLegend: ['Export summary', '导出摘要'],
    summaryParameters: ['Parameters', '参数'],
    summaryImages: ['Images', '图片'],
    changed: [
      (changed: number, total: number) =>
        `${changed} of ${total} public parameter${total === 1 ? '' : 's'} differ from the author initial values.`,
      (changed: number, total: number) => `${total} 个公开参数中有 ${changed} 个与作者初值不同。`,
    ],
    unchanged: [
      (total: number) => `All ${total} public parameter${total === 1 ? '' : 's'} match the author initial values.`,
      (total: number) => `全部 ${total} 个公开参数都与作者初值相同。`,
    ],
    noParameters: ['This document has no public parameters.', '这份文档没有公开参数。'],
    noCurrent: ['The current preview state cannot be compared or exported right now.', '当前预览状态暂时无法比较或导出。'],
    imageNone: ['No images to embed.', '没有需要内嵌的图片。'],
    compilePending: ['Waiting for the current source to finish compiling…', '正在等待当前源码编译完成…'],
    compileFailed: [
      (message: string) => `Resolve compilation errors before exporting. ${message}`,
      (message: string) => `请修复编译错误后再导出。${message}`,
    ],
    compileUnavailable: ['Export is available after the current source compiles.', '源码编译完成后即可导出。'],
    assetsLoading: ['Checking the generated export assets…', '正在检查生成的导出资源…'],
    assetsFailed: [
      (message: string) =>
        `The generated export assets are missing or unreadable: ${message}. Run npm run build before exporting.`,
      (message: string) =>
        `生成的导出资源缺失或无法读取：${message}。请先运行 npm run build 再导出。`,
    ],
    buildFailed: [
      (message: string) => `Export failed. ${message}`,
      (message: string) => `导出失败。${message}`,
    ],
    exportHtml: ['Export HTML', '导出 HTML'],
    exportPdf: ['Download PDF', '下载 PDF'],
    printPdf: ['Print or save PDF', '打印或保存 PDF'],
    pdfDownloadHint: [
      'The local dev server renders the PDF and downloads the file directly.',
      '本地开发服务器渲染 PDF 并直接下载文件。',
    ],
    pdfPrintHint: [
      'The browser print dialog opens for saving. The export trace records the print interaction as printed.',
      '浏览器打印窗口负责保存。导出追踪把打印交互记为 printed。',
    ],
    exportMarkdown: ['Download Markdown', '下载 Markdown'],
    exportState: ['Save current state', '保存当前状态'],
    exportStateHint: [
      'Download the current preview parameters as a rhemlet-state/v1 file for a CLI build.',
      '把当前预览参数下载为 rhemlet-state/v1 文件，供 CLI 构建使用。',
    ],
    exportStateUnavailable: [
      'Open a running preview to save its current parameters.',
      '请先打开正在运行的预览，再保存当前参数。',
    ],
    preparing: ['Preparing export…', '正在准备导出…'],
    cancel: ['Cancel', '取消'],
  },
  editor: {
    region: ['Source editor', '源码编辑器'],
    editView: ['Edit', '编辑'],
    splitView: ['Split', '并排'],
    previewView: ['Preview', '预览'],
    viewSwitch: ['Editor view', '编辑视图'],
    characterCount: [
      (count: number) => `${count.toLocaleString('en')} ${count === 1 ? 'character' : 'characters'}`,
      (count: number) => `${count.toLocaleString('zh')} 字`,
    ],
    sourceLabel: ['Rhemlet source', 'Rhemlet 源码'],
    loadFailure: ['The full editor could not load. You can keep typing here.', '完整编辑器加载失败，你可以继续在这里编辑。'],
    retry: ['Retry editor', '重试加载编辑器'],
    diagnosticsRegion: ['Compile and runtime diagnostics', '编译与运行诊断'],
    diagnosticsHeading: ['Diagnostics', '诊断'],
    diagnosticsCompiling: ['Compiling', '编译中'],
    diagnosticsCount: [(count: number) => `${count}`, (count: number) => `${count} 条`],
    diagnosticsNone: ['None', '无'],
    diagnosticsEmptyCompiling: ['Compiling the latest source…', '正在编译最新源码…'],
    locate: ['Locate in editor', '在编辑器中定位'],
    warning: ['Warning', '警告'],
    error: ['Error', '错误'],
    position: [
      (line: number, column: number) => `Line ${line} · Column ${column}`,
      (line: number, column: number) => `第 ${line} 行 · 第 ${column} 列`,
    ],
  },
  outline: {
    heading: ['Outline', '大纲'],
    empty: ['No headings yet', '暂无标题'],
    untitled: ['Untitled heading', '未命名标题'],
    close: ['Close outline', '关闭大纲'],
    expand: [(title: string) => `Expand ${title}`, (title: string) => `展开 ${title}`],
    collapse: [(title: string) => `Collapse ${title}`, (title: string) => `折叠 ${title}`],
  },
  sidebar: {
    region: ['Workbench sidebar', '工作区侧栏'],
    documents: ['Documents', '文档'],
    outline: ['Outline', '大纲'],
    developerTools: ['Developer tools', '开发者工具'],
    developerToolsShort: ['Tools', '工具'],
    close: ['Close sidebar', '关闭侧栏'],
  },
  preview: {
    region: ['Live preview', '实时预览'],
    heading: ['Preview', '预览'],
    startErrorTitle: ['Could not start document', '无法启动文档'],
    viewLoadFailure: [
      'Could not load this preview. Any visible content is the last available version. Reconnect and retry, or reload the page.',
      '未能加载此预览。如仍有正文，显示的是上次可用的版本。恢复网络后可重试或刷新页面。',
    ],
    retryView: ['Retry preview', '重试预览'],
    preparing: ['Preparing interactive document…', '正在准备交互文档…'],
    staleTitle: ['Showing the last valid preview', '正在显示上次成功的预览'],
    staleBody: [
      'Fix the source errors to update the preview and resume author scripts.',
      '修正源码错误后，预览会更新，作者脚本也会恢复。',
    ],
    disabledTitle: ['Preview disabled', '预览已停用'],
    disabledBody: [
      'Fix the errors marked on the left; the preview returns automatically once compilation succeeds.',
      '请修正左侧标记的错误，编译成功后预览会自动恢复。',
    ],
    enterFullscreen: ['Fullscreen preview', '全屏预览'],
    exitFullscreen: ['Exit fullscreen', '退出全屏'],
    showActions: ['Show preview actions', '显示预览操作'],
    hideActions: ['Hide preview actions', '隐藏预览操作'],
  },
  streaming: {
    nav: ['Streaming', '流式'],
    title: ['Streaming', '流式'],
    region: ['Streaming', '流式'],
    controls: ['Streaming run controls', '流式运行控制'],
    start: ['Start', '开始'],
    cancel: ['Cancel', '取消'],
    restore: ['Restore', '恢复'],
    finalize: ['Finalize', '定稿'],
    speedLabel: ['Speed', '速度'],
    speedValue: [(tps: number) => `${tps} tps`, (tps: number) => `${tps} tps`],
    progress: [(r: number, t: number) => `${r} / ${t} tokens`, (r: number, t: number) => `${r} / ${t} token`],
    statusLabel: ['Run status', '运行状态'],
    statusIdle: ['Idle', '空闲'],
    statusDraft: ['Draft', '草稿'],
    statusStreaming: ['Streaming', '流式生成中'],
    statusFinalizing: ['Applying final snapshot', '正在应用最终快照'],
    statusDone: ['Complete', '已完成'],
    statusFailed: ['Final failed', '最终快照失败'],
    statusCancelled: ['Cancelled', '已取消'],
    count: [(count: number) => `${count}`, (count: number) => `${count}`],
    sourceHeading: ['Source', '源码'],
    previewHeading: ['Live preview', '实时预览'],
    transientHeading: ['Provisional diagnostics', '临时诊断'],
    diagnosticsHeading: ['Snapshot diagnostics', '快照诊断'],
    finalHeading: ['Final diagnostics', '最终诊断'],
    none: ['None', '无'],
  },
  status: {
    compileFailed: ['Compile failed', '编译失败'],
    compiled: [compiledStatus(false), compiledStatus(true)],
    compiling: ['Compiling…', '编译中…'],
    compilingMainThread: ['Compiling… · main thread', '编译中… · 主线程'],
    waiting: ['Waiting to compile', '等待编译'],
    unexpectedError: [
      (message: string) => `Unexpected document error: ${message}`,
      (message: string) => `文档出现未预期错误：${message}`,
    ],
  },
} as const;

type Widen<T> = T extends string ? string : T;
export type Localized<T> =
  T extends readonly [infer A, infer B]
    ? A extends (...args: infer P) => infer R ? (...args: P) => Widen<R>
      : [A | B] extends ['en' | 'zh-CN'] ? 'en' | 'zh-CN' : string
    : T extends object ? { -readonly [K in keyof T]: Localized<T[K]> } : T;

export type DemoCopy = Localized<typeof MESSAGES>;

function selectLocale<T>(node: T, index: 0 | 1): Localized<T> {
  if (Array.isArray(node)) return node[index] as Localized<T>;
  return Object.fromEntries(
    Object.entries(node as Record<string, unknown>).map(([k, v]) => [k, selectLocale(v, index)]),
  ) as Localized<T>;
}

export function localizeMessages<T>(messages: T): Record<Language, Localized<T>> {
  return { en: selectLocale(messages, 0), zh: selectLocale(messages, 1) };
}

export const COPY: Record<Language, DemoCopy> = localizeMessages(MESSAGES);

export const copyFor = (language: Language): DemoCopy => COPY[language];

const LanguageContext = createContext<Language>(DEFAULT_LANGUAGE);

export function LanguageProvider({ language, children }: { language: Language; children: ReactNode }) {
  return <LanguageContext.Provider value={language}>{children}</LanguageContext.Provider>;
}

export const useLanguage = (): Language => useContext(LanguageContext);

/** Copy for the language currently provided by `LanguageProvider`. */
export const useCopy = (): DemoCopy => COPY[useLanguage()];

export const pick = <T,>(language: Language, en: T, zh: T): T => (language === 'zh' ? zh : en);
