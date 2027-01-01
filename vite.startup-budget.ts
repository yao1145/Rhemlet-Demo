import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';

/** A CI-only sidecar outside dist: a hashed filename is not reliable evidence
 * that a heavy package did or did not get coalesced into the application's JS.
 * Record rendered library basenames, not local absolute paths or source. */
export function recordStartupOwnership(): Plugin {
  let config: ResolvedConfig;
  return {
    name:'demo-startup-ownership',apply:'build',enforce:'post',
    configResolved(value) { config=value; },
    async writeBundle(options, bundle) {
      // Multiple HTML entries can share the main chunk, so identify the actual page.
      if (!bundle['playground/index.html']) return;
      const buildRoot=resolve(config.root,options.dir||config.build.outDir);
      const indexHash=createHash('sha256').update(await readFile(resolve(buildRoot,'playground/index.html'))).digest('hex');
      const chunks: Record<string,{compiled:string[];stylesheets:string[]}>={};
      for (const item of Object.values(bundle)) {
        if (item.type!=='chunk') continue;
        // Zero-byte re-exports do not put the owning implementation on the path.
        const compiled=Object.entries(item.modules).filter(([id,module])=>
          module.renderedLength>0 && /\/@rhemlet\/engine\/dist-library\//.test(id.replaceAll('\\','/')),
        ).map(([id])=>basename(id.replaceAll('\\','/')).split('?')[0]).sort();
        const metadata=(item as typeof item & {viteMetadata?: {importedCss?: Set<string>}}).viteMetadata;
        chunks[item.fileName]={compiled,stylesheets:[...(metadata?.importedCss||[])].sort()};
      }
      const target=resolve(config.root,'artifacts','browser-budgets');
      await mkdir(target,{recursive:true});
      await writeFile(resolve(target,indexHash+'.json'),JSON.stringify({indexHash,base:config.base,chunks}));
    },
  };
}
