import {build as bundle} from 'esbuild';
import {build as web} from 'vite';
import {existsSync,mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
if(process.platform==='darwin'){
  mkdirSync('dist',{recursive:true});
  execFileSync('/usr/bin/clang',['-Os','-Wall','-Werror','packages/adapters/process-info.c','-o','dist/process-info']);
}
const services=['service','cli'].filter(name=>existsSync('apps/'+name+'/index.ts'));
for(const name of services) await bundle({entryPoints:['apps/'+name+'/index.ts'],outfile:'dist/'+name+'.cjs',platform:'node',format:'cjs',target:'node22',bundle:true,external:[],logLevel:'warning'});
await web({root:'apps/desktop',base:'./',build:{outDir:'../../dist/web',emptyOutDir:true}});
