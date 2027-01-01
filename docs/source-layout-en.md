# Source layout

**English** · [中文](source-layout-ch.md)

`src/` is grouped by feature area. This organization changes paths only: the application behavior, public APIs, dependencies, versions and build output stay the same. Entry files remain at the `src/` root.

## Entry points

| File | Role |
| --- | --- |
| `src/home/main.tsx` | Product homepage entry loaded by `index.html`. Renders the landing page, interactive sine-wave demo and featured example links. |
| `src/main.tsx` | Playground and documentation entry loaded by `playground/index.html` and `docs/index.html`. Imports engine, editor and site styles, migrates legacy storage and mounts `app/App`. |
| `src/compilation/worker-boot.ts` | Early compile Worker bootstrap entry injected into `playground/index.html` during production builds. |
| `src/rhemlet-vite.d.ts` | Vite client and virtual-module type declarations. |

`src/home/main.tsx`, `src/main.tsx` and `src/compilation/worker-boot.ts` are the browser entries referenced by the HTML pages and `vite.config.ts`.

## Groups

| Group | Files | Responsibility |
| --- | --- | --- |
| `home/` | `main.tsx`, `WaveDemo.tsx`, `home.css`, `alpine.webp` | Product homepage loaded at `/`. Renders the hero, the self-contained interactive `wave.rmd` preview card, featured example cards and site navigation without loading the compiler or editor. |
| `app/` | `App.tsx`, `site-view.ts`, `styles.css`, `author.css`, `product.css`, `preview-workbench.tsx`, `workbench-editor.ts`, `splash/` | Playground and documentation shell. `site-view.ts` synchronizes `/playground/`, `/playground/?view=streaming` and `/docs/` while keeping the editor draft and compile Worker alive within a session. The stylesheets cover the page shell, shared product chrome, workbench layout and authoring toolbar. `splash/` owns the opening intro: the document it types and drives, its phase timeline, the typed-source colouring and the overlay that covers the playground while it loads. |
| `documents/` | `document-library.ts`, `document-library-codec.ts`, `document-tree.tsx`, `document-tree.css`, `document-outline.tsx`, `document-outline.css`, `document-outline-model.ts`, `use-draft-persistence.ts`, `workspace-storage.ts` | Personal document library model and its versioned storage codec, folder/trash handling, example draft persistence, sidebar tree and the heading outline workspace. |
| `compilation/` | `use-local-compilation.ts`, `local-compile-worker.ts`, `preview-state.ts`, `diagnostics.ts`, `diagnostic-scope.ts`, `diagnostic-list.tsx`, `component-state-storage.ts` | Worker-backed local compilation hook, the compile worker entry, the transient preview trial session, diagnostic helpers and list, scoped diagnostic and trace history, and saved component progress storage. |
| `images/` | `image-assets.ts`, `image-assets-panel.tsx`, `image-copy.ts`, `use-document-images.ts`, `example-images.ts` | Image validation and limits, IndexedDB storage, built-in example artwork, the image panel and its labels. |
| `export/` | `export-dialog.tsx`, `export-html.ts`, `export-pdf.ts`, `export-attempt.ts` | Export dialog, shareable HTML generation, the PDF download and browser-print helpers, and the export attempt that owns the start and terminal trace events. |
| `preview/` | `local-preview.tsx`, `preview-fullscreen.tsx`, `preview-fullscreen.css` | Runtime-backed preview surface with runtime/session lifecycle, saved component progress and diagnostics; fullscreen preview toggle, native Fullscreen API handling and the viewport fallback overlay. |
| `network/` | `survey-contract.ts`, `survey-network.ts`, `bitcoin-network.ts` | Bitcoin questionnaire contract (endpoint paths, participant header and payload validation) with its development-only HTTP submit and SSE results client, plus the production Binance WebSocket grant for the same article. |
| `streaming/` | `fake-stream.ts`, `streaming-sample.tsx`, `streaming-sample.css` | Deterministic streaming sample: tokens-per-second pacing, example or host-authored source, stale-result accounting, and a live streaming preview panel. |
| `content/` | `examples.ts`, `guide-examples.tsx`, `guide-sources.ts`, `guide-view.tsx`, `guide-code.css` | Example catalog discovered from `content/examples/<group>/<id>/{meta.json,en.rmd,zh.rmd}`, the guide view and guide rendering, guide source loading, and guide code styles. Markdown sources stay in the top-level `content/examples/` and `content/guides/` directories. |
| `ui/` | `Brand.tsx`, `language.ts`, `i18n.tsx`, `icons.tsx`, `night.css`, `use-editor-height.ts`, `use-scroll-container.ts` | Shared brand mark, language detection and persistence, typed copy, icon set, dark-theme tokens and layout hooks. |
| `settings/` | `component-mode.ts`, `html-options.ts` | Component mode host selection and the HTML capability model. |
| `developer/` | `developer-tools.tsx`, `developer-tools.css` | Developer tools panel for runtime diagnostics and package inspection. |

## Where new files belong

