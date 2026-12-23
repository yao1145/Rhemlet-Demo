// Production acceptance, not a timing benchmark. Vary packet arrival and real
// keystrokes across the native-to-rich handoff. Check final persisted source,
// not just the visible/virtualized editor or whether a printable key fired.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { chromium, expect } from '@playwright/test';

const server=await preview({configFile:false,root:process.cwd(),
  build:{outDir:resolve(process.env.DEMO_DIST||'dist')}, preview:{host:'127.0.0.1',port:0}});
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE||undefined});
const settings=[0,40,253,392,421,450,490,532,591,748,968,1221];
const summarize=[];
try {
  for(let i=0;i<settings.length;i++) {
    const p=await browser.newPage({viewport:i%2?{width:390,height:844}:{width:1440,height:1000}});
    let release;
    const hold=new Promise(r=>release=r);
    try {
      const errors=[]; p.on('pageerror',e=>errors.push(e.message));
      await p.addInitScript(()=>{
        window.__handoffTarget=null;
        document.addEventListener('keydown',e=>{
          if(e.key==='X'||e.key==='x') window.__handoffTarget=
            e.target instanceof HTMLTextAreaElement?'native':e.target.closest?.('.cm-content')?'CodeMirror':'other';
        },true);
      });
      await p.route(/\/(?:workbench-editor|ReactiveMarkdownCodeEditor)-[^/]+\.js$/,async r=>{await hold;await r.continue().catch(()=>{});});
      await p.goto('http://127.0.0.1:'+server.httpServer.address().port+'/?intro=0',{waitUntil:'commit'});
      await p.locator('[data-editor-view-option=edit]:visible,[data-mobile-view-option=edit]:visible').first().click();
      const native=p.locator('textarea[data-rmd-native-editor]');
      await expect(native).toBeEditable();
      const data=await native.evaluate((e,n)=>{
        const marker=e.value.indexOf('Connect inputs');
        const start=n%3===0?e.value.length:marker, end=n%3===1?start+7:start;
        e.focus();e.setSelectionRange(start,end);
        return {value:e.value,start,end,connected:e.isConnected,focused:document.activeElement===e};
      }, i);
      assert(data.connected&&data.focused&&data.start>=0,'selection applied to actual focused field');
      release();
      await p.waitForTimeout(settings[i]);
      await p.keyboard.type('X');
      const expected=data.value.slice(0,data.start)+'X'+data.value.slice(data.end);
      const cm=p.locator('.cm-content[contenteditable=true]');
      await expect(cm).toBeFocused({timeout:16000});
      await p.waitForFunction(s=>localStorage.getItem('reactive-md:local:source:en:welcome')===s,expected,{timeout:5000});
      await p.keyboard.press('Control+z');
      await p.waitForFunction(s=>localStorage.getItem('reactive-md:local:source:en:welcome')===s,data.value,{timeout:5000});
      await p.keyboard.press('Control+Shift+z');
      await p.waitForFunction(s=>localStorage.getItem('reactive-md:local:source:en:welcome')===s,expected,{timeout:5000});
      summarize.push({jitter:settings[i],size:i%2?'mobile':'desktop',key:await p.evaluate(()=>window.__handoffTarget)});
      assert.deepEqual(errors,[]);
    }finally{release();await p.close();}
  }
  assert(summarize.some(x=>x.key==='native')&&summarize.some(x=>x.key==='CodeMirror'),
    'test must exercise both sides of the actual handoff');
  console.log('Verified exact starts/ends, selected text, caret-only transfer, persistence, undo/redo:',JSON.stringify(summarize));
}finally{await browser.close();await server.close();}
