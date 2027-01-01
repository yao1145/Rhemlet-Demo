// npm run build first. With JS held, prove that a real document (not an intro,
// skeleton or raw markdown) is visible and that a private draft never leaks.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import { preview } from 'vite';
import { chromium, expect } from '@playwright/test';

const server = await preview({ configFile: false, root: process.cwd(),
  build: { outDir: resolve(process.env.DEMO_DIST || 'dist') }, preview: { host: '127.0.0.1', port: 0 } });
const port = server.httpServer.address().port;
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE || undefined });

async function frozen({ path = '/', storage = {}, viewport = { width: 1440, height: 1000 } } = {}) {
  const p = await browser.newPage({ viewport });
  await p.addInitScript(items => { for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v); }, storage);
  let release;
  const paused = new Promise(resolve => { release = resolve; });
  await p.route(/\/assets\/[^?]*\.js(?:\?|$)/, async r => {
    await paused;
    await r.continue().catch(() => {}); // probes without a snapshot can close while resources are paused
  });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.goto('http://127.0.0.1:' + port + '/playground' + path, { waitUntil: 'commit' });
  await p.locator('#root').waitFor({ state: 'attached' });
  return { p, release, errors };
}
const rect = e => {
  const r = e.getBoundingClientRect();
  const header = e.closest('.app-shell')?.querySelector('.masthead')?.getBoundingClientRect();
  const mobile = e.closest('.workbench')?.querySelector('.mobile-doc-bar')?.getBoundingClientRect();
  return { x:r.x, y:r.y, w:r.width, h:r.height, masthead:header?.height, mobile:mobile?.height };
};

