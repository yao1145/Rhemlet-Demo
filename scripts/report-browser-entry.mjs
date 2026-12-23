// Report bytes the built HTML explicitly asks a clean browser to load. This is
// not a timing metric: it intentionally excludes later JS, Worker imports,
// route data, TLS/headers, warming/reuse and interaction-triggered requests.
// Usage: npm run report:browser-entry -- dist [baseline-dist]
import { readFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { brotliCompressSync, constants as zlib } from 'node:zlib';
import { parse } from 'parse5';

const size = data => ({ raw:data.byteLength, br6:brotliCompressSync(data, {
  params:{ [zlib.BROTLI_PARAM_QUALITY]:6 },
}).byteLength });

async function report(dir) {
  const root=resolve(dir), page=await readFile(resolve(root,'index.html'));
  const local=new URL('https://artifact.invalid/index.html'), entries=new Map(), remote=[];
  function collect(node) {
    const attr=Object.fromEntries((node.attrs||[]).map(({name,value})=>[name,value]));
    const rel=(attr.rel||'').toLowerCase().split(/\s+/);
    const src=node.tagName==='script'&&attr.type==='module' ? attr.src
      :node.tagName==='link'&&'href' in attr&&
       (rel.includes('modulepreload') || rel.includes('stylesheet')&&!rel.includes('alternate')&& !('disabled' in attr))
       ? attr.href : undefined;
    if (src) {
      const url=new URL(src,local);
      if (url.origin!==local.origin) remote.push(src);
      else {
        const path=decodeURIComponent(url.pathname).replace(/^\/+/, '');
        const file=resolve(root,path), inside=relative(root,file);
        if (inside==='..'||inside.startsWith('../')||isAbsolute(inside)) throw new Error('Invalid asset path');
        entries.set(file,{ asset:path, kind:rel.includes('stylesheet')?'css':'js' });
      }
    }
    for(const child of node.childNodes||[]) collect(child);
    // Contents of <template> are inactive; don't count embedded source samples.
  }
  collect(parse(page.toString('utf8')));
  const assets=[];
  for(const [file,meta] of entries) assets.push({...meta,...size(await readFile(file))});
  const total=kind=>{
    const items=assets.filter(entry=>entry.kind===kind);
    return {files:items.length,raw:items.reduce((s,i)=>s+i.raw,0),br6:items.reduce((s,i)=>s+i.br6,0)};
  };
  const js=total('js'),css=total('css'),html=size(page);
  return {html,js,css,totalBr6:html.br6+js.br6+css.br6,external:[...new Set(remote)],
    largest:assets.sort((a,b)=>b.br6-a.br6).slice(0,8)};
}
const [candidate='dist',base]=process.argv.slice(2);
const result=await report(candidate);
if(base){
  const baseline=await report(base);
  console.log(JSON.stringify({baseline,candidate:result,differenceBr6:{
    html:result.html.br6-baseline.html.br6,js:result.js.br6-baseline.js.br6,
    css:result.css.br6-baseline.css.br6,total:result.totalBr6-baseline.totalBr6,
  }},null,2));
}else console.log(JSON.stringify(result,null,2));
