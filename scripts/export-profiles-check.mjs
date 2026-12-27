import { expect } from '@playwright/test';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { clickWorkbenchAction } from './workbench-ui.mjs';

// Offline is the default. Set RHEMLET_TEST_LIVE_CDN=1 to check actual CDN
// responses, or RHEMLET_TEST_KATEX_DIST to serve exact installed distribution
// bytes as the CDN in a deterministic browser run (including SRI and fonts).
export async function verifyExportProfiles({ browser, baseURL, artifacts, check }) {
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 960 } });
  try {
    const page = await context.newPage();
    const source = '# Orbital form\n\n$$ x^2 + y^2 $$\n\n<slider bind="n" label="Orbit" min="1" max="9" initial="3">\n\nOccupation: {{ n }}';
    await page.addInitScript(source => localStorage.setItem('rhemlet:local:source:en:classroom', source), source);
    const url = new URL(baseURL);
    url.searchParams.set('example', 'classroom');
    url.searchParams.set('intro', '0');
    await page.goto(url.href);
    await page.getByRole('slider', { name: 'Orbit', exact: true }).waitFor();
    await clickWorkbenchAction(page, 'Show source');
    const dialog = page.getByRole('dialog');
    const openDialog = async () => { await clickWorkbenchAction(page, /^Export/); await expect(dialog).toBeVisible(); };
    await openDialog();
    const full = dialog.getByRole('radio', { name: /^Full · offline/ });
    const slim = dialog.getByRole('radio', { name: /^Simplify · allow CDN/ });
    await expect(full).toBeChecked();
    const available = await slim.isEnabled();
    await check('HTML delivery stays off the PDF path and Full is the default', async () => {
      await dialog.getByRole('radio', { name: 'PDF', exact: true }).check();
      await expect(full).toHaveCount(0);
      await dialog.getByRole('radio', { name: /^Interactive HTML/ }).check();
      await expect(full).toBeChecked();
    });
    const directory = path.join(artifacts, 'export-profiles');
    await mkdir(directory, { recursive: true });
    const save = async (name, tab = page) => {
      const download = tab.waitForEvent('download');
      await tab.getByRole('dialog').getByRole('button', { name: 'Export HTML', exact: true }).click();
      const file = await download;
      const destination = path.join(directory, name);
      await file.saveAs(destination);
      return { url: pathToFileURL(destination).href, name: file.suggestedFilename() };
    };
    if (!available) {
      await check('a legacy installation cannot mislabel a full download as Simplify', async () => {
        await expect(slim).toBeDisabled();
        await expect(dialog).toContainText('The installed engine supports Full only.');
        await save('orbital-legacy.html');
      });
      return;
    }
    const offline = await save('orbital-full.html');
    await expect(dialog).toBeHidden();
    await openDialog();
    await slim.check();
    const simplify = await save('orbital-simplify.html');
    expect(simplify.name).toMatch(/-simplify\.html$/);
    await expect(dialog.locator('[data-export-delivery=simplify]')).toContainText('need a connection');
    await check('Full file preserves formula and working control with the network off', async () => {
      const file = await browser.newPage({ offline: true });
      try {
        const remote = [];
        file.on('request', r => { if (/^https?:/.test(r.url())) remote.push(r.url()); });
        await file.goto(offline.url);
        await expect(file.locator('.katex math')).toHaveCount(1);
        await expect(file.locator('[data-rhemlet-compile=precompiled]')).toHaveCount(1);
        await file.getByRole('slider', { name: 'Orbit' }).press('ArrowRight');
        await expect(file.locator('.local-document')).toContainText('Occupation: 4');
        await file.evaluate(() => document.fonts.ready.then(() => true));
        expect(remote).toEqual([]);
      } finally { await file.close(); }
    });

    const pinned = /^https:\/\/cdn\.jsdelivr\.net\/npm\/(?:katex@\d+\.\d+\.\d+\/dist\/(?:katex\.min\.css|fonts\/[\w-]+\.(?:woff2?|ttf))|@rhemlet\/engine@\d+\.\d+\.\d+\/dist-library\/rhemlet-(?:core|print)\.css)$/;
    const live = process.env.RHEMLET_TEST_LIVE_CDN === '1';
    const katexDir = process.env.RHEMLET_TEST_KATEX_DIST;
    const stylesAvailable = live || Boolean(katexDir);
    await check(stylesAvailable ? 'Simplify renders from pinned CDN styles and needs no remote JS'
      : 'Simplify preserves semantic markup and interaction even if the CDN is unavailable', async () => {
      const file = await browser.newPage();
      try {
        const external = [], unexpected = [], errors = [];
        file.on('pageerror', e => errors.push(e.message));
        await file.route(/^https?:/, async route => {
          const req = route.request(), url = req.url();
          external.push(url);
          if (!pinned.test(url) || req.method() !== 'GET' || !['stylesheet', 'font'].includes(req.resourceType())) {
            unexpected.push(url); return route.abort();
          }
          if (live) return route.continue();
          if (!katexDir) return route.abort();
          const filename = new URL(url).pathname;
          const local = filename.includes('/katex@') ? path.join(katexDir, filename.split('/dist/')[1])
            : path.join('node_modules/@rhemlet/engine/dist-library', path.basename(filename));
          const type = filename.endsWith('.css') ? 'text/css' : 'font/woff2';
          return route.fulfill({ status: 200, body: await readFile(local),
            headers: { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' } });
        });
        await file.goto(simplify.url);
        const links = file.locator('head link[rel=stylesheet]');
        expect(await links.count()).toBeGreaterThan(0);
        expect(await links.evaluateAll(nodes => nodes.every(n => n.integrity.startsWith('sha384-') && n.crossOrigin === 'anonymous'))).toBe(true);
        await expect(file.locator('head link[href*=katex]')).toHaveCount(1);
        await expect(file.locator('script[src]')).toHaveCount(0);
        await expect(file.locator('.katex math')).toHaveCount(1);
        await expect(file.locator('[data-rhemlet-compile=precompiled]')).toHaveCount(1);
        await file.getByRole('slider', { name: 'Orbit' }).press('ArrowRight');
        await expect(file.locator('.local-document')).toContainText('Occupation: 4');
        if (stylesAvailable) {
          await expect.poll(() => links.evaluateAll(nodes => nodes.every(n => n.sheet !== null))).toBe(true);
          await file.evaluate(() => document.fonts.ready.then(() => true));
          expect(await file.evaluate(() => [...document.fonts].some(f => f.family.includes('KaTeX') && f.status === 'loaded'))).toBe(true);
        }
        expect(external.some(url => url.includes('katex.min.css'))).toBe(true);
        expect(unexpected).toEqual([]);
        expect(errors).toEqual([]);
      } finally { await file.close(); }
    });
    await check('formula-only Simplify ships readable math without executable JavaScript', async () => {
      const math = await context.newPage();
      const formula = '# Static identity\n\n$$ x^2 + y^2 $$';
      await math.addInitScript(source => localStorage.setItem('rhemlet:local:source:en:classroom', source), formula);
      await math.goto(url.href);
      await expect(math.locator('.local-document')).toContainText('Static identity');
      await clickWorkbenchAction(math, 'Show source');
      await clickWorkbenchAction(math, /^Export/);
      const modal = math.getByRole('dialog');
      await modal.getByRole('radio', { name: /^Simplify · allow CDN/ }).check();
      const output = await save('formula-simplify.html', math);
      const reader = await browser.newPage({ offline: true, javaScriptEnabled: false });
      try {
        await reader.goto(output.url);
        await expect(reader.getByRole('heading', { name: 'Static identity' })).toBeVisible();
        await expect(reader.locator('.katex math')).toHaveCount(1);
        await expect(reader.locator('script')).toHaveCount(0);
        await expect(reader.locator('head link[href*=katex]')).toHaveCount(1);
      } finally { await reader.close(); await math.close(); }
    });
    await check('a custom host requested as Simplify identifies its offline fallback and preserves its interaction', async () => {
      const custom = await context.newPage();
      const pluginUrl = new URL(url);
      pluginUrl.searchParams.set('example', 'sci-fi-theme');
      await custom.goto(pluginUrl.href);
      await custom.getByRole('slider', { name: 'People', exact: true }).waitFor();
      await clickWorkbenchAction(custom, 'Show source');
      await clickWorkbenchAction(custom, /^Export/);
      const modal = custom.getByRole('dialog');
      await modal.getByRole('radio', { name: /^Simplify · allow CDN/ }).check();
      const output = await save('custom-fallback.html', custom);
      expect(output.name).not.toMatch(/-simplify\.html$/);
      await expect(modal.locator('[data-export-delivery=full]')).toContainText('full, offline HTML');
      const reader = await browser.newPage({ offline: true });
      try {
        await reader.goto(output.url);
        await expect(reader.locator('[data-rhemlet-compile=precompiled]')).toHaveCount(1);
        const slider = reader.getByRole('slider', { name: 'People', exact: true });
        const before = await slider.getAttribute('aria-valuenow');
        await slider.press('ArrowRight');
        await expect(slider).not.toHaveAttribute('aria-valuenow', before);
      } finally { await reader.close(); await custom.close(); }
    });
  } finally { await context.close(); }
}