try {
  for (const [language, viewport] of [
    ['en', { width:1440, height:1000 }], ['zh', { width:390, height:844 }],
  ]) {
    const {p, release, errors} = await frozen({ viewport, storage: { 'rhemlet:language': language,
      'rhemlet:theme': language === 'zh' ? 'dark' : 'light' } });
    const article = p.locator('#rhm-first-document article[data-rhm-startup]');
    await expect(article).toBeVisible();
    const title = language === 'zh' ? '欢迎来到 Rhemlet!' : 'Welcome to Rhemlet!';
    await expect(article.locator('h1')).toHaveText(title);
    const body = await article.innerText();
    assert(body.includes(language === 'zh' ? '轻巧便携' : 'Portable'));
    const before = await article.locator('h1').evaluate(rect);
    assert(!await p.locator('#root').innerText());
    await expect(p.locator('#intro-boot, .intro')).toHaveCount(0);
    // The illustrated welcome uses the site's sans and two serif faces. Math
    // fonts and other document-specific resources still load only on demand.
    const fonts = await p.evaluate(() => performance.getEntriesByType('resource')
      .map(r => new URL(r.name).pathname).filter(path => path.endsWith('.woff2')));
    for (const path of fonts) assert.match(path, /\/(?:dm-sans-latin-wght-normal|instrument-serif-latin-400-(?:normal|italic))-[\w-]+\.woff2$/);
    assert(fonts.length <= 3);
    release();
    const live = p.locator('#root .workbench article.local-document:not([data-rhm-startup])');
    await expect(live.locator('h1')).toHaveText(title);
    await expect(p.locator('#rhm-first-document, article[data-rhm-startup]')).toHaveCount(0);
    assert.equal((await live.innerText()).trim(), body.trim());
    const after = await live.locator('h1').evaluate(rect);
    console.log('Welcome handoff', language, JSON.stringify({ before, after }));
    // Hold enhancement on purpose: typing must already update the real source.
    let resume;
    const editorGate = new Promise(resolve => { resume = resolve; });
    await p.route(/\/(?:workbench-editor|ReactiveMarkdownCodeEditor)-[^/]+\.js$/, async r => {
      await editorGate; await r.continue().catch(() => {});
    });
    await p.locator('[data-editor-view-option="edit"]:visible, [data-mobile-view-option="edit"]:visible').first().click();
    const native = p.locator('[data-rhm-native-editor]');
    await expect(native).toBeEditable();
    await native.focus();
    await native.press('Control+End');
    await native.press('End');
    await native.press('Enter');
    await native.pressSequentially('Native editor preserved');
    const value = await native.inputValue();
    assert(value.includes('Native editor preserved'));
    await native.evaluate(e => {
      const start = e.value.indexOf('preserved');
      e.setSelectionRange(start, start + 'preserved'.length);
      e.dispatchEvent(new Event('select', { bubbles:true }));
    });
    await native.dispatchEvent('compositionstart');
    resume();
    await p.waitForResponse(r => /ReactiveMarkdownCodeEditor-.*\.js/.test(r.url()), { timeout: 2000 }).catch(() => {});
    await expect(native).toBeVisible();
    await native.dispatchEvent('compositionend');
    const rich = p.locator('.cm-content[contenteditable="true"]').first();
    await expect(rich).toBeVisible();
    await expect(rich).toContainText('Native editor preserved');
    await expect(rich).toBeFocused();
    assert.equal(await p.evaluate(() => getSelection()?.toString()), 'preserved');
    await rich.press('Control+z');
    await expect(rich).not.toContainText('Native editor preserved');
    await rich.press('Control+Shift+z');
    await expect(rich).toContainText('Native editor preserved');
    assert.deepEqual(errors, []);
    await p.close();
  }
  {
    const {p,release,errors} = await frozen({ path:'/?example=controls-and-layout&intro=0' });
    const reading = p.locator('#rhm-first-document [data-rhm-startup]');
    await expect(reading.locator('h1')).toHaveText('Controls & layout');
    const opening = await reading.locator('p').first().innerText();
    assert(opening.includes('Interactive form controls'));
    await expect(reading.locator('input,button,textarea,select')).toHaveCount(0);
    release();
    const live = p.locator('#root .local-document:not([data-rhm-startup])');
    await expect(live.locator('h1')).toHaveText('Controls & layout');
    await expect(live.locator('p').first()).toHaveText(opening);
    const name = live.getByRole('textbox', {name:'Visitor name'});
    await name.fill('First-paint regression');
    await expect(live.locator('.local-interpolation').filter({hasText:'First-paint regression'})).toBeVisible();
    assert.deepEqual(errors, []);
    await p.close();
  }
  {
    // Race: just move the caret using DOM APIs, without any select/input event.
    // A key immediately after the rich editor attaches must land at the end.
    const {p,release} = await frozen();
    release();
    const live = p.locator('#root .local-document:not([data-rhm-startup])');
    await expect(live).toBeVisible();
    let ready;
    const hold = new Promise(resolve => { ready=resolve; });
    await p.route(/\/(?:workbench-editor|ReactiveMarkdownCodeEditor)-[^/]+\.js$/, async r => {
      await hold; await r.continue().catch(() => {});
    });
    await p.locator('[data-editor-view-option=edit]:visible').first().click();
    const plain = p.locator('[data-rhm-native-editor]');
    await expect(plain).toBeVisible();
    await plain.evaluate(el => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
    ready();
    const rich = p.locator('.cm-content[contenteditable=true]');
    await expect(rich).toBeFocused();
    await p.keyboard.insertText('ZZ-end');
    assert((await rich.innerText()).trimEnd().endsWith('ZZ-end'));
    await p.close();
  }
  {
    const groups=await readdir('content/examples');
    let official;
    for(const group of groups){
      try { official=(await readFile('content/examples/'+group+'/welcome/en.rmd','utf8')).replace(/\r\n?/g,'\n');break; }
      catch { /* not this group */ }
    }
    assert(official);
    for(const [saved,expected] of [[official,true],[official+' ',false],['',false]]) {
      const {p,release}=await frozen({storage:{'rhemlet:local:source:en:welcome':saved}});
      if(expected) await expect(p.locator('#rhm-first-document article h1')).toHaveText('Welcome to Rhemlet!');
      else await expect(p.locator('[data-rhm-startup]')).toHaveCount(0);
      release();await p.close();
    }
  }
  for (const options of [
     {path:'/?intro=1'}, {path:'/?example=unknown'},
    {storage:{'rhemlet:local:source:en:welcome':'# my private draft'}},
    {storage:{'rhemlet:local:source:welcome':''}},
    {storage:{'rhemlet:documents:mode':'documents'}},
    {storage:{'rhemlet:selection':'unrecognised'}},
  ]) {
    const {p,release} = await frozen(options);
    await expect(p.locator('[data-rhm-startup]')).toHaveCount(0);
    release();
    if (options.storage?.['rhemlet:local:source:en:welcome']) {
      await expect(p.locator('#root .local-document h1')).toHaveText('my private draft');
    }
    await p.close();
  }
  {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(/\/splash-intro-[^/]+\.js$/, route => route.abort());
    await page.goto('http://127.0.0.1:' + port + '/playground/?intro=1');
    await expect(page.locator('html')).toHaveAttribute('data-intro', 'off');
    await expect(page.locator('#intro-boot')).toHaveCount(0);
    await expect(page.locator('#root article.local-document h1').first()).toBeVisible();
    assert.deepEqual(errors, []);
    await page.close();
  }
  {
    const page = await browser.newPage();
    const editor = /\/workbench-editor-[^/]+\.js$/;
    await page.route(editor, route => route.abort());
    await page.goto('http://127.0.0.1:' + port + '/playground/?intro=0');
    await page.locator('[data-editor-view-option=edit]:visible').first().click();
    const retry = page.getByRole('button', { name: 'Retry editor' });
    await expect(retry).toBeVisible();
    const plain = page.locator('[data-rhm-native-editor]');
    await plain.fill('Retry draft');
    await plain.evaluate(node => node.setSelectionRange(0, 5));
    await page.unroute(editor);
    await retry.click();
    const rich = page.locator('.cm-content[contenteditable=true]');
    await expect(rich).toBeFocused();
    await expect(retry).toHaveCount(0);
    await page.keyboard.insertText('Saved');
    await expect(rich).toHaveText('Saved draft');
    await page.close();
  }
  console.log('Bilingual startup, handoff, real editor, direct routes, preferences, draft isolation and chunk recovery OK');
} finally {
  await browser.close();
  await server.close();
}
