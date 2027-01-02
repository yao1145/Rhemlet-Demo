import { expect } from '@playwright/test';
import { restoreWorkbenchExample, switchWorkbenchLanguage } from './workbench-ui.mjs';

function pathOf(url) {
  return (typeof url === 'string' ? new URL(url) : url).pathname;
}

function devFile(path) {
  return url => pathOf(url).endsWith(`/${path}`);
}

function builtAsset(name) {
  const base = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exclude = name === 'local-compile-worker' ? '(?!v3-)' : '';
  const pattern = new RegExp(`/assets/${base}-${exclude}[^/]+\\.js$`);
  return url => pattern.test(pathOf(url));
}

// Development serves source modules by path; the production build emits hashed
// chunks whose filenames drop the source directory.
function devOrBuilt(path, name) {
  const dev = devFile(path);
  const built = builtAsset(name);
  return url => dev(url) || built(url);
}

const STREAMING_SAMPLE = devOrBuilt('src/streaming/streaming-sample.tsx', 'streaming-sample');
const WORKBENCH_EDITOR = devOrBuilt('src/app/workbench-editor.ts', 'workbench-editor');
const DEVELOPER_TOOLS = devOrBuilt('src/developer/developer-tools.tsx', 'developer-tools');
const GAMES_SOURCE = devOrBuilt('src/content/games-source.ts', 'games-source');

function isContentSource(url) {
  const path = pathOf(url);
  return /\/content\/examples\/[^/]+\/[^/]+\/(?:en|zh)\.rmd$/.test(path)
    || /\/content\/guides\/user-guide\/(?:en|zh)\.md$/.test(path)
    || /\/assets\/(?:en|zh)(?:\.rmd)?-[^/]+\.js$/.test(path);
}

// Production guides and examples share the same language-hash filenames.
const CONTENT_MARKERS = [
  ['guide:en', 'Rhemlet beginner guide'],
  ['guide:zh', 'Rhemlet 新用户指南'],
  ['welcome:en', 'Welcome to <text size='],
  ['welcome:zh', '欢迎来到 <text size='],
  ['author:en', 'Author extensions & theme'],
  ['author:zh', '作者扩展与主题'],
  ['controls-and-layout:en', '# Controls & layout'],
  ['controls-and-layout:zh', '# 控件与版式'],
  ['classroom:en', 'Building a square wave from sine waves'],
  ['classroom:zh', '用正弦波拼出一个方波'],
];

function classifyContent(body) {
  return CONTENT_MARKERS.find(([, marker]) => body.includes(marker))?.[0] ?? null;
}

function createContentTracker(page) {
  const loaded = new Set();
  const urls = new Map();
  const unknown = [];
  const holds = new Map();
  const hold = key => {
    const entry = {
      seen: false,
      release: Promise.withResolvers(),
      done: Promise.withResolvers(),
    };
    holds.set(key, entry);
    return entry;
  };
  page.route(isContentSource, async route => {
    const response = await route.fetch();
    const body = await response.text();
    const key = classifyContent(body);
    if (key) {
      loaded.add(key);
      urls.set(key, route.request().url());
    } else {
      unknown.push(route.request().url());
    }
    const held = key ? holds.get(key) : undefined;
    if (held) {
      held.seen = true;
      await held.release.promise;
      holds.delete(key);
    }
    await route.fulfill({ response, body });
    held?.done.resolve();
  });
  return { loaded, urls, unknown, hold };
}

