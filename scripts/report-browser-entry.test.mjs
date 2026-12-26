import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { reportBrowserEntry, assertWithinBudgets } from './report-browser-entry.mjs';
import { isFullService, optionalService } from './compiled-services.mjs';
test('identifies both generations of compiled service labels for browser and static gates',()=>{
  for(const prefix of ['rmd','rhm'])for(const kind of ['math','html','highlight']){
    const name=prefix+'-'+kind+'-hashed.js';
    assert.equal(optionalService(name),kind);assert(isFullService(name));
  }
  assert(isFullService('standard-views-abcd.js'));assert(!isFullService('rmd-runtime-deadbeef.js'));
});
test('follows static imports without preloads and keeps dynamic/Worker assets out of page totals',async()=>{
  const root=await mkdtemp(join(tmpdir(),'rhm-web-static-gate-'));
  try{
    await mkdir(join(root,'assets'));
    const rows={
      'index.html':'<script type="module" src="/assets/main.js"></script><link rel="modulepreload" href="/assets/main.js"><script type="module">import "./assets/inline.js"</script><link rel="stylesheet" href="/assets/style.css">',
      'assets/main.js':'import "./shared.js"; export const later=()=>import("./late.js");',
      'assets/shared.js':'export const shared=1;',
      'assets/inline.js':'import "./shared.js";',
      'assets/late.js':'export const late="not in page budget";',
      'assets/style.css':'article{display:block}',
      'assets/local-compile-worker-v3-fixture.js':'import "./late.js";',
      'assets/local-compile-worker-jsfixture.js':'export const fallback=true;',
    };
    for(const [name,value] of Object.entries(rows))await writeFile(join(root,name),value);
    const report=await reportBrowserEntry(root);
    assert.equal(report.js.files,3);
    assert.equal(report.js.raw,Buffer.byteLength(rows['assets/main.js']+rows['assets/shared.js']+rows['assets/inline.js']));
    assert.equal(report.workers.v3.files,2);assert.equal(report.workers.v2.files,1);assert.equal(report.css.files,1);
    assert.deepEqual(report.external,[]);assert.equal(report.withOwnership,false);
    assert.equal(report.totalPageBr6,report.html.br6+report.js.br6+report.css.br6);
    assert(report.workers.v3.gzip6>0&&report.js.gzip6>0);
    // Guard against a transitive math module folded into an innocently named
    // shared chunk; re-exporting it with another name must not evade the gate.
    const hash=createHash('sha256').update(rows['index.html']).digest('hex');
    const chunks={
      'assets/shared.js':{compiled:['rhm-math-hidden.js'],stylesheets:[]},
      'assets/late.js':{compiled:['rhm-html-test.js','rmd-highlight-test.js'],stylesheets:[]},
    };
    const ownershipDir=join(root,'ownership');await mkdir(ownershipDir);
    const sidecar=async()=>writeFile(join(ownershipDir,hash+'.json'),JSON.stringify({indexHash:hash,base:'/',chunks}));
    const budget={limits:{html:{},js:{},css:{},workerV2:{},workerV3:{}}};
    await sidecar();
    const bad=await reportBrowserEntry(root,{ownershipDir});
    assert.throws(()=>assertWithinBudgets(bad,budget),/re-entered initial page/);
    chunks['assets/late.js'].compiled.push(chunks['assets/shared.js'].compiled.pop());
    await sidecar();
    const good=await reportBrowserEntry(root,{ownershipDir});
    assert.doesNotThrow(()=>assertWithinBudgets(good,budget));
    assert.throws(()=>assertWithinBudgets(good,{limits:{...budget.limits,js:{br6:0}}}),/js.br6/);
    chunks['assets/late.js'].compiled=[];
    await sidecar();
    const missing=await reportBrowserEntry(root,{ownershipDir});
    assert.throws(()=>assertWithinBudgets(missing,budget),/Cannot identify shipped Standard/);
  }finally{await rm(root,{recursive:true,force:true});}
});
