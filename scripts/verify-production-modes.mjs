// A readable static prefix is not a live document. Verify the actual bound
// control for each public compiler route, including the main-thread fallback.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { preview } from 'vite';
import { chromium, expect } from '@playwright/test';
import { isFullService, optionalService } from './compiled-services.mjs';
const dist=process.argv[2] || process.env.DEMO_DIST || 'dist';
const s=await preview({configFile:false,root:process.cwd(),build:{outDir:resolve(dist)},preview:{host:'127.0.0.1',port:0}});
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE});const port=s.httpServer.address().port;
try{
 // A private-shaped but synthetic, never-built document exercises the real
 // Worker path. Catch a dynamically fetched renderer too, not just a static
 // reimport: recording stops after the actual document and a quiet network.
 const html=await readFile(resolve(dist,'playground/index.html'));
 const hash=createHash('sha256').update(html).digest('hex');
 const owners=JSON.parse(await readFile(resolve('artifacts/browser-budgets',hash+'.json'),'utf8'));
 const p=await browser.newPage();
 try {
   const js=new Set(),errors=[];
   p.on('response',r=>{const file=new URL(r.url()).pathname;if(file.endsWith('.js'))js.add(file);});
   p.on('pageerror',e=>errors.push(e.message));
   // Seed a real pre-rename draft (only the old namespace) before the first paint.
   const source='# Plain ownership probe\n\nOrdinary prose.';
   await p.addInitScript(text=>localStorage.setItem('reactive-md:local:source:en:welcome',text),source);
   await p.goto('http://127.0.0.1:'+port+'/playground/?intro=0',{waitUntil:'commit'});
   const h1=p.locator('#root article.local-document:not([data-rhm-startup]) h1').first();
   await expect(h1).toHaveText('Plain ownership probe',{timeout:20000});await p.waitForLoadState('networkidle');
   assert.deepEqual(await p.evaluate(()=>['reactive-md','rhemlet'].map(prefix=>
     localStorage.getItem(prefix+':local:source:en:welcome'))),[source,source],'copy the old draft without deleting it');
   const publicPath=new URL(owners.base||'/',p.url()).pathname;
   for(const url of js){
     const file=url.startsWith(publicPath)?url.slice(publicPath.length):url.replace(/^\/+/, '');
     const sources=owners.chunks[file]?.compiled||[];
     const heavy=sources.filter(isFullService);
     assert.deepEqual(heavy,[],'unexpected renderer in actual plain-reader request: '+file);
   }
   assert([...js].some(n=>/local-compile-worker-v3-/.test(n)),'plain probe must compile in the real V3 Worker');
   assert.deepEqual(errors,[]);
   // Hold the *actual* optional math response and keep the cheap editor alive.
   // A real later edit must win, even after the older prepared Promise resolves.
   const mathFiles=new Set(Object.entries(owners.chunks).filter(([,owner])=>
     owner.compiled.some(x=>optionalService(x)==='math')).map(([name])=>new URL(name,new URL(owners.base||'/',p.url())).pathname));
   assert(mathFiles.size>0);
   let releaseMath,releaseRich,blocked=false;
   const mathHold=new Promise(done=>releaseMath=done),richHold=new Promise(done=>releaseRich=done);
   try{
     await p.route(/\/(?:workbench-editor|ReactiveMarkdownCodeEditor)-[^/]+\.js$/,async r=>{await richHold;await r.continue().catch(()=>{});});
     await p.route(u=>mathFiles.has(u.pathname),async r=>{blocked=true;await mathHold;await r.continue().catch(()=>{});});
     await p.locator('[data-editor-view-option="split"]:visible').click();
     const source=p.locator('textarea[data-rhm-native-editor]');
     await expect(source).toBeEditable();
     await p.evaluate(()=>{
       window.__olderTitlePublished=false;
       new MutationObserver(()=>{
         if(document.querySelector('#root article.local-document h1')?.textContent==='Older formula')
           window.__olderTitlePublished=true;
       }).observe(document.querySelector('#root'),{childList:true,subtree:true,characterData:true});
     });
     await source.fill('# Older formula\n\n$x^2$');
     await expect.poll(()=>blocked,{timeout:15000}).toBe(true);
     await expect(h1).toHaveText('Plain ownership probe');
     await source.fill('# Latest revision\n\nA newer piece of prose.');
     await expect(h1).toHaveText('Latest revision',{timeout:15000});
     releaseMath();
     // An actually rendered subsequent formula guarantees the capability has
     // finished evaluating, not just that our network interception has ended.
     await source.fill('# Current formula\n\n$x^2$');
     await expect(h1).toHaveText('Current formula',{timeout:15000});
     await expect(p.locator('#root article.local-document .katex').first()).toBeVisible();
     assert.equal(await p.evaluate(()=>window.__olderTitlePublished),false,'stale IR was published after it had been superseded');
     assert.deepEqual(errors,[]);
     console.log('Private plain probe: optional services absent; stale math load did not replace newer live edits.');
   }finally{releaseMath();releaseRich();}
 } finally {await p.close();}
 for(const mode of ['v3','v2','no-worker']){
  const p=await browser.newPage({viewport:{width:1440,height:1000}});const workers=[],errors=[];
  try {p.on('pageerror',e=>errors.push(e.message));p.on('worker',w=>workers.push(new URL(w.url()).pathname));
   if(mode==='no-worker')await p.addInitScript(()=>{Object.defineProperty(window,'Worker',{value:undefined,configurable:true});});
   await p.goto('http://127.0.0.1:'+port+'/playground/?example=controls-and-layout&intro=0'+(mode==='v2'?'&compiler=v2':''),{waitUntil:'commit'});
   const live=p.locator('#root article.local-document:not([data-rhm-startup])').first();
   await expect(live.locator('h1')).toHaveText('Controls & layout',{timeout:20000});
   const slider=live.getByRole('slider',{name:'Bench minutes needed',exact:true}).first();
   await expect(live.locator('p').filter({hasText:/about\s+30\s+minutes per item/}).first()).toBeVisible();
   await slider.focus();await slider.press('ArrowRight');
   await expect(live.locator('p').filter({hasText:/about\s+45\s+minutes per item/}).first()).toBeVisible();
   if(mode==='no-worker')assert.equal(workers.length,0);
   else assert(workers.some(n=>mode==='v3'?/local-compile-worker-v3-/.test(n):/local-compile-worker-(?!v3-)/.test(n)),'selected backend actually ran: '+JSON.stringify(workers));
   assert.deepEqual(errors,[]); console.log(mode,'actual published input 30→45; worker count',workers.length);
  } finally {await p.close();}
 }
}finally{await browser.close();await s.close();}
