import { readStartupDocument, StartupFallback } from '../compilation/startup-document';
import { earlyExampleSource } from '../compilation/early-example';
import { exampleDocumentFunctions, exampleExpressionOptions } from '../compilation/document-functions';
import { LocalPreview, PreviewSourceFallback } from '../preview/local-preview';
export { LocalPreview } from '../preview/local-preview';
import { ContentLoadBoundary, ContentLoadError, ContentLoading } from '../content/content-load';
import { DiagnosticList } from '../compilation/diagnostic-list';
import { dedupeDiagnostics, hasSourceVersionError, unexpectedDiagnostic } from '../compilation/diagnostics';
import { DiagnosticJournal, createDiagnosticScope, type ScopedObservation } from '../compilation/diagnostic-scope';
import {
  SELECTION_KEY, THEME_STORAGE_KEY, browserStorage, clearSavedDraft, initialExampleId,
  initialLanguage, initialThemeMode, savedDraft, savedItem, writeLibraryMode, type ThemeMode,
} from '../documents/workspace-storage';
import { useDraftPersistence } from '../documents/use-draft-persistence';
import {
  lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { Diagnostic, LocalCompileEditHint, SourceRange } from '@rhemlet/engine';
import { localCompileOptionsKey } from '@rhemlet/engine/worker-client';
import type { LocalObserver } from '@rhemlet/engine/observability';
import { host as standardReaderHost } from 'virtual:rhemlet/prepared-host';
import type { LocalReactHost, LocalSourceTarget } from '@rhemlet/engine/react';
import { getQuestionnaireNetwork } from '../network/questionnaire-network';
import { SURVEY_EXAMPLE_ID } from '../network/survey-contract';
import type {
  EditorComponentMode, EditorImageInsertRequest, EditorSelection,
  EditorTransaction, EditorViewMode, ReactiveMarkdownEditorHandle,
} from '@rhemlet/editor';
import {
  DocumentLibrary, LIBRARY_MODE_STORAGE_KEY, activeDocuments, documentFileStem,
  scheduleBrowserLibraryCompaction, trashedRoots, uniqueDocumentName, type LibraryMode,
} from '../documents/document-library';
import {
  applyFolderImport, collectExportFiles, createZipArchive, planFolderImport,
  type ImportFileLike, type SourceExportFormat,
} from '../documents/document-transfer';
import { DocumentTree, TREE_COPY } from '../documents/document-tree';
import { OutlineWorkspace, type SidebarTab } from '../documents/document-outline';
import {
  CompileStatusIcon, DownloadIcon, GitHubIcon, MenuIcon, MoonIcon, PanelLeftIcon, SunIcon, SystemIcon,
} from '../ui/icons';
import { PreviewFullscreenToggle, PreviewOverlayControls, usePreviewFullscreen } from '../preview/preview-fullscreen';
import {
  documentImageKey, ImageAssetError, prepareImageUploads, validateImageManifest,
} from '../images/image-assets';
import { IMAGE_COPY } from '../images/image-copy';
import { useDocumentImages } from '../images/use-document-images';
import { freshHtmlOptions, toCompileOptions, type DemoHtmlOptions } from '../settings/html-options';
import { DEFAULT_EXAMPLE, EXAMPLES, exampleSource, localizedExample, localizedExamples } from '../content/examples';
import { localizedLink, rememberLanguage } from '../ui/language';
import { COPY, LanguageProvider, type Language } from '../ui/i18n';
import { useLocalCompilation } from '../compilation/use-local-compilation';
import { EditorAnalysisBridge } from '../compilation/editor-analysis';
import { initialBackend, type CompilerBackend } from '../compilation/worker-boot';
import { PreviewStateSession } from '../compilation/preview-state';
import {
  PreviewWorkbenchFrame, WorkbenchMobileBar, WORKBENCH_HEIGHT,
  readNativeEditor, type NativeEditorSnapshot,
} from './preview-workbench';
import { handoffEdit } from './editor-handoff';
import { Brand } from '../ui/Brand';
import { LoadingWave } from '../ui/loading-wave';
import { playgroundDocumentUrl, useSiteView, type AppView } from './site-view';
import { ViewLoading } from './view-loading';

const ExportDialog = lazy(() => import('../export/export-dialog').then(m => ({ default: m.ExportDialog })));
const GuideView = lazy(() => import('../content/guide-view').then(m => ({ default: m.GuideView })));
const StreamingSample = lazy(() => import('../streaming/streaming-sample').then(m => ({ default: m.StreamingSample })));
const DeveloperTools = lazy(() => import('../developer/developer-tools').then(m => ({ default: m.DeveloperTools })));

const EDITOR_PRELOAD_SELECTOR = '[data-editor-view-option="edit"],[data-editor-view-option="split"],[data-mobile-view-option="edit"]';
const REPO_URL = 'https://github.com/yao1145/Rhemlet';

type WorkbenchEditorComponent = typeof import('./workbench-editor').WorkbenchEditor;
type EditorAction = (editor: ReactiveMarkdownEditorHandle) => void;

let editorChunk: Promise<typeof import('./workbench-editor')> | undefined;
function loadWorkbenchEditor() {
  return editorChunk ??= import('./workbench-editor').catch(error => {
    editorChunk = undefined;
    throw error;
  });
}

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function withThemeTransition(update: () => void) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const viewDoc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (reduced || typeof viewDoc.startViewTransition !== 'function') update();
  else viewDoc.startViewTransition(() => { flushSync(update); });
}

const isAuthorScriptDiagnostic = (d: Diagnostic) => d.code === 'local.author.javascript';
const safeSetStorage = (key: string, value: string) => {
  try { browserStorage()?.setItem(key, value); } catch { /* optional storage */ }
};

