// Raw/Gzip6/Brotli6 for the initial page and both compile Workers, measured
// separately. Follow real static ESM imports even when modulepreload changes.
// This measures shipped bytes, not browser timings, private source, RUM or INP.
import { readFile, readdir } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants as zlib, gzipSync } from 'node:zlib';
import { parse as html } from 'parse5';
import { init, parse as esm } from 'es-module-lexer';
await init;
const baseURL=new URL('https://artifact.invalid/');
const br={params:{[zlib.BROTLI_PARAM_QUALITY]:6}};
const size=data=>({raw:data.byteLength,gzip6:gzipSync(data,{level:6}).byteLength,br6:brotliCompressSync(data,br).byteLength});
const sum=items=>Object.fromEntries(['files','raw','gzip6','br6'].map(k=>[k,k==='files'?items.length:items.reduce((s,x)=>s+x[k],0)]));
const fullService=/^(?:(?:rmd|rhm)-(?:math|html|highlight)-|standard-views-|default-preset-)/;
const sha=b=>createHash('sha256').update(b).digest('hex');

export async function reportBrowserEntry(dir, {ownershipDir=resolve('artifacts/browser-budgets')}={}) {
  const root=resolve(dir),page=await readFile(resolve(root,'index.html')),indexHash=sha(page);
  let ownership;
  try {ownership=JSON.parse(await readFile(resolve(ownershipDir,indexHash+'.json'),'utf8'));}
  catch (error) {if(error.code!=='ENOENT') throw error;}
  if(ownership && ownership.indexHash!==indexHash)throw Error('Artifact sidecar did not match the HTML digest.');
  const publicBase=new URL(ownership?.base||'/',baseURL);
  const sources=[],styles=new Set(),external=new Set();
  const local=(href,parent=publicBase)=>{
    const u=new URL(href,parent);
    if(u.origin!==publicBase.origin){external.add(u.origin);return;}
    const name=decodeURIComponent(u.pathname);
    const sub=name.startsWith(publicBase.pathname)?name.slice(publicBase.pathname.length):name.replace(/^\/+/, '');
    const out=resolve(root,sub),r=relative(root,out);
    if(!r || r==='..'||r.startsWith('../')||r.startsWith('..\\')||isAbsolute(r))throw Error('Unknown asset path: '+href);
    return r.replaceAll('\\','/');
  };
  function scan(node) {
    const a=Object.fromEntries((node.attrs||[]).map(({name,value})=>[name,value]));
    const rel=(a.rel||'').toLowerCase().split(/\s+/);
    if(node.tagName==='script'&&a.type==='module'){
      if(a.src){const f=local(a.src);if(f)sources.push(f);}
      else {
        const source=(node.childNodes||[]).map(child=>child.value||'').join('');
        for(const exp of esm(source)[0])if(exp.d===-1 && exp.n){
          if(!/^(?:[./]|[a-z]+:)/i.test(exp.n))external.add('unresolved bare import: '+exp.n);
          else {const f=local(exp.n);if(f)sources.push(f);}
        }
      }
    }
    if(node.tagName==='link'&&a.href){
      if(rel.includes('modulepreload')){const f=local(a.href);if(f)sources.push(f);}
      if(rel.includes('stylesheet')&&!rel.includes('alternate')&&!('disabled' in a)){const f=local(a.href);if(f)styles.add(f);}
    }
    for(const child of node.childNodes||[])scan(child);
  }
  scan(html(page.toString('utf8')));
  if(!sources.length)throw Error('No module entry or modulepreload found.');
  const records=new Map();
  async function asset(file) {
    let record=records.get(file);
    if(!record){const buf=await readFile(resolve(root,file));record={file,...size(buf),text:buf.toString('utf8')};records.set(file,record);}
    return record;
  }
  async function closure(seeds,css) {
    const graph=new Map(),stack=[...seeds];
    while(stack.length){
      const file=stack.pop();if(graph.has(file))continue;
      const item=await asset(file);graph.set(file,item);
      if(css)for(const s of ownership?.chunks?.[file]?.stylesheets||[]) css.add(s);
      const parent=new URL(file,publicBase);
      for(const exp of esm(item.text)[0]){
        if(exp.d!==-1)continue; // dynamic import/import.meta are not initial requests
        if(!exp.n)throw Error('Missing static specifier in '+file);
        if(!/^(?:[./]|[a-z]+:)/i.test(exp.n)){external.add('unresolved bare import: '+exp.n);continue;}
        const peer=local(exp.n,parent);if(peer&&!graph.has(peer))stack.push(peer);
      }
    }
    return [...graph.values()];
  }
  const js=await closure(sources,styles),css=await Promise.all([...styles].map(asset));
  // Vite emits autonomous Worker entrypoints as assets of a separate build.
  // Missing or ambiguous names must fail instead of dropping them from budgets.
  const emitted=(await readdir(resolve(root,'assets'))).filter(x=>x.endsWith('.js'));
  const workers={};
  for(const [kind,re] of [['v3',/^local-compile-worker-v3-[\w-]+\.js$/],['v2',/^local-compile-worker-(?!v3-)[\w-]+\.js$/]]) {
    const entries=emitted.filter(name=>re.test(name));
    if(entries.length!==1)throw Error('Expected one '+kind+' Worker entry; found '+entries.length);
    const parts=await closure(['assets/'+entries[0]]);workers[kind]={...sum(parts),entry:entries[0]};
  }
  const eagerServiceSources=Object.fromEntries(js.flatMap(({file})=>{
    const heavy=ownership?.chunks[file]?.compiled.filter(n=>fullService.test(n))||[];
    return heavy.length?[[file,heavy]]:[];
  }));
  const allModules=Object.values(ownership?.chunks||{}).flatMap(x=>x.compiled);
  const optionalOwners=Object.fromEntries(['math','html','highlight'].map(capability=>[
    capability,allModules.some(name=>name.startsWith('rmd-'+capability+'-')||name.startsWith('rhm-'+capability+'-')),
  ]));
  const htmlBytes=size(page),j=sum(js),c=sum(css);
  return {indexSha256:indexHash,withOwnership:Boolean(ownership),html:htmlBytes,js:j,css:c,workers,
    totalPageBr6:htmlBytes.br6+j.br6+c.br6,external:[...external].sort(),eagerServiceSources,optionalOwners,
    largest:js.concat(css).sort((a,b)=>b.br6-a.br6).slice(0,8).map(({text,...row})=>row)};
}
async function run() {
const args=process.argv.slice(2),check=args.includes('--check');
const [candidate='dist',reference]=args.filter(k=>k!=='--check');
const result=await reportBrowserEntry(candidate);
if(reference){const a=await reportBrowserEntry(reference);console.log(JSON.stringify({baseline:a,candidate:result,
  deltaBr6:{html:result.html.br6-a.html.br6,js:result.js.br6-a.js.br6,css:result.css.br6-a.css.br6,
    workerV3:result.workers.v3.br6-a.workers.v3.br6,workerV2:result.workers.v2.br6-a.workers.v2.br6}},null,2));}
else console.log(JSON.stringify(result,null,2));
if(check){
  const budget=JSON.parse(await readFile(new URL('./browser-entry-budgets.json',import.meta.url),'utf8'));
  assertWithinBudgets(result,budget);
}

}

export function assertWithinBudgets(result,budget) {
  if(!result.withOwnership)throw Error('Missing exact-build ownership; build the production site before checking.');
  // Empty/renamed module attribution must not silently pass a service gate.
  for(const [name,present] of Object.entries(result.optionalOwners)){
    if(!present)throw Error('Cannot identify shipped Standard '+name+' service; verify ownership before rebaselining.');
  }
  if(result.external.length)throw Error('The startup graph has unmeasured external/bare resources.');
  if(Object.keys(result.eagerServiceSources).length)throw Error('Optional Standard services re-entered initial page: '+JSON.stringify(result.eagerServiceSources));
  for(const field of ['html','js','css','workerV2','workerV3']){
    const group=field==='workerV2'?result.workers.v2:field==='workerV3'?result.workers.v3:result[field];
    for(const [kind,limit] of Object.entries(budget.limits[field])) {
      if(!Number.isFinite(group[kind])||!Number.isFinite(limit)||group[kind]>limit)throw Error(field+'.'+kind+' '+group[kind]+' > '+limit+' (see measured checkpoint in browser-entry-budgets.json)');
    }
  }
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1]))await run();
