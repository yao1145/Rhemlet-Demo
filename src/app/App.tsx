import { readStartupDocument, StartupFallback } from '../compilation/startup-document';
import { earlyExampleSource } from '../compilation/early-example';
import { exampleDocumentFunctions, exampleExpressionOptions } from '../compilation/document-functions';
export { LocalPreview } from '../preview/local-preview';
import { ContentLoadBoundary } from '../content/content-load';
import { dedupeDiagnostics, hasSourceVersionError, unexpectedDiagnostic } from '../compilation/diagnostics';
import {
  DiagnosticJournal, digestSource, type DiagnosticScope, type ScopedObservation,
} from '../compilation/diagnostic-scope';
import {
  THEME_STORAGE_KEY, browserStorage, initialExampleId, initialLanguage, initialThemeMode,
  savedDraft, savedItem, type ThemeMode,
} from '../documents/workspace-storage';
import { useDraftPersistence } from '../documents/use-draft-persistence';
import {
  lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from 'react';
import { flushSync } from 'react-dom';
import type { Diagnostic, LocalCompileEditHint, SourceRange } from '@rhemlet/engine';
import { localCompileOptionsKey } from '@rhemlet/engine/worker-client';
import type { LocalObserver } from '@rhemlet/engine/observability';
import { host as standardReaderHost } from 'virtual:rhemlet/prepared-host';
import type { LocalReactHost, LocalSourceTarget } from '@rhemlet/engine/react';
import { getQuestionnaireNetwork } from '../network/questionnaire-network';
import { SURVEY_EXAMPLE_ID } from '../network/survey-contract';
import type {
  EditorComponentMode, EditorSelection, EditorTransaction, EditorViewMode,
  ReactiveMarkdownEditorHandle,
} from '@rhemlet/editor';
import {
  DocumentLibrary, LIBRARY_MODE_STORAGE_KEY, activeDocuments, documentFileStem,
  scheduleBrowserLibraryCompaction, trashedRoots, type LibraryMode,
} from '../documents/document-library';
import { DocumentTree, TREE_COPY } from '../documents/document-tree';
import { OutlineWorkspace, type SidebarTab } from '../documents/document-outline';
import { CompileStatusIcon, DownloadIcon, PanelLeftIcon } from '../ui/icons';
import { usePreviewFullscreen } from '../preview/preview-fullscreen';
import { freshHtmlOptions, toCompileOptions, type DemoHtmlOptions } from '../settings/html-options';
import { DEFAULT_EXAMPLE, EXAMPLES, exampleSource, localizedExample, localizedExamples } from '../content/examples';
import { rememberLanguage } from '../ui/language';
import { COPY, LanguageProvider, type Language } from '../ui/i18n';
import { useLocalCompilation } from '../compilation/use-local-compilation';
import { initialBackend, type CompilerBackend } from '../compilation/worker-boot';
import { PreviewStateSession } from '../compilation/preview-state';
import { WorkbenchMobileBar, readNativeEditor } from './preview-workbench';
import { handoffEdit } from './editor-handoff';
import { playgroundDocumentUrl, useSiteView } from './site-view';
import { ViewLoading } from './view-loading';
import { createSelectionStore, type SelectionStore } from './selection-store';
import { WorkbenchErrorBoundary } from './workbench-error-boundary';
import { AppMasthead } from './app-masthead';
import { WorkbenchPreview } from './workbench-preview';
import {
  WorkbenchEditorPane, type NativeEditorBridgeState, type WorkbenchEditorComponent,
} from './workbench-editor-pane';
import { useWorkbenchImages } from './use-workbench-images';
import { useLibraryActions } from './use-library-actions';

const ExportDialog = lazy(() => import('../export/export-dialog').then(m => ({ default: m.ExportDialog })));
const GuideView = lazy(() => import('../content/guide-view').then(m => ({ default: m.GuideView })));
const StreamingSample = lazy(() => import('../streaming/streaming-sample').then(m => ({ default: m.StreamingSample })));
const DeveloperTools = lazy(() => import('../developer/developer-tools').then(m => ({ default: m.DeveloperTools })));

const EDITOR_PRELOAD_SELECTOR = '[data-editor-view-option="edit"],[data-editor-view-option="split"],[data-mobile-view-option="edit"]';

type EditorAction = (editor: ReactiveMarkdownEditorHandle) => void;

let editorChunk: Promise<typeof import('./workbench-editor')> | undefined;
function loadWorkbenchEditor() {
  return editorChunk ??= import('./workbench-editor').catch(error => {
    editorChunk = undefined;
    throw error;
  });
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

// Mounted immediately before compilation.dispatch so journal.setScope runs
// synchronously in layout phase before CompileEffects dispatches to the Worker.
function JournalScopeSync({ journal, scope }: { journal: DiagnosticJournal; scope: DiagnosticScope }) {
  useLayoutEffect(() => { journal.setScope(scope); }, [journal, scope]);
  return null;
}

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
  const native = useRef<NativeEditorBridgeState>({
    pendingHistory: null, snapshot: null, beforePromotion: null, composing: false, pendingRichEditor: null,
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
  const toggleSidebar = useCallback(() => setSidebarOpen(open => !open), []);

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

  const images = useWorkbenchImages({
    libraryMode, language, selectedExample, activeDocumentId: activeDocument?.id ?? null, runInEditor,
  });

  const selectionStoreRef = useRef<SelectionStore | null>(null);
  const selectionStore = (selectionStoreRef.current ??= createSelectionStore(0));
  const handleEditorSelectionChange = useCallback(
    (selection: EditorSelection) => selectionStore.set(selection.start),
    [selectionStore],
  );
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
  const sourceDigest = useMemo(() => digestSource(source), [source]);
  const scope = useMemo<DiagnosticScope>(
    () => ({ documentKey, documentName, sourceDigest, sourceLength: source.length, compileKey }),
    [documentKey, documentName, sourceDigest, source.length, compileKey],
  );
  const journalRef = useRef<DiagnosticJournal | null>(null);
  const journal = (journalRef.current ??= new DiagnosticJournal(scope));
  const observer = useMemo<LocalObserver>(() => ({
    onTrace: event => journal.recordCompileEvent(event),
    onDiagnostic: diagnostic => journal.recordCompileDiagnostic(diagnostic),
  }), [journal]);
  const recordObservation = useCallback((observation: ScopedObservation) => journal.record(observation), [journal]);

  const editorDocumentKey = libraryMode === 'example' ? `${documentKey}:${language}` : documentKey;
  useEffect(() => { selectionStore.set(0); }, [selectionStore, editorDocumentKey]);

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

  const actions = useLibraryActions({
    library, language, treeCopy, selectedExample, activeSource, exportBaseName,
    currentExampleTitle: currentExample.title, officialSourcesRef, imageTaskRef: images.imageTask,
    flushSourceWrite, cancelSourceWrite, setSelectedExample, setExampleSource, setLibraryMode,
    setEditorView, setWorkbenchEditor, seedEmptyImages: images.seedEmpty, resetPreviewSession,
    syncDocumentUrl, safeSetStorage,
  });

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

  const changeRetainPreviewState = useCallback((checked: boolean) => {
    previewSession.setRetention(checked);
    setRetainPreviewState(checked);
  }, [previewSession]);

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
  const resetInstance = useCallback(() => { setRuntimeDiagnostics([]); beginPreviewSession(); }, [beginPreviewSession]);
  const retryEditorLoad = useCallback(() => setEditorLoadFailed(false), []);

  const switchLanguage = useCallback(() => {
    images.imageTask.current += 1;
    const nextLang: Language = language === 'en' ? 'zh' : 'en';
    rememberLanguage(nextLang);
    if (libraryMode === 'documents') { setLanguage(nextLang); return; }
    flushSourceWrite();
    setLanguage(nextLang);
    setExampleSource(savedDraft(selectedExample, nextLang));
    resetPreviewSession();
  }, [images.imageTask, language, libraryMode, selectedExample, flushSourceWrite, setExampleSource, resetPreviewSession]);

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
  const previewScriptKey = useMemo(
    () => previewScripts?.length ? JSON.stringify(previewScripts.map(b => b.text)) : '',
    [previewScripts],
  );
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

  const compileMode = useMemo(
    () => [compilation.mode, compilation.backend?.toUpperCase(),
      compilation.precompiled ? '.rmdc' : compilation.route, compilation.fallbackReason].filter(Boolean).join(' · '),
    [compilation.mode, compilation.backend, compilation.precompiled, compilation.route, compilation.fallbackReason],
  );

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

  const statusChip = useMemo(() => (
    <span
      className={`status-chip ${previewSidebarMeta ? 'is-compact' : ''} ${compiling ? 'is-pending' : previewFailed ? 'is-error' : !compiled ? 'is-waiting' : ''}`}
      role="status" title={previewSidebarMeta ? statusDetail : compilation.failure ?? undefined}>
      {previewSidebarMeta ? <>
        <CompileStatusIcon size={20} state={compiling ? 'pending' : previewFailed ? 'error' : compiled ? 'success' : 'waiting'} />
        <span className="sr-only">{statusLabel}</span>
      </> : statusLabel}
    </span>
  ), [previewSidebarMeta, compiling, previewFailed, compiled, statusDetail, compilation.failure, statusLabel]);

  const exportButton = useMemo(() => (
    <button type="button" className="icon-button" title={copy.authorTools.exportDocument}
      aria-label={copy.authorTools.exportDocument} onClick={openExportDialog} disabled={!sourceReady}>
      <DownloadIcon />
    </button>
  ), [copy.authorTools.exportDocument, openExportDialog, sourceReady]);

  const makeSidebarToggle = useCallback((expanded: boolean, extraClass = 'toolbar-sidebar-toggle') => (
    <button id="sidebar-toggle" type="button" className={`icon-button ${extraClass}`}
      aria-expanded={expanded} aria-controls="document-sidebar"
      title={copy.sidebar.region} aria-label={copy.sidebar.region}
      onClick={toggleSidebar}>
      <PanelLeftIcon />
    </button>
  ), [copy.sidebar.region, toggleSidebar]);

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
  const previewSlot = useMemo(() => <div ref={attachPreview} />, [attachPreview]);
  const defaultSidebarToggle = useMemo(() => makeSidebarToggle(sidebarOpen), [makeSidebarToggle, sidebarOpen]);
  const overlaySidebarToggle = useMemo(() => makeSidebarToggle(sidebarOpen, 'preview-overlay-button'), [makeSidebarToggle, sidebarOpen]);

  const preview = (
    <WorkbenchPreview
      copy={copy} editorView={editorView} sidebarToggle={overlaySidebarToggle}
      canFullscreenPreview={canFullscreenPreview} previewFullscreen={previewFullscreen}
      compiling={compiling}
      isWelcomePreview={libraryMode === 'example' && selectedExample === 'welcome' && editorView === 'preview'}
      previewFailed={previewFailed} compiled={compiled} previewDocument={previewDocument}
      previewShowsSource={previewShowsSource} source={source} componentMode={componentMode}
      instanceKey={instanceKey} readingStartup={readingStartup}
      onPreviewCommit={journal.recordPreviewCommit}
      workerFallback={compilation.mode === 'fallback'} strict={strict}
      previewSession={previewSession} documentKey={documentKey} htmlOptions={htmlOptions}
      dark={dark} readerHost={readerHost}
      classicView={componentMode === 'minimal' ? minimalReader?.View : undefined}
      network={network} onDiagnostics={report} images={images.assets}
      onSourceNavigate={editorView === 'split' && previewDocument?.source === source ? revealSource : undefined}
      includeSourceLocations={editorView === 'split' || (sidebarOpen && sidebarTab === 'outline')}
      focusDiagnostic={focusDiagnostic}
    />
  );

  const preloadEditor = (target: EventTarget | null) => {
    if (target instanceof Element && target.closest(EDITOR_PRELOAD_SELECTOR)) void loadWorkbenchEditor().catch(() => {});
  };

  return (
    <LanguageProvider language={language}>
      <JournalScopeSync journal={journal} scope={scope} />
      {(openedPlayground || view === 'playground') && compilation.dispatch}
      <div data-view-page={view} data-pane-switch={paneSwitchRequested || undefined}
        onFocusCapture={e => preloadEditor(e.target)}
        onPointerOverCapture={e => {
          if (e.pointerType !== 'mouse') return;
          const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
          if (!conn?.saveData && !/(^|-)2g$/.test(conn?.effectiveType ?? '')) preloadEditor(e.target);
        }}
        className={`app-shell${simple ? ' is-simple' : editorView === 'edit' ? ' is-edit' : ''}`}>
        <AppMasthead
          view={view} onViewChange={setView} language={language} onSwitchLanguage={switchLanguage}
          themeMode={themeMode} onSelectTheme={selectTheme}
          showCompactControls={view === 'playground' && !editorToolbar}
          sidebarToggle={defaultSidebarToggle} exportButton={exportButton} statusChip={statusChip}
          sourceReady={sourceReady} onOpenExport={openExportDialog}
        />

        {view !== 'playground' ? (
          <ContentLoadBoundary key={view === 'guide' ? `guide:${language}` : view} fallback={<ViewLoading view={view} />}>
            {view === 'guide'
              ? <GuideView dark={dark} />
              : <StreamingSample strict={strict} colorScheme={dark ? 'dark' : 'light'} />}
          </ContentLoadBoundary>
        ) : (
          <WorkbenchErrorBoundary language={language} resetKey={editorDocumentKey} onReset={resetInstance}>
            <OutlineWorkspace document={previewDocument} source={source} documentKey={documentKey}
              mobileBar={<WorkbenchMobileBar title={documentName} view={editorView}
                onViewChange={setEditorView} theme={dark ? 'dark' : 'light'} />}
              mode={editorView} selectionStore={selectionStore} editor={editorHandle}
              editorMounted={editorMounted} onRevealSource={focusDiagnostic}
              sidebarOpen={sidebarOpen} onSidebarOpenChange={setSidebarOpen}
              sidebarHeader={sidebarHeader} sidebarTab={sidebarTab} onSidebarTabChange={selectSidebarTab}
              documentsPanel={<DocumentTree
                snapshot={libraryState} examples={exampleOptions} language={language}
                activeMode={libraryMode} activeExampleId={libraryMode === 'example' ? selectedExample : null}
                onCreateDocument={actions.createDocument}
                onCreateFolder={actions.createFolder}
                onImportFolder={actions.importFolder}
                onExportFolder={actions.exportFolder}
                onSelectDocument={actions.selectDocument}
                onSelectExample={actions.loadExample}
                onRename={actions.renameItem}
                onTrash={actions.trashItem}
                onRestore={actions.restoreItem}
                onDelete={actions.deleteItem}
                onEmptyTrash={actions.emptyTrash}
                onMoveDocument={actions.moveDocument}
                onMoveFolder={actions.moveFolder}
                onRetry={actions.retryLibrary}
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
                onRetainPreviewStateChange={changeRetainPreviewState}
                onImport={actions.importSource} onExport={openExportDialog} onDownloadMarkdown={actions.exportSource}
                onRunAgain={resetInstance} onRestoreExample={actions.restoreExample} onSaveCopy={actions.copyExampleToDocuments}
                sourceReady={sourceReady} activeKind={libraryMode} activeName={documentName}
                documentCount={activeDocumentCount} folderCount={libraryState.folders.length}
                trashCount={trashItemCount} diagnosticsCount={currentDiagnostics.length}
                compileDuration={compilation.duration} roundTripMs={compilation.roundTripMs}
                cached={compilation.cached} previewDocument={previewDocument}
                compileMode={compileMode} extensions={extensionExamples} scope={scope}
                currentDiagnostics={currentDiagnostics} journal={journal} source={source}
              /></ContentLoadBoundary> : null}>
              <WorkbenchEditorPane
                copy={copy} startupHandoff={startupHandoff} sourceReady={sourceReady}
                readingStartup={readingStartup} WorkbenchEditor={WorkbenchEditor}
                plainComposing={plainComposing} analysisChannel={compilation.analysisChannel}
                analysis={compilation.analysis} analysisScope={compilation.analysisScope}
                compileOptions={compileOptions} registerEditor={registerEditor}
                sourceRevision={sourceRevision} onEditorTransaction={onEditorTransaction}
                nativeRef={native} editorDocumentKey={editorDocumentKey} source={source}
                onReplaceSource={replaceSource} language={language} dark={dark}
                currentDiagnostics={currentDiagnostics} exportDocument={exportDocument}
                onOpenExport={openExportDialog} onInsertImage={images.handleInsertImage}
                onSelectionChange={handleEditorSelectionChange} editorView={editorView}
                onEditorViewChange={setEditorView} previewSlot={previewSlot}
                editorAuthoring={editorAuthoring} editorToolbar={editorToolbar}
                sidebarOpen={sidebarOpen} sidebarToggle={defaultSidebarToggle}
                statusChip={statusChip} editorLoadFailed={editorLoadFailed}
                onRetryEditorLoad={retryEditorLoad} paneSwitchRequested={paneSwitchRequested}
                onComposingChange={setPlainComposing} onPromoteNative={promoteNative}
                editorActivated={editorActivated} exampleFailed={exampleDraft.failed}
                preview={preview} previewHost={previewHost} compiling={compiling}
                focusDiagnostic={focusDiagnostic}
              />
            </OutlineWorkspace>
          </WorkbenchErrorBoundary>
        )}

        <input ref={images.imagePicker} type="file" accept="image/*" multiple hidden
          onChange={e => {
            const files = Array.from(e.currentTarget.files ?? []);
            if (files.length) void images.addImages(files);
            e.currentTarget.value = '';
          }} />

        {exportActivated && <ContentLoadBoundary>
          <ExportDialog
            imageAssets={images.assets} imageBusy={images.imageBusy || !images.ready}
            imageError={images.imageError} imageStorageError={images.storageError}
            onImageFiles={images.addImages} onRemoveImage={images.removeImage}
            open={exportOpen && sourceReady} componentMode={componentMode}
            source={source} baseName={exportBaseName} document={exportDocument}
            currentState={exportCurrentState} pending={compiling} compileError={exportCompileError}
            compileOptions={compileOptions} dark={dark} onClose={closeExportDialog}
            onDownloadMarkdown={actions.exportSource} scope={scope} onObservation={recordObservation}
          />
        </ContentLoadBoundary>}
      </div>
    </LanguageProvider>
  );
}
