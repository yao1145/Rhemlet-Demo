import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync,mkdtempSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { productionBuild } from './preview-evidence.mjs';

test('reads pre-rename package evidence and excludes old as well as new diagnostic builds',()=>{
  const root=mkdtempSync(join(tmpdir(),'rhemlet-evidence-')),dist=join(root,'dist');
  try {
    mkdirSync(dist);
    writeFileSync(join(root,'preview-build.json'),JSON.stringify({demo:'fixture'}));
    for(const names of [['reactive-md','reactive-md-editor'],['@rhemlet/engine','@rhemlet/editor']]){
      const packages={'':{dependencies:Object.fromEntries(names.map(n=>[n,'1.0.0']))}};
      for(const n of names)packages['node_modules/'+n]={version:'1.0.0',resolved:'https://registry.invalid/pkg.tgz',integrity:'sha512-fixture'};
      writeFileSync(join(root,'package-lock.json'),JSON.stringify({packages}));
      assert.deepEqual(Object.keys(productionBuild(dist,false).packages),names);
    }
    for(const name of ['__rmdPreviewProbe','__rmdP4Trace','__rhmPreviewProbe','__rhmP4Trace']){
      writeFileSync(join(dist,'probe.js'),'window.'+name+'=1;');
      assert.throws(()=>productionBuild(dist,false),/probe-enabled/);
      assert.deepEqual(productionBuild(dist,true).probes,['probe.js']);
    }
  } finally {rmSync(root,{recursive:true,force:true});}
});