export default function App() {
  const [view, setView] = useSiteView();
  // A direct guide visit needs no Playground worker. Once connected, keep its
  // edit baseline alive across page switches.
  const [openedPlayground, setOpenedPlayground] = useState(view === 'playground');
  useEffect(() => {
    if (view === 'playground') setOpenedPlayground(true);
  }, [view]);

  const [language, setLanguage] = useState<Language>(initialLanguage);
  const [library] = useState(() => new DocumentLibrary({ storage: browserStorage, scheduleCompaction: scheduleBrowserLibraryCompaction }));
  const libraryState = useSyncExternalStore(library.subscribe, library.getSnapshot);
  const [initial] = useState(() => {
    const reopen = !new URLSearchParams(window.location.search).get('example')
      && savedItem(LIBRARY_MODE_STORAGE_KEY) === 'documents'
      && activeDocuments(library.getSnapshot()).length > 0;
    return { mode: (reopen ? 'documents' : 'example') as LibraryMode, exampleId: initialExampleId() };
  });
  const [libraryMode, setLibraryMode] = useState<LibraryMode>(initial.mode);
  const [selectedExample, setSelectedExample] = useState(initial.exampleId);
  const [startup] = useState(() => {
    const seed = readStartupDocument();
    if (seed && seed.source === null) seed.source = earlyExampleSource(seed.id, seed.language);
    return seed;
  });
  const [startupHandoff, setStartupHandoff] = useState(() => Boolean(startup) && view === 'playground');
  useEffect(() => {
    if (view !== 'playground' && startupHandoff) setStartupHandoff(false);
  }, [view, startupHandoff]);
  useLayoutEffect(() => { document.getElementById('rhm-first-document')?.remove(); }, []);

  const officialSourcesRef = useRef<Map<string, string>>(new Map());
  const [, setOfficialSourceVersion] = useState(0);
  const [exampleDraft, setExampleDraft] = useState(() => {
    if (initial.mode !== 'example') return { source: null as string | null, failed: false, dirty: false };
    const saved = savedDraft(initial.exampleId, language);
    const seedSource = (startup?.id === initial.exampleId && startup.language === language ? startup.source : null)
      ?? earlyExampleSource(initial.exampleId, language);
    if (seedSource !== null) officialSourcesRef.current.set(`${language}:${initial.exampleId}`, seedSource);
    return { source: saved ?? seedSource, failed: false, dirty: false };
  });
  const setExampleSource = useCallback((source: string | null) => setExampleDraft({ source, failed: false, dirty: false }), []);
  const example = EXAMPLES.find(item => item.id === selectedExample) ?? DEFAULT_EXAMPLE;

  useEffect(() => {
    if (view !== 'playground' || libraryMode !== 'example' || exampleDraft.source !== null || exampleDraft.failed) return;
    let cancelled = false;
    void exampleSource(example, language).then(loaded => {
      if (cancelled) return;
      officialSourcesRef.current.set(`${language}:${example.id}`, loaded);
      if (startup?.id === example.id && startup.language === language && startup.source === null) startup.source = loaded;
      setExampleDraft(curr => curr === exampleDraft ? { source: loaded, failed: false, dirty: false } : curr);
    }, () => {
      if (!cancelled) setExampleDraft(curr => curr === exampleDraft ? { source: null, failed: true, dirty: false } : curr);
    });
    return () => { cancelled = true; };
  }, [view, libraryMode, example, language, exampleDraft, startup]);

  const currentDocument = useMemo(
    () => libraryState.documents.find(item => item.id === libraryState.selectedId) ?? null,
    [libraryState.documents, libraryState.selectedId],
  );
  const activeDocument = libraryMode === 'documents' ? currentDocument : null;
  const activeSource = libraryMode === 'documents' ? activeDocument?.source ?? '' : exampleDraft.source;
  const sourceReady = activeSource !== null;
  const source = activeSource ?? '';

  const [themeMode, setThemeMode] = useState<ThemeMode>(initialThemeMode);
  const themeModeRef = useRef(themeMode);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const dark = themeMode === 'system' ? systemDark : themeMode === 'dark';

  const [editorView, updateEditorView] = useState<EditorViewMode>(() =>
    initial.mode === 'documents' || EXAMPLES.find(item => item.id === selectedExample)?.section === 'debug' ? 'split' : 'preview');
  const [paneSwitchRequested, setPaneSwitchRequested] = useState(false);
  const [editorActivated, setEditorActivated] = useState(editorView !== 'preview');
  const [WorkbenchEditor, setWorkbenchEditor] = useState<WorkbenchEditorComponent | null>(null);
  const [editorLoadFailed, setEditorLoadFailed] = useState(false);
  const [plainComposing, setPlainComposing] = useState(false);
  const native = useRef({
    pendingHistory: null as { key: string; original: string } | null,
    snapshot: null as (NativeEditorSnapshot & { key: string }) | null,
    beforePromotion: null as (NativeEditorSnapshot & { key: string }) | null,
    composing: false,
    pendingRichEditor: null as WorkbenchEditorComponent | null,
  });

  const promoteNative = useCallback(() => {
    const Editor = native.current.pendingRichEditor;
    if (!Editor || native.current.composing) return;
    native.current.pendingRichEditor = null;
    const node = document.querySelector<HTMLTextAreaElement>('textarea[data-rhm-native-key]');
    native.current.beforePromotion = node?.isConnected ? { ...readNativeEditor(node), key: node.dataset.rhmNativeKey! } : null;
    try { flushSync(() => { setPlainComposing(false); setWorkbenchEditor(() => Editor); }); }
    finally { native.current.beforePromotion = null; }
  }, []);

  useEffect(() => {
    if (!editorActivated || WorkbenchEditor || editorLoadFailed) return;
    let active = true;
    void loadWorkbenchEditor().then(
      ({ WorkbenchEditor: Editor }) => { if (active) { native.current.pendingRichEditor = Editor; promoteNative(); } },
      () => { if (active) setEditorLoadFailed(true); },
    );
    return () => { active = false; };
  }, [editorActivated, WorkbenchEditor, editorLoadFailed, promoteNative]);

  const [editorActions, setEditorActions] = useState<EditorAction[]>([]);
  const setEditorView = useCallback((mode: EditorViewMode) => {
    setPaneSwitchRequested(true);
    if (mode !== 'preview') { setEditorLoadFailed(false); setEditorActivated(true); }
    else setEditorActions(actions => actions.length ? [] : actions);
    updateEditorView(mode);
  }, []);
  const runInEditor = useCallback((action: EditorAction, mode?: 'edit') => {
    setEditorLoadFailed(false);
    setEditorActivated(true);
    updateEditorView(curr => mode ?? (curr === 'preview' ? 'split' : curr));
    setEditorActions(actions => [...actions, action]);
  }, []);

  const simple = editorView === 'preview';
  const [sidebarOpen, setSidebarOpen] = useState(() => window.matchMedia('(min-width: 1100px)').matches);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('documents');
  const [devtoolsActivated, setDevtoolsActivated] = useState(false);
  const selectSidebarTab = useCallback((tab: SidebarTab) => {
    if (tab === 'devtools') setDevtoolsActivated(true);
    setSidebarTab(tab);
  }, []);

  const [instanceKey, setInstanceKey] = useState(0);
  const [retainPreviewState, setRetainPreviewState] = useState(true);
  const [previewSession, setPreviewSession] = useState(() => new PreviewStateSession());
  const [exportActivated, setExportActivated] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [runtimeDiagnostics, setRuntimeDiagnostics] = useState<Diagnostic[]>([]);
  const [htmlOptions, setHtmlOptions] = useState<DemoHtmlOptions>(freshHtmlOptions);
  const [markdownBreaks, setMarkdownBreaks] = useState(true);
  const [strict, setStrict] = useState(true);
  const [backend, setBackend] = useState<CompilerBackend>(initialBackend);
  const changeBackend = useCallback((next: CompilerBackend) => {
    const url = new URL(window.location.href);
    if (next === 'v2') url.searchParams.set('compiler', next); else url.searchParams.delete('compiler');
    window.history.replaceState(window.history.state, '', url);
    setBackend(next);
  }, []);

  const [componentMode, setComponentMode] = useState<EditorComponentMode>('default');
  const modeGeneration = useRef(0);
  const [minimalReader, setMinimalReader] = useState<{
    host: LocalReactHost;
    View: typeof import('@rhemlet/engine/react/worker-render').LocalDocumentView;
  } | null>(null);
  const [editorToolbar, setEditorToolbar] = useState(true);
  const [editorAuthoring, setEditorAuthoring] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const copy = COPY[language];
  const treeCopy = TREE_COPY[language];
  const editorHandle = useRef<ReactiveMarkdownEditorHandle | null>(null);
  const [editorMounted, setEditorMounted] = useState(false);

  useEffect(() => {
    const editor = editorHandle.current;
    if (!editorMounted || !editor || editorView === 'preview' || !editorActions.length) return;
    const frame = window.requestAnimationFrame(() => {
      if (editorHandle.current !== editor) return;
      for (const action of editorActions) action(editor);
      setEditorActions(actions => actions.slice(editorActions.length));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editorMounted, editorView, editorActions]);

  const documentKey = activeDocument ? `document:${activeDocument.id}` : `example:${selectedExample}`;
  const currentDocumentKey = useRef(documentKey);
  const [previewHost] = useState(() => document.createElement('div'));
  const previewScroll = useRef<{ documentKey: string; top: number } | null>(null);
  const attachPreview = useCallback((slot: HTMLDivElement | null) => {
    if (!slot) return;
    slot.appendChild(previewHost);
    return () => {
      const scroller = slot.closest<HTMLElement>('.editor-preview');
      if (scroller?.isConnected && scroller.getClientRects().length) {
        previewScroll.current = { documentKey: currentDocumentKey.current, top: scroller.scrollTop };
      }
    };
  }, [previewHost]);

  useLayoutEffect(() => {
    currentDocumentKey.current = documentKey;
    const saved = previewScroll.current;
    if (!saved) return;
    if (saved.documentKey !== documentKey || saved.top === 0) { previewScroll.current = null; return; }
    const scroller = previewHost.closest<HTMLElement>('.editor-preview');
    if (!scroller?.getClientRects().length) return;
    scroller.scrollTop = saved.top;
    previewScroll.current = null;
  }, [documentKey, editorMounted, editorView, previewHost, sourceReady, view]);

  const [editSerial, setEditSerial] = useState(0);
  const activeRevision = useRef(0);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const imagePicker = useRef<HTMLInputElement>(null);
  const editHint = useRef<LocalCompileEditHint | undefined>(undefined);

  const onEditorTransaction = useCallback((transaction: EditorTransaction) => {
    activeRevision.current = -1;
    setEditSerial(serial => serial + 1);
    const { changes } = transaction;
    if (!changes.length) { editHint.current = undefined; return; }
    const from = changes[0].from;
    const to = changes[changes.length - 1].to;
    const end = transaction.source.length - (transaction.previousSource.length - to);
    editHint.current = { baseSource: transaction.previousSource, edit: { from, to, insert: transaction.source.slice(from, end) } };
  }, []);

  const imageKey = documentImageKey(libraryMode, language, selectedExample, activeDocument?.id ?? null);
  const documentImages = useDocumentImages(imageKey);
  const imageContext = useRef({ key: imageKey, assets: documentImages.assets, ready: documentImages.ready });
  imageContext.current = { key: imageKey, assets: documentImages.assets, ready: documentImages.ready };
  const imageBusyRef = useRef(false);
  const imageTask = useRef(0);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  useEffect(() => { setImageError(null); }, [imageKey]);

  const addImages = useCallback(async (files: File[], target?: string) => {
    if (imageBusyRef.current || !imageContext.current.ready) return;
    const context = imageContext.current;
    const task = ++imageTask.current;
    imageBusyRef.current = true;
    setImageBusy(true);
    setImageError(null);
    try {
      const added = await prepareImageUploads(files, context.assets, target);
      if (imageContext.current.key !== context.key || imageTask.current !== task) return;
      const merged = new Map(imageContext.current.assets.map(a => [a.url, a]));
      for (const asset of added) merged.set(asset.url, asset);
      documentImages.replace(validateImageManifest([...merged.values()]));
      if (!target) {
        const markdown = added.map(a => `![${a.name.replace(/[\[\]\\\r\n]/g, '')}](${a.url})`).join('\n\n');
        runInEditor(editor => {
          if (imageContext.current.key === context.key && imageTask.current === task) editor.insertText(`\n\n${markdown}\n\n`);
        });
      }
    } catch (error) {
      if (imageContext.current.key !== context.key || imageTask.current !== task) return;
      const code = error instanceof ImageAssetError ? error.code : error instanceof Error && error.message === 'decode' ? 'decode' : 'read';
      setImageError(IMAGE_COPY[language].errors[code]);
    } finally {
      imageBusyRef.current = false;
      setImageBusy(false);
    }
  }, [documentImages.replace, language, runInEditor]);

  const removeImage = useCallback((url: string) => {
    if (imageBusyRef.current) return;
    documentImages.replace(imageContext.current.assets.filter(a => a.url !== url));
    setImageError(null);
  }, [documentImages.replace]);

  const handleInsertImage = useCallback((request: EditorImageInsertRequest) => {
    if (request.source === 'toolbar') imagePicker.current?.click();
    else if (request.files.length > 0) void addImages([...request.files]);
  }, [addImages]);

  const [editorSelectionStart, setEditorSelectionStart] = useState(0);
  const handleEditorSelectionChange = useCallback((selection: EditorSelection) => setEditorSelectionStart(selection.start), []);
  const officialExampleSource = libraryMode === 'example'
    ? officialSourcesRef.current.get(`${language}:${selectedExample}`) ?? null
    : null;
  const { flush: flushSourceWrite, cancel: cancelSourceWrite } = useDraftPersistence(
    libraryMode, selectedExample, activeSource, language, library,
    { dirty: exampleDraft.dirty, officialSource: officialExampleSource },
  );

  const readerHost = componentMode === 'minimal' && minimalReader ? minimalReader.host : standardReaderHost;
  const network = libraryMode === 'example' && selectedExample === SURVEY_EXAMPLE_ID ? getQuestionnaireNetwork() : undefined;
  const documentExpressions = exampleDocumentFunctions(libraryMode === 'example' ? selectedExample : undefined);
  const compileOptions = useMemo(() => ({
    ...toCompileOptions(htmlOptions), markdownBreaks, strict, htmlIslands: true, config: readerHost.config,
    ...exampleExpressionOptions(documentExpressions),
  }), [htmlOptions, markdownBreaks, strict, readerHost.config, documentExpressions]);
  const compileKey = useMemo(() => localCompileOptionsKey(compileOptions), [compileOptions]);
  const currentExample = localizedExample(example, language);
  const documentName = activeDocument?.name ?? currentExample.title;
  const scope = useMemo(
    () => createDiagnosticScope(documentKey, documentName, source, compileKey),
    [documentKey, documentName, source, compileKey],
  );
  const journalRef = useRef<DiagnosticJournal | null>(null);
  const journal = (journalRef.current ??= new DiagnosticJournal(scope));
  journal.setScope(scope);
  const observer = useMemo<LocalObserver>(() => ({
    onTrace: event => journal.recordCompileEvent(event),
    onDiagnostic: diagnostic => journal.recordCompileDiagnostic(diagnostic),
  }), [journal]);
  const recordObservation = useCallback((observation: ScopedObservation) => journal.record(observation), [journal]);

  const editorDocumentKey = libraryMode === 'example' ? `${documentKey}:${language}` : documentKey;
  useEffect(() => { setEditorSelectionStart(0); }, [editorDocumentKey]);

  const compilation = useLocalCompilation({
    active: view === 'playground', backend, documentKey: editorDocumentKey, editSerial,
    source: activeSource, options: compileOptions, includeAuthorAnalysis: editorActivated,
    editHint: editHint.current, observer,
  });
  const compiled = compilation.result;
  const { sourceRevision } = compilation;
  useLayoutEffect(() => { activeRevision.current = sourceRevision; }, [sourceRevision]);

  const focusDiagnostic = useCallback((range: SourceRange, mode?: 'edit') => {
    runInEditor(editor => {
      if (activeRevision.current === sourceRevision && currentDocumentKey.current === documentKey
        && editor.getSource() === source) editor.selectRange(range);
    }, mode);
  }, [documentKey, runInEditor, source, sourceRevision]);
  const revealSource = useCallback((target: LocalSourceTarget) => focusDiagnostic(target.range), [focusDiagnostic]);

  const exampleOptions = useMemo(() => localizedExamples(language), [language]);
  const activeDocumentCount = useMemo(() => activeDocuments(libraryState).length, [libraryState]);
  const trashItemCount = useMemo(() => {
    const roots = trashedRoots(libraryState);
    return roots.documents.length + roots.folders.length;
  }, [libraryState]);
  const extensionExamples = useMemo(
    () => exampleOptions.filter(item => item.section === 'integration').map(({ id, title }) => ({ id, title })),
    [exampleOptions],
  );
  const exportBaseName = activeDocument ? documentFileStem(activeDocument.name) : selectedExample;

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => {
      if (themeModeRef.current === 'system') withThemeTransition(() => setSystemDark(event.matches));
      else setSystemDark(event.matches);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.page = view === 'guide' ? 'docs' : view;
    const paper = getComputedStyle(root).getPropertyValue('--paper').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', paper);
  }, [dark, view]);

  const selectTheme = useCallback((next: ThemeMode) => {
    if (next === themeModeRef.current) return;
    themeModeRef.current = next;
    withThemeTransition(() => { setThemeMode(next); safeSetStorage(THEME_STORAGE_KEY, next); });
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) setMobileMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileMenuOpen(false); };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('pointerdown', onPointerDown, true); document.removeEventListener('keydown', onKeyDown); };
  }, [mobileMenuOpen]);

  useEffect(() => {
    document.documentElement.lang = copy.htmlLang;
    document.title = view === 'guide' ? 'Rhemlet — ' + copy.guide.title : copy.documentTitle;
  }, [copy, view]);

  const report = useCallback((diagnostics: Diagnostic[]) => {
    if (diagnostics.length > 0) setRuntimeDiagnostics(prev => dedupeDiagnostics([...prev, ...diagnostics]).slice(-8));
  }, []);

  const replaceSource = useCallback((next: string) => {
    setRuntimeDiagnostics(prev => prev.filter(isAuthorScriptDiagnostic));
    if (libraryMode === 'documents') {
      const id = library.getSnapshot().selectedId;
      if (id) library.updateSource(id, next);
    } else {
      const key = `${language}:${selectedExample}`;
      if (!officialSourcesRef.current.has(key)) {
        const target = EXAMPLES.find(item => item.id === selectedExample);
        if (target) {
          void exampleSource(target, language).then(loaded => {
            officialSourcesRef.current.set(key, loaded);
            setOfficialSourceVersion(v => v + 1);
          }, () => { /* optional pristine check */ });
        }
      }
      setExampleDraft({ source: next, failed: false, dirty: true });
    }
  }, [library, libraryMode, language, selectedExample]);

  const beginPreviewSession = useCallback(() => {
    setPreviewSession(new PreviewStateSession(retainPreviewState));
    setInstanceKey(key => key + 1);
  }, [retainPreviewState]);

  const resetPreviewSession = useCallback(() => {
    setHtmlOptions(freshHtmlOptions());
    setRuntimeDiagnostics([]);
    beginPreviewSession();
  }, [beginPreviewSession]);

  const syncDocumentUrl = useCallback((exampleId: string | null) => {
    const next = playgroundDocumentUrl(window.location.href, exampleId);
    if (next.href !== window.location.href) {
      window.history.replaceState(window.history.state, '', next);
    }
  }, []);

  useEffect(() => {
    if (view !== 'playground' || libraryMode !== 'example') return;
    const requested = new URLSearchParams(window.location.search).get('example');
    if (requested && requested !== selectedExample) syncDocumentUrl(selectedExample);
  }, [view, libraryMode, selectedExample, syncDocumentUrl]);

  const enterLibraryMode = useCallback((mode: LibraryMode, openSplit = false) => {
    if (openSplit) setEditorView('split');
    setLibraryMode(mode);
    writeLibraryMode(mode);
    if (mode === 'documents') syncDocumentUrl(null);
    resetPreviewSession();
  }, [resetPreviewSession, setEditorView, syncDocumentUrl]);

  const createLibraryDocument = useCallback((name: string, docSource: string, folderId?: string | null, Editor?: WorkbenchEditorComponent) => {
    const doc = library.createDocument(folderId === undefined ? { name, source: docSource } : { name, source: docSource, folderId });
    if (!doc) return null;
    documentImages.seedEmpty(documentImageKey('documents', '', '', doc.id));
    if (Editor) setWorkbenchEditor(() => Editor);
    enterLibraryMode('documents', true);
    return doc.id;
  }, [library, documentImages.seedEmpty, enterLibraryMode]);

  const resetDefaults = useCallback(() => {
    changeBackend('v3');
    setHtmlOptions(freshHtmlOptions());
    setMarkdownBreaks(true);
    setStrict(true);
    modeGeneration.current++;
    setComponentMode('default');
    setEditorToolbar(true);
    setEditorAuthoring(true);
    setRetainPreviewState(true);
    setPreviewSession(new PreviewStateSession(true));
    setInstanceKey(key => key + 1);
    setRuntimeDiagnostics([]);
  }, [changeBackend]);

  const changeHtmlOptions = useCallback((next: DemoHtmlOptions) => {
    setHtmlOptions(next);
    setRuntimeDiagnostics(prev => next.enableJavaScript ? prev.filter(isAuthorScriptDiagnostic) : []);
  }, []);

  const importSource = useCallback((next: string, Editor: WorkbenchEditorComponent) => {
    imageTask.current += 1;
    flushSourceWrite();
    const name = uniqueDocumentName(library.getSnapshot().documents.map(item => item.name), treeCopy.importedName);
    flushSync(() => { createLibraryDocument(name, next, undefined, Editor); });
  }, [flushSourceWrite, library, treeCopy.importedName, createLibraryDocument]);

  const exportSource = useCallback((format: SourceExportFormat = 'rmd') => {
    if (activeSource !== null) download(`${exportBaseName}.${format}`, activeSource, 'text/markdown;charset=utf-8');
  }, [exportBaseName, activeSource]);

  const importFolder = useCallback(async (files: readonly ImportFileLike[], targetFolderId: string | null) => {
    const planned = await planFolderImport(files);
    if (planned.entries.length === 0) {
      return {
        importedCount: 0, folderCount: 0, firstDocumentId: null, rootFolderIds: [],
        skippedUnsupported: planned.skippedUnsupported,
        skippedLarge: planned.skippedLarge,
        skippedOverLimit: planned.skippedOverLimit,
      };
    }
    imageTask.current += 1;
    flushSourceWrite();
    const applied = applyFolderImport(library, planned.entries, targetFolderId);
    if (applied.firstDocumentId) {
      library.select(applied.firstDocumentId);
      enterLibraryMode('documents', true);
    }
    return {
      ...applied,
      skippedUnsupported: planned.skippedUnsupported,
      skippedLarge: planned.skippedLarge,
      skippedOverLimit: planned.skippedOverLimit,
    };
  }, [flushSourceWrite, library, enterLibraryMode]);

  const exportFolder = useCallback((format: SourceExportFormat, folderId: string | null) => {
    const snapshot = library.getSnapshot();
    const entries = collectExportFiles(snapshot, format, folderId);
    if (entries.length === 0) return 0;
    const zip = createZipArchive(entries);
    const folder = folderId ? library.getFolder(folderId) : null;
    const archiveStem = folder ? documentFileStem(folder.name) : 'rhemlet-documents';
    download(`${archiveStem}-${format}.zip`, new Uint8Array(zip), 'application/zip');
    return entries.length;
  }, [library]);

  const changeComponentMode = useCallback((mode: EditorComponentMode) => {
    const generation = ++modeGeneration.current;
    if (mode !== 'minimal' || minimalReader) { setRuntimeDiagnostics([]); setComponentMode(mode); return; }
    void Promise.all([import('virtual:rhemlet-minimal-host'), import('@rhemlet/engine/react/worker-render')])
      .then(([minimal, rich]) => {
        if (generation !== modeGeneration.current) return;
        setMinimalReader({ host: minimal.host, View: rich.LocalDocumentView });
        setRuntimeDiagnostics([]);
        setComponentMode('minimal');
      }).catch(error => {
        if (generation === modeGeneration.current) report([unexpectedDiagnostic(error, copy.status.unexpectedError)]);
      });
  }, [minimalReader, report, copy.status.unexpectedError]);

  const openExportDialog = useCallback(() => { if (sourceReady) { setExportActivated(true); setExportOpen(true); } }, [sourceReady]);
  const closeExportDialog = useCallback(() => setExportOpen(false), []);

  const loadExample = useCallback((exampleId: string) => {
    const target = EXAMPLES.find(item => item.id === exampleId);
    if (!target) return;
    imageTask.current += 1;
    flushSourceWrite();
    setSelectedExample(target.id);
    setExampleSource(savedDraft(target.id, language));
    enterLibraryMode('example', target.section === 'debug');
    syncDocumentUrl(target.id);
    safeSetStorage(SELECTION_KEY, target.id);
  }, [flushSourceWrite, language, setExampleSource, enterLibraryMode, syncDocumentUrl]);

  const restoreExample = useCallback(() => {
    imageTask.current += 1;
    cancelSourceWrite();
    clearSavedDraft(selectedExample, language);
    setExampleSource(officialSourcesRef.current.get(`${language}:${selectedExample}`) ?? null);
    resetPreviewSession();
  }, [cancelSourceWrite, selectedExample, language, setExampleSource, resetPreviewSession]);

  const resetInstance = useCallback(() => { setRuntimeDiagnostics([]); beginPreviewSession(); }, [beginPreviewSession]);

  const refreshAfterRemoval = useCallback(() => {
    const snap = library.getSnapshot();
    const hasDoc = Boolean(snap.selectedId && library.getDocument(snap.selectedId));
    if (!hasDoc) {
      setExampleSource(savedDraft(selectedExample, language));
      syncDocumentUrl(selectedExample);
    }
    enterLibraryMode(hasDoc ? 'documents' : 'example');
  }, [library, selectedExample, language, setExampleSource, enterLibraryMode, syncDocumentUrl]);

  const createDocument = useCallback((folderId: string | null) => {
    flushSourceWrite();
    const name = uniqueDocumentName(library.getSnapshot().documents.map(item => item.name), treeCopy.untitled);
    return createLibraryDocument(name, '', folderId);
  }, [flushSourceWrite, library, treeCopy.untitled, createLibraryDocument]);

  const copyExampleToDocuments = useCallback(() => {
    if (activeSource === null) return;
    flushSourceWrite();
    const name = uniqueDocumentName(library.getSnapshot().documents.map(item => item.name), `${currentExample.title}${treeCopy.copySuffix}`);
    createLibraryDocument(name, activeSource);
  }, [flushSourceWrite, library, currentExample.title, treeCopy.copySuffix, activeSource, createLibraryDocument]);

  const switchLanguage = useCallback(() => {
    imageTask.current += 1;
    const nextLang: Language = language === 'en' ? 'zh' : 'en';
    rememberLanguage(nextLang);
    if (libraryMode === 'documents') { setLanguage(nextLang); return; }
    flushSourceWrite();
    setLanguage(nextLang);
    setExampleSource(savedDraft(selectedExample, nextLang));
    resetPreviewSession();
  }, [language, libraryMode, selectedExample, flushSourceWrite, setExampleSource, resetPreviewSession]);

  const currentDiagnostics = useMemo(
    () => compiled ? dedupeDiagnostics([...compiled.diagnostics, ...runtimeDiagnostics]) : [],
    [compiled, runtimeDiagnostics],
  );

  const compiling = compilation.pending;
  const compileFailed = compiled !== null && !compiled.ok;
  const previewFailed = compileFailed && (strict || hasSourceVersionError(compiled.diagnostics));
  const previewShowsSource = compileFailed && !previewFailed;
  const previewDocument = !previewShowsSource && compilation.previewDocument && previewSession.canPreview(compilation.previewDocument, source)
    ? compilation.previewDocument : null;
  const previewScripts = htmlOptions.enableJavaScript ? previewDocument?.capabilities?.scripts : undefined;
  const previewScriptKey = previewScripts?.length ? JSON.stringify(previewScripts.map(b => b.text)) : '';
  const previousScriptView = useRef({ key: previewScriptKey, instanceKey, document: previewDocument });

  useLayoutEffect(() => {
    const previous = previousScriptView.current;
    previousScriptView.current = { key: previewScriptKey, instanceKey, document: previewDocument };
    if (previous.key !== previewScriptKey || previous.instanceKey !== instanceKey) {
      setRuntimeDiagnostics(items => items.some(isAuthorScriptDiagnostic) ? items.filter(i => !isAuthorScriptDiagnostic(i)) : items);
      return;
    }
    if (!previewScripts?.length || !previewDocument || !previous.document || previous.document === previewDocument) return;
    const oldScripts = previous.document.capabilities?.scripts ?? [];
    setRuntimeDiagnostics(items => items.some(isAuthorScriptDiagnostic) ? items.map(item => {
      if (!isAuthorScriptDiagnostic(item)) return item;
      const block = oldScripts.findIndex(script => script.range.start === item.range.start);
      if (block < 0) return item;
      const range = previewScripts[block].range;
      const before = previewDocument.source.slice(0, range.start);
      return { ...item, range, line: before.split('\n').length, column: range.start - before.lastIndexOf('\n') };
    }) : items);
  }, [previewScriptKey, instanceKey, previewDocument, previewScripts]);

  const exportDocument = compiled?.ok ? compiled.document : null;
  const exportCurrentState = exportOpen && exportDocument ? previewSession.currentState(exportDocument) : null;
  const exportCompileError = compiled && !compiled.ok ? (compiled.diagnostics[0]?.message ?? null) : null;
  const canFullscreenPreview = Boolean(editorView !== 'edit' && previewDocument && !previewFailed);
  const previewFullscreen = usePreviewFullscreen(canFullscreenPreview);

  const statusLabel = !sourceReady
    ? (exampleDraft.failed ? copy.content.failed : copy.content.loading)
    : compiling
      ? (compilation.mode === 'fallback' ? copy.status.compilingMainThread : copy.status.compiling)
      : compiled
        ? (!previewFailed
          ? copy.status.compiled(currentDiagnostics.length, compilation.cached ? null : compilation.duration, compilation.mode === 'fallback')
          : copy.status.compileFailed)
        : copy.status.waiting;

  const previewSidebarMeta = editorView === 'preview' && editorToolbar;
  const statusDetail = [
    statusLabel,
    !compiling && !compilation.cached && compiled?.ok && currentDiagnostics.length > 0 ? `${compilation.duration} ms` : null,
    compilation.failure,
  ].filter(Boolean).join(' · ');

  const statusChip = (
    <span
      className={`status-chip ${previewSidebarMeta ? 'is-compact' : ''} ${compiling ? 'is-pending' : previewFailed ? 'is-error' : !compiled ? 'is-waiting' : ''}`}
      role="status" title={previewSidebarMeta ? statusDetail : compilation.failure ?? undefined}>
      {previewSidebarMeta ? <>
        <CompileStatusIcon size={20} state={compiling ? 'pending' : previewFailed ? 'error' : compiled ? 'success' : 'waiting'} />
        <span className="sr-only">{statusLabel}</span>
      </> : statusLabel}
    </span>
  );
  const exportButton = (
    <button type="button" className="icon-button" title={copy.authorTools.exportDocument}
      aria-label={copy.authorTools.exportDocument} onClick={openExportDialog} disabled={!sourceReady}>
      <DownloadIcon />
    </button>
  );
  const sidebarToggle = (expanded: boolean, extraClass = 'toolbar-sidebar-toggle') => (
    <button id="sidebar-toggle" type="button" className={`icon-button ${extraClass}`}
      aria-expanded={expanded} aria-controls="document-sidebar"
      title={copy.sidebar.region} aria-label={copy.sidebar.region}
      onClick={() => setSidebarOpen(open => !open)}>
      <PanelLeftIcon />
    </button>
  );
  const sidebarHeader = (
    <div className={`sidebar-head ${previewSidebarMeta ? 'has-preview-meta' : ''}`}>
      <span className="sidebar-head-name" title={documentName}>{documentName}</span>
      {previewSidebarMeta && <span className="sidebar-head-actions">{statusChip}{exportButton}</span>}
    </div>
  );

  const registerEditor = useCallback((editor: ReactiveMarkdownEditorHandle | null) => {
    editorHandle.current = editor;
    if (editor) {
      const snapshot = native.current.beforePromotion ?? native.current.snapshot;
      const pending = native.current.pendingHistory;
      native.current.snapshot = null;
      native.current.pendingHistory = null;
      if (snapshot?.key === editorDocumentKey) {
        const active = document.activeElement;
        if (pending?.key === editorDocumentKey && editor.getSource() === pending.original) {
          const delta = handoffEdit(pending.original, snapshot.source);
          if (delta) { editor.focus(delta.selection); editor.insertText(delta.insert); }
        }
        if (snapshot.focused) editor.focus(snapshot.selection);
        else if (pending && active instanceof HTMLElement && active.isConnected) active.focus({ preventScroll: true });
        const scroller = editor.getEditorElement()?.closest<HTMLElement>('.cm-scroller');
        if (scroller) scroller.scrollTop = snapshot.scrollTop;
      }
    }
    setEditorMounted(editor !== null);
  }, [editorDocumentKey]);

  const readingStartup = startup && componentMode === 'default' && libraryMode === 'example' && selectedExample === startup.id
    && !exampleDraft.failed && startup.language === language && startup.source === activeSource
    ? <StartupFallback seed={startup} colorScheme={dark ? 'dark' : 'light'} /> : null;
  const previewSlot = <div ref={attachPreview} />;
  const preview = (
    <section className={`pane-preview${previewFullscreen.fallback ? ' is-preview-fullscreen' : ''}`}
      aria-label={copy.preview.region} ref={previewFullscreen.paneRef}>
      {editorView !== 'edit' && (
        <PreviewOverlayControls showLabel={copy.preview.showActions} hideLabel={copy.preview.hideActions}>
          {editorView === 'preview' ? sidebarToggle(sidebarOpen, 'preview-overlay-button') : null}
          {canFullscreenPreview && <PreviewFullscreenToggle state={previewFullscreen}
            enterLabel={copy.preview.enterFullscreen} exitLabel={copy.preview.exitFullscreen} />}
        </PreviewOverlayControls>
      )}
      <div className="preview-stage" aria-busy={compiling}
        data-welcome={libraryMode === 'example' && selectedExample === 'welcome' && editorView === 'preview' || undefined}>
        {previewFailed && compiled && (
          <div className="preview-error" role="alert">
            <h3>{previewDocument ? copy.preview.staleTitle : copy.preview.disabledTitle}</h3>
            <p>{previewDocument ? copy.preview.staleBody : copy.preview.disabledBody}</p>
            <DiagnosticList diagnostics={compiled.diagnostics} focusDiagnostic={focusDiagnostic} />
          </div>
        )}
        {previewShowsSource ? <PreviewSourceFallback source={source} /> : previewDocument ? (
          <LocalPreview key={`${componentMode}:${instanceKey}`} document={previewDocument}
            startupFallback={readingStartup} onPreviewCommit={journal.recordPreviewCommit}
            workerFallback={compilation.mode === 'fallback'}
            authorScriptPaused={previewFailed || previewDocument.source !== source}
            recoverRenderErrors={!strict} session={previewSession}
            stateId={componentMode === 'minimal' ? `${documentKey}:minimal` : documentKey}
            capabilityGrants={htmlOptions} colorScheme={dark ? 'dark' : 'light'}
            readerHost={readerHost} classicView={componentMode === 'minimal' ? minimalReader?.View : undefined}
            network={network} onDiagnostics={report} images={documentImages.assets}
            onSourceNavigate={editorView === 'split' && previewDocument.source === source ? revealSource : undefined}
            includeSourceLocations={editorView === 'split' || (sidebarOpen && sidebarTab === 'outline')} />
        ) : !previewFailed && (
          readingStartup ?? <div className="preview-loading" role="status"><LoadingWave /><p>{copy.preview.preparing}</p></div>
        )}
      </div>
    </section>
  );

  const views: readonly [AppView, string][] = [
    ['playground', copy.masthead.playground], ['streaming', copy.streaming.nav], ['guide', copy.masthead.guide],
  ];
  const themes = [
    ['system', copy.authorTools.systemTheme, <SystemIcon />],
    ['light', copy.authorTools.lightTheme, <SunIcon />],
    ['dark', copy.authorTools.darkTheme, <MoonIcon />],
  ] as const;
  const renderLanguageToggle = (testId?: string, closeMenu = false) => (
    <button type="button" className="language-toggle" data-testid={testId} data-language={language}
      aria-label={copy.languageToggle.ariaLabel} title={copy.languageToggle.ariaLabel} lang={copy.languageToggle.labelLang}
      onClick={() => { switchLanguage(); if (closeMenu) setMobileMenuOpen(false); }}>
      <span className={language === 'zh' ? 'is-active' : ''} lang="zh-CN">中文</span>
      <span className={language === 'en' ? 'is-active' : ''} lang="en">EN</span>
    </button>
  );
  const preloadEditor = (target: EventTarget | null) => {
    if (target instanceof Element && target.closest(EDITOR_PRELOAD_SELECTOR)) void loadWorkbenchEditor().catch(() => {});
  };

  return (
    <LanguageProvider language={language}>
      {(openedPlayground || view === 'playground') && compilation.dispatch}
      <div data-view-page={view} data-pane-switch={paneSwitchRequested || undefined}
        onFocusCapture={e => preloadEditor(e.target)}
        onPointerOverCapture={e => {
          if (e.pointerType !== 'mouse') return;
          const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
          if (!conn?.saveData && !/(^|-)2g$/.test(conn?.effectiveType ?? '')) preloadEditor(e.target);
        }}
        className={`app-shell${simple ? ' is-simple' : editorView === 'edit' ? ' is-edit' : ''}`}>
        <header className="masthead">
          <div className="masthead-lead">
            <h1><Brand href={localizedLink('../', language)} /></h1>
            {view === 'playground' && !editorToolbar && sidebarToggle(sidebarOpen)}
            <nav className="view-switch" aria-label={copy.masthead.viewSwitcher}>
              {views.map(([id, label]) => (
                <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>
              ))}
            </nav>
            <div className="masthead-actions">
              {renderLanguageToggle('language-toggle')}
              <div className="theme-toggle" role="group" data-theme-mode={themeMode} aria-label={copy.masthead.theme}>
                {themes.map(([mode, label, icon]) => (
                  <button key={mode} type="button" aria-pressed={themeMode === mode}
                    aria-label={label} title={label} onClick={() => selectTheme(mode)}>{icon}</button>
                ))}
              </div>
              <a className="github-link" href={REPO_URL} target="_blank" rel="noreferrer noopener"
                aria-label={copy.masthead.repository} title={copy.masthead.repository}><GitHubIcon /></a>
              {view === 'playground' && !editorToolbar && exportButton}
              {view === 'playground' && !editorToolbar && statusChip}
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
                      onClick={() => { openExportDialog(); setMobileMenuOpen(false); }}>
                      <DownloadIcon /><span>{copy.authorTools.exportDocument}</span>
                    </button>}
                    {views.map(([id, label]) => (
                      <button key={id} type="button" role="menuitem" className="mobile-menu-item"
                        aria-pressed={view === id} onClick={() => { setView(id); setMobileMenuOpen(false); }}>{label}</button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {view !== 'playground' ? (
          <ContentLoadBoundary key={view === 'guide' ? `guide:${language}` : view} fallback={<ViewLoading view={view} />}>
            {view === 'guide'
              ? <GuideView dark={dark} />
              : <StreamingSample strict={strict} colorScheme={dark ? 'dark' : 'light'} />}
          </ContentLoadBoundary>
        ) : (
          <OutlineWorkspace document={previewDocument} source={source} documentKey={documentKey}
            mobileBar={<WorkbenchMobileBar title={documentName} view={editorView}
              onViewChange={setEditorView} theme={dark ? 'dark' : 'light'} />}
            mode={editorView} selectionStart={editorSelectionStart} editor={editorHandle}
            editorMounted={editorMounted} onRevealSource={focusDiagnostic}
            sidebarOpen={sidebarOpen} onSidebarOpenChange={setSidebarOpen}
            sidebarHeader={sidebarHeader} sidebarTab={sidebarTab} onSidebarTabChange={selectSidebarTab}
            documentsPanel={<DocumentTree
              snapshot={libraryState} examples={exampleOptions} language={language}
              activeMode={libraryMode} activeExampleId={libraryMode === 'example' ? selectedExample : null}
              onCreateDocument={createDocument}
              onCreateFolder={parentId => {
                const folder = library.createFolder({ name: treeCopy.newFolderName, parentId });
                return folder ? { id: folder.id, name: folder.name } : null;
              }}
              onImportFolder={importFolder}
              onExportFolder={exportFolder}
              onSelectDocument={id => { flushSourceWrite(); if (library.select(id)) enterLibraryMode('documents', true); }}
              onSelectExample={loadExample}
              onRename={(kind, id, name) => { if (kind === 'folder') library.renameFolder(id, name); else library.rename(id, name); }}
              onTrash={(kind, id) => { if (kind === 'folder' ? library.trashFolder(id) : library.trashDocument(id)) refreshAfterRemoval(); }}
              onRestore={(kind, id) => { if (kind === 'folder') library.restoreFolder(id); else library.restoreDocument(id); }}
              onDelete={(kind, id) => { if (kind === 'folder' ? library.deleteFolder(id) : library.deleteDocument(id)) refreshAfterRemoval(); }}
              onEmptyTrash={() => { if (library.emptyTrash()) refreshAfterRemoval(); }}
              onMoveDocument={(id, folderId) => { library.moveDocument(id, folderId); }}
              onMoveFolder={(id, parentId) => { library.moveFolder(id, parentId); }}
              onRetry={() => library.retry()}
            />}
            devtoolsPanel={devtoolsActivated ? <ContentLoadBoundary><DeveloperTools
              language={language} visible={sidebarOpen && sidebarTab === 'devtools'}
              markdownBreaks={markdownBreaks} onMarkdownBreaksChange={setMarkdownBreaks}
              strict={strict} onStrictChange={setStrict} backend={backend} onBackendChange={changeBackend}
              componentMode={componentMode} onComponentModeChange={changeComponentMode}
              htmlOptions={htmlOptions} onHtmlOptionsChange={changeHtmlOptions}
              editorToolbar={editorToolbar} onEditorToolbarChange={setEditorToolbar}
              editorAuthoring={editorAuthoring} onEditorAuthoringChange={setEditorAuthoring}
              viewMode={editorView} onViewModeChange={setEditorView} onResetDefaults={resetDefaults}
              retainPreviewState={retainPreviewState}
              onRetainPreviewStateChange={checked => { previewSession.setRetention(checked); setRetainPreviewState(checked); }}
              onImport={importSource} onExport={openExportDialog} onDownloadMarkdown={exportSource}
              onRunAgain={resetInstance} onRestoreExample={restoreExample} onSaveCopy={copyExampleToDocuments}
              sourceReady={sourceReady} activeKind={libraryMode} activeName={documentName}
              documentCount={activeDocumentCount} folderCount={libraryState.folders.length}
              trashCount={trashItemCount} diagnosticsCount={currentDiagnostics.length}
              compileDuration={compilation.duration} roundTripMs={compilation.roundTripMs}
              cached={compilation.cached} previewDocument={previewDocument}
              compileMode={[compilation.mode, compilation.backend?.toUpperCase(),
                compilation.precompiled ? '.rmdc' : compilation.route, compilation.fallbackReason].filter(Boolean).join(' · ')}
              extensions={extensionExamples} scope={scope}
              currentDiagnostics={currentDiagnostics} journal={journal} source={source}
            /></ContentLoadBoundary> : null}>
            <section id="source-pane" className="pane pane-editor" aria-label={copy.editor.region}
              data-startup-handoff={startupHandoff || undefined}>
              {sourceReady || readingStartup ? (sourceReady && WorkbenchEditor && !plainComposing ? (
                <EditorAnalysisBridge channel={compilation.analysisChannel} cached={compilation.analysis} scope={compilation.analysisScope}>
                  {analysis => <WorkbenchEditor
                    compileOptions={compileOptions} ref={registerEditor} analysis={analysis}
                    sourceRevision={sourceRevision} onTransaction={onEditorTransaction} id="source-editor"
                    value={native.current.pendingHistory?.key === editorDocumentKey ? native.current.pendingHistory.original : source}
                    onChange={replaceSource} locale={language} theme={dark ? 'dark' : 'light'}
                    height={WORKBENCH_HEIGHT} ariaLabel={copy.editor.sourceLabel}
                    documentKey={editorDocumentKey} diagnostics={currentDiagnostics}
                    document={exportDocument} onExport={openExportDialog}
                    onInsertImage={handleInsertImage} onSelectionChange={handleEditorSelectionChange}
                    viewMode={editorView} onViewModeChange={setEditorView}
                    preview={previewSlot} authoring={editorAuthoring} toolbar={editorToolbar} mobileBar
                    toolbarLeading={editorView === 'preview' ? undefined : sidebarToggle(sidebarOpen)}
                    toolbarStatus={editorView === 'preview' ? undefined : statusChip}
                  />}
                </EditorAnalysisBridge>
              ) : <>
                {editorLoadFailed && editorView !== 'preview' && <div className="content-load-error" role="alert">
                  <span>{copy.editor.loadFailure}</span>{' '}
                  <button type="button" className="button" onClick={() => {
                    document.querySelector<HTMLTextAreaElement>('textarea[data-rhm-native-editor]')?.focus();
                    setEditorLoadFailed(false);
                  }}>{copy.editor.retry}</button>
                </div>}
                <PreviewWorkbenchFrame key={editorDocumentKey} documentKey={editorDocumentKey}
                  sourceReady={sourceReady} source={source} theme={dark ? 'dark' : 'light'}
                  preview={previewSlot} mode={editorView} focusOnOpen={paneSwitchRequested}
                  onSourceChange={next => {
                    if (next !== source && native.current.pendingHistory?.key !== editorDocumentKey) {
                      native.current.pendingHistory = { key: editorDocumentKey, original: source };
                    }
                    replaceSource(next);
                  }}
                  onComposing={active => {
                    native.current.composing = active;
                    setPlainComposing(active);
                    if (!active) promoteNative();
                  }}
                  onBeforeDetach={snapshot => {
                    native.current.snapshot = { ...snapshot, key: editorDocumentKey };
                    if (native.current.composing) {
                      native.current.composing = false;
                      queueMicrotask(() => { setPlainComposing(false); promoteNative(); });
                    }
                  }}
                  loading={editorActivated && !editorLoadFailed} onViewChange={setEditorView} />
              </>) : <>
                {editorToolbar && !sidebarOpen && sidebarToggle(false)}
                {exampleDraft.failed ? <ContentLoadError /> : <ContentLoading />}
              </>}
              {sourceReady || readingStartup ? createPortal(preview, previewHost) : null}

              {sourceReady && <section className="diagnostics-panel" aria-label={copy.editor.diagnosticsRegion}>
                <div className="diagnostics-head">
                  <h3>{copy.editor.diagnosticsHeading}</h3>
                  <span>{compiling ? copy.editor.diagnosticsCompiling
                    : currentDiagnostics.length ? copy.editor.diagnosticsCount(currentDiagnostics.length) : copy.editor.diagnosticsNone}</span>
                </div>
                <DiagnosticList diagnostics={currentDiagnostics} focusDiagnostic={focusDiagnostic}
                  emptyText={compiling ? copy.editor.diagnosticsEmptyCompiling : undefined} />
              </section>}
            </section>
          </OutlineWorkspace>
        )}

        <input ref={imagePicker} type="file" accept="image/*" multiple hidden
          onChange={e => {
            const files = Array.from(e.currentTarget.files ?? []);
            if (files.length) void addImages(files);
            e.currentTarget.value = '';
          }} />

        {exportActivated && <ContentLoadBoundary>
          <ExportDialog
            imageAssets={documentImages.assets} imageBusy={imageBusy || !documentImages.ready}
            imageError={imageError} imageStorageError={documentImages.storageError}
            onImageFiles={addImages} onRemoveImage={removeImage}
            open={exportOpen && sourceReady} componentMode={componentMode}
            source={source} baseName={exportBaseName} document={exportDocument}
            currentState={exportCurrentState} pending={compiling} compileError={exportCompileError}
            compileOptions={compileOptions} dark={dark} onClose={closeExportDialog}
            onDownloadMarkdown={exportSource} scope={scope} onObservation={recordObservation}
          />
        </ContentLoadBoundary>}
      </div>
    </LanguageProvider>
  );
}