- A feature change goes in the group that already owns the behavior. Put a helper beside the module that uses it.
- A shared presentational primitive or hook used by two or more groups goes in `ui/`.
- Document persistence and library operations go in `documents/`; compile scheduling, worker messages, diagnostics and component progress storage in `compilation/`; image validation and storage in `images/`; export rendering and PDF printing in `export/`; example and guide catalogs and the guide view in `content/`; capability switches and component modes in `settings/`; the survey contract, survey client and Binance channel grant in `network/`; the streaming sample and pacing in `streaming/`.
- Add a new top-level group only for a real feature area. A single file belongs with its closest existing group.
- Markdown content stays outside `src/`; `src/content/` holds only the code that catalogs and renders it.

## Imports across groups

- Imports use direct relative paths: `./name` within a group, `../group/name` across groups. There are no source barrels or re-export indexes.
- `app/App.tsx` is the composition root and imports the feature groups it assembles. Feature groups import shared modules from `ui/` and `settings/` and the specific module they use. Feature groups do not import `app/`.
- When a file moves inside a group, update its own relative imports and every module that points at it.
- Engine and editor code stays behind package specifiers: `@rhemlet/engine`, `@rhemlet/engine/react`, `@rhemlet/engine/export`, `@rhemlet/engine/authoring`, `@rhemlet/engine/vite` and `@rhemlet/editor`. The lockfile pins both candidate archives by path and integrity.

## Styles

- Component CSS lives beside its component in the same group and is imported by that component: `document-tree.tsx` imports `./document-tree.css`, `developer-tools.tsx` imports `./developer-tools.css`.
- Page-wide styles are loaded from the entry because they apply across the shell and rendered documents: `app/styles.css`, `app/author.css`, `app/product.css`, `ui/night.css` and `content/guide-code.css` for the Playground and documentation, and `home/home.css` plus `ui/night.css` for the homepage.
- Engine and editor styles remain package imports: `@rhemlet/engine/styles.css` and `@rhemlet/editor/styles.css`.

## Build anchors

The application supplies a stable `LocalObserver` to compilation and export. Developer tools display the latest 50 trace events plus the retained scoped history, and copy a `rhemlet-diagnostic/v1` report with engine, editor, React and Vite versions. A report combines only the diagnostics and events filed under the current document source; the panel labels entries from other documents or source generations. Reports include browser environment, source digest, diagnostic locations and selected resource details. Export failures keep the structured compile, bundle and SSR diagnostics of the latest failed attempt. Each export attempt emits `export-start` and exactly one terminal event with the same trace id, stage and duration: `export-end` with `ok` after a downloaded file, `export-end` with `printed` after the browser print interaction, `export-error` with `failed` and the failure code, or `export-cancel` with `cancelled` when the dialog closes mid-export. The browser print dialog owns saving the PDF, so the print path confirms the interaction, not a saved file. Cancelling keeps the attempt's earlier observations and drops results that arrive afterwards. The report builder redacts source-derived free text and resource owner paths.

`vite.config.ts` uses `appType: 'mpa'` and registers the React plugin, `rhemlet({ includeMinimal: true })`, `exportAssets()`, `pdfExport()`, `surveyApi()` and `llms()`, with `index.html`, `docs/index.html`, `playground/index.html` and `src/compilation/worker-boot.ts` as build inputs. `rhemlet()` discovers the component packages in `plugin/` and the theme in `theme/`. `vite.pdf-export.ts` serves the local `/__rhemlet/pdf` endpoint, which renders print-ready HTML through `@rhemlet/engine/pdf`. `vite.survey.ts` provides the loopback-only survey HTTP and SSE endpoints used by the network example. `vitest.config.ts` registers only the Rhemlet and export-asset plugins; the PDF and survey plugins are dev-server only. The `extensions.ts` file at the repository root supplies the Games example metadata and a host export for tests.

## Precompiled examples and long previews

At production build time, `vite.precompiled.ts` obtains the same registry as the preview through `loadLocalDirectoryHost`. Each built-in example that compiles under the default options gets a content-addressed `.rmdc` file per language. The Worker fetches only the selected example. The bundled manifest checks file integrity; the engine verifies versions, source, options and component contracts. Dev mode, intentional diagnostics, user documents and modified drafts use the regular compiler. Timeouts, damaged files or mismatches fall back to the source without uploading drafts.

`LocalPreview` opts into progressive mounting. The outline sends `rmd:reveal` before measuring a destination. Offline export uses the full document. Report `precompiledMs`, source `compileMs` and Worker response to mount latency separately.

Run `npm run build` and then `node scripts/verify-progressive.mjs dist`. Set `PLAYWRIGHT_CHANNEL=msedge` for Edge, `ROUNDS=5` for five runs per viewport, and `CHECK_EXPORT=1` to verify long offline exports. To compare a preserved earlier build, pass its output directory followed by `--baseline`. The probe reports milliseconds from the Worker result to the first DOM commit (`first`) and to all roots mounted (`end`). The next animation callback (`frame`) is not a paint measurement.
