import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Publisher } from './acquire';

export type LocalCopies = Map<string, Map<string,string>>;
function directories(root:string, max=64) {
  try {
    return readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory() && !d.name.startsWith('.'))
      .slice(0,max).map(d=>path.join(root,d.name));
  } catch { return []; }
}

// Inspect names and sizes in known model locations only. No user file or path is
// sent off the Mac. Acquisition checks the copied bytes against the pinned hash.
export function discoverCopies(parts:Publisher[], library:string, roots:string[], home=os.homedir()):LocalCopies {
  const found:LocalCopies=new Map();
  const localRoots=new Set([...roots,path.join(home,'Models'),path.join(home,'Models/AIandDesign-Workbench')]);
  const lm=[path.join(home,'.lmstudio/models'),path.join(home,'.cache/lm-studio/models')];
  const ggufRoots = lm.flatMap(r=>directories(r).flatMap(d=>directories(d)));
  const hubs = [path.join(home,'.cache/huggingface/hub'),path.join(library,'.workbench-cache/huggingface/hub')];
  if(process.env.HF_HOME)hubs.push(path.join(process.env.HF_HOME,'hub'));
  if(process.env.HF_HUB_CACHE)hubs.push(process.env.HF_HUB_CACHE);
  const physical=(dir:string)=>{try{return realpathSync(dir)}catch{return ''}};
  const folders=[...localRoots].map(physical).filter(Boolean);
  const children = folders.flatMap(d=>directories(d,128)).filter(d=>!d.endsWith('.partial'));
  for(const p of new Map(parts.map(p=>[p.repo,p])).values()){
    const slug=p.repo.replaceAll('/','--');
    const key=slug+'-'+p.revision.slice(0,12);
    const dest=path.join(physical(library)||library,key);
    const files=new Map<string,string>();
    const candidates = new Set([...folders,...children.filter(f=>path.basename(f).toLowerCase().includes(p.repo.split('/').pop()!.toLowerCase()))]);
    if(p.files.some(f=>f.name.endsWith('.gguf')))for(const dir of ggufRoots)candidates.add(dir);
    const snapshots=hubs.flatMap(h=>directories(path.join(h,'models--'+slug,'snapshots'),12)).map(physical).filter(Boolean);
    for(const dir of [...snapshots,...candidates]){
      if(dir===dest || files.size===p.files.length)continue;
      const hf=snapshots.includes(dir);
      // Hugging Face snapshots use links to adjacent content-addressed blobs.
      const allowed = hf ? path.join(path.dirname(path.dirname(dir)),'blobs') : dir;
      for (const f of p.files){
        if(files.has(f.name) || (!f.sha256 && !f.gitBlob))continue;
        try {
          const file=path.join(dir,f.name);
          const stat=lstatSync(file,{throwIfNoEntry:false});
          if(!stat || (!hf && !stat.isFile()))continue;
          const src=realpathSync(file);
          if(!src.startsWith(dir+path.sep) && !src.startsWith(allowed+path.sep))continue;
          if(src.startsWith(dest+path.sep))continue;
          const s=statSync(src);
          if(s.isFile() && s.size===f.bytes)files.set(f.name,src);
        }catch{/* Ignore inaccessible or disconnected candidate folders. */}
      }
    }
    if(files.size)found.set(p.repo,files);
  }
  return found;
}
