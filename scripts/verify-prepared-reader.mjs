// Compare two already-built sites. RHM_FIXTURES (formerly RMD_FIXTURES) can point to a directory of
// *synthetic test fixtures* supplied by the caller, not the user's saved docs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { playgroundEntry } from './preview-host.mjs';
import { preview } from 'vite';
import { chromium,expect } from '@playwright/test';
import { fixtureDirectory, loadReaderFixtures, readerStoragePrefix } from './reader-fixtures.mjs';
if(!process.env.BASELINE_DIST||!process.env.DEMO_DIST)throw Error('Set BASELINE_DIST and DEMO_DIST');
const servers=[];
const fixtures=[
  {name:'direct-inputs',path:'/?example=controls-and-layout&intro=0',input:true,title:'Controls & layout'},
  {name:'saved-plain',source:'# Private test wording\n\nA synthetic document, not a built-in example.',title:'Private test wording'},
  {name:'saved-math-code',source:'# Mixed services\n\nInline $x^2$ and display math:\n\n$$\nx^2 + y^2 = z^2\n$$\n\n<div><em>Actual HTML</em></div>\n\n```js\nconst n = 1;\n```',title:'Mixed services'},
  {name:'saved-inputs',source:await readFile('content/examples/capabilities/controls-and-layout/en.rmd','utf8'),title:'Controls & layout',input:true},
];
fixtures.push(...await loadReaderFixtures(fixtureDirectory()));
const builds = await Promise.all([process.env.BASELINE_DIST, process.env.DEMO_DIST].map(async dist => ({
  dist, storagePrefix: readerStoragePrefix(await readFile(playgroundEntry(dist), 'utf8')),
})));
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE||undefined});
try{
  for(const {dist} of builds){
    servers.push(await preview({configFile:false,root:process.cwd(),build:{outDir:resolve(dist)},preview:{host:'127.0.0.1',port:0}}));
  }
  for(const f of fixtures){
    const profiles=[];
    for(let site=0;site<2;site++){
      const p=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
      try{
        p.on('pageerror',e=>errors.push(e.message));
        if(f.source!==undefined)await p.addInitScript(({key, source})=>localStorage.setItem(key, source),{
          key: builds[site].storagePrefix + ':local:source:en:welcome', source: f.source,
        });
        await p.goto('http://127.0.0.1:'+servers[site].httpServer.address().port+(f.path||'/?intro=0'),{waitUntil:'commit'});
        const doc=p.locator('#root article.local-document:not([data-rhm-startup]):not([data-rmd-startup])').first();
        await expect(doc.locator('h1').first()).toHaveText(f.title,{timeout:30000});
        await p.evaluate(()=>window.dispatchEvent(new Event('beforeprint')));
        for(const attr of ['data-rhm-progressive','data-rmd-progressive']){
          await expect(doc).not.toHaveAttribute(attr,'pending',{timeout:15000});
        }
        await p.waitForLoadState('networkidle');
        if(f.input){
          const slider=doc.getByRole('slider',{name:'Bench minutes needed',exact:true}).first();
          await slider.focus();await slider.press('ArrowRight');
          await expect(doc.locator('p').filter({hasText:/about\s+45\s+minutes per item/}).first()).toBeVisible();
        }
        const view=await doc.evaluate(el=>{
          const selectors=['h1','h2','h3','p','input','button','select','table','pre','code','.katex','.hljs','[class^=hljs-]','svg'];
          return { text:(el.textContent||'').replace(/\s+/g,' ').trim(),
            counts:Object.fromEntries(selectors.map(s=>[s,el.querySelectorAll(s).length])),
            styles:['h1','p','.katex','.hljs-keyword'].map(s=>{
              const hit=el.querySelector(s);if(!hit)return null;
              const css=getComputedStyle(hit);return [css.fontFamily,css.fontSize,css.color];
            }) };
        });
        profiles.push({textLength:view.text.length,textHash:createHash('sha256').update(view.text).digest('hex'),...view.counts,styles:view.styles,errors});
      }finally{await p.close();}
    }
    console.log(f.name,JSON.stringify(profiles));
    assert.deepEqual(profiles[1],profiles[0],f.name+' published DOM parity');
    assert.deepEqual(profiles[1].errors,[]);
  }
}finally{await browser.close();for(const s of servers)await s.close();}