export async function verifyOnDemandContent(browser, baseURL) {
  const entry = new URL(baseURL);
  if (entry.pathname === '/') entry.pathname = '/playground/';
  entry.searchParams.set('intro', '0');
  const workerName = entry.searchParams.get('compiler') === 'v2' ? 'local-compile-worker' : 'local-compile-worker-v3';
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const requests = [];
  const compileWorkers = [];
  await page.addInitScript(() => {
    window.exampleCompiles = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.documentId?.startsWith('example:')) window.exampleCompiles.push(message.documentId);
      return post.call(this, message, ...args);
    };
  });
  const tracker = createContentTracker(page);
  const compileRequests = () => page.evaluate(() => window.exampleCompiles);
  const errors = [];
  page.on('request', request => requests.push(request.url()));
  const isCompileWorker = devOrBuilt('src/compilation/' + workerName + '.ts', workerName);
  page.on('worker', worker => {
    if (isCompileWorker(worker.url())) compileWorkers.push(worker);
  });
  page.on('pageerror', error => errors.push(error.message));
  const requested = matcher => requests.some(matcher);
  const nav = page.locator('.view-switch');
  const preview = page.locator('.preview-stage > .local-document');

  try {
    const welcomeHold = tracker.hold('welcome:en');
    try {
      await page.goto(entry.href, { waitUntil: 'domcontentloaded' });
      await expect.poll(() => welcomeHold.seen, {
        message: 'The first example source is requested on demand',
        timeout: 15_000,
      }).toBe(true);
      await expect.poll(() => compileWorkers.length, {
        message: 'The compile Worker starts while the first example is loading',
        timeout: 10_000,
      }).toBe(1);
    } finally {
      welcomeHold.release.resolve();
      if (welcomeHold.seen) await welcomeHold.done.promise;
    }
    await expect(preview.getByRole('heading', { name: 'Welcome to Rhemlet!' })).toBeVisible();
    expect(tracker.loaded.has('welcome:en')).toBe(true);
    expect(tracker.urls.has('welcome:en')).toBe(true);
    await expect(page.locator('#source-editor, .developer-tools')).toHaveCount(0);
    expect([...tracker.loaded]).toEqual(['welcome:en']);
    expect(tracker.unknown).toEqual([]);
    for (const [name, matcher] of [
      ['games source', GAMES_SOURCE],
      ['streaming sample', STREAMING_SAMPLE],
      ['workbench editor', WORKBENCH_EDITOR],
      ['developer tools', DEVELOPER_TOOLS],
    ]) {
      expect(requested(matcher), name).toBe(false);
    }

    // Hold one source request past another selection. Its response must never
    // replace or persist the active example's draft.
    const authorHold = tracker.hold('author:en');
    try {
      await page.getByText('Capabilities', { exact: true }).click();
      await page.locator('[data-tree-id="author"]').click();
      await expect.poll(() => authorHold.seen, {
        message: 'The author source request starts before another selection',
        timeout: 10_000,
      }).toBe(true);
      await page.locator('[data-tree-id="controls-and-layout"]').click();
      await expect(preview).toContainText('Controls & layout');
      authorHold.release.resolve();
      await authorHold.done.promise;
      await expect(preview).toContainText('Controls & layout');
      await page.waitForTimeout(550);
      expect(await page.evaluate(() => [
        localStorage.getItem('rhemlet:local:source:en:controls-and-layout'),
        localStorage.getItem('rhemlet:local:source:en:author'),
      ])).toEqual([null, null]);
      await expect(preview).toContainText('Controls & layout');
      expect(compileWorkers).toHaveLength(1);
    } finally {
      authorHold.release.resolve();
    }

    // Both results are already available. Changing documents must still
    // switch the preview and its interactive state even without a Worker job.
    const beforeSwitch = await compileRequests();
    expect(beforeSwitch).toContain('example:controls-and-layout:en');
    await page.getByText('Scenarios', { exact: true }).click();
    await page.locator('[data-tree-id="welcome"]').click();
    await expect(preview.getByRole('heading', { name: 'Welcome to Rhemlet!' })).toBeVisible();
    await page.locator('[data-tree-id="controls-and-layout"]').click();
    await expect(preview).toContainText('Controls & layout');
    expect(await compileRequests()).toEqual(beforeSwitch);

    // Entering a view plays the loading animation for exactly as long as its
    // resources take to arrive.
    const loading = page.locator('.view-loading');
    const guideHold = tracker.hold('guide:en');
    try {
      await nav.getByRole('button', { name: 'Docs' }).click();
      await expect.poll(() => guideHold.seen).toBe(true);
      await expect(loading).toBeVisible();
      await expect(loading).toContainText('Loading docs…');
    } finally {
      guideHold.release.resolve();
    }
    await expect(page.getByRole('heading', { name: 'Rhemlet beginner guide' })).toBeVisible();
    await expect(loading).toHaveCount(0);
    await nav.getByRole('button', { name: 'Playground' }).click();
    await expect(preview).toContainText('Controls & layout');
    expect(compileWorkers).toHaveLength(1);
    expect(await compileRequests()).toEqual(beforeSwitch);
    await nav.getByRole('button', { name: 'Docs' }).click();
    await expect(page.getByRole('heading', { name: 'Rhemlet beginner guide' })).toBeVisible();
    expect(tracker.loaded.has('guide:en')).toBe(true);
    expect(tracker.loaded.has('guide:zh')).toBe(false);
    await switchWorkbenchLanguage(page);
    await expect(page.getByRole('heading', { name: 'Rhemlet 新用户指南' })).toBeVisible();
    expect(tracker.loaded.has('guide:zh')).toBe(true);
    expect(tracker.loaded.has('controls-and-layout:zh')).toBe(false);

    const { promise: streamingGate, resolve: releaseStreaming } = Promise.withResolvers();
    await page.route(STREAMING_SAMPLE, async route => {
      await streamingGate;
      await route.continue();
    }, { times: 1 });
    await nav.getByRole('button', { name: '流式', exact: true }).click();
    await expect(loading).toBeVisible();
    await expect(loading).toContainText('正在加载流式示例…');
    releaseStreaming();
    await page.getByTestId('streaming-start').click();
    await expect(page.getByTestId('streaming-preview').locator('.local-document')).toBeVisible();
    await expect(loading).toHaveCount(0);
    expect(requested(STREAMING_SAMPLE)).toBe(true);
    await nav.getByRole('button', { name: 'Playground' }).click();
    await expect(preview).toContainText('控件与版式');
    expect(tracker.loaded.has('controls-and-layout:zh')).toBe(true);
    expect((await compileRequests()).at(-1)).toBe('example:controls-and-layout:zh');
    expect(tracker.unknown).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }

  const saved = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const savedTracker = createContentTracker(saved);
    await saved.addInitScript(() => {
      localStorage.setItem('rhemlet:local:source:welcome', '# Saved draft');
    });
    await saved.goto(entry.href);
    await expect(saved.getByRole('heading', { name: 'Saved draft' })).toBeVisible();
    expect(savedTracker.loaded.size).toBe(0);
    expect(savedTracker.unknown).toEqual([]);
    const welcomeHold = savedTracker.hold('welcome:en');
    try {
      await restoreWorkbenchExample(saved);
      await expect.poll(() => welcomeHold.seen, {
        message: 'Restoring the example requests its source',
        timeout: 15_000,
      }).toBe(true);
      const drafts = await saved.evaluate(() => [
        localStorage.getItem('rhemlet:local:source:welcome'),
        localStorage.getItem('rhemlet:local:source:en:welcome'),
      ]);
      expect(drafts).toEqual([null, null]);
    } finally {
      welcomeHold.release.resolve();
    }
    await welcomeHold.done.promise;
    await expect(saved.getByRole('heading', { name: 'Welcome to Rhemlet!' })).toBeVisible();
    expect(savedTracker.loaded.has('welcome:en')).toBe(true);
    expect(savedTracker.unknown).toEqual([]);
  } finally {
    await saved.close();
  }
}
