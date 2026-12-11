import {lstatSync} from 'node:fs';
import path from 'node:path';
import type {Store} from '../storage';
import type {Publisher} from './acquire';

type Stamp={name:string;bytes:number;mtime:number;ctime:number;ino:number};
type Pair={repo:string;revision:string;projector:string;files:Stamp[]};
type Pairs=Record<string,Pair>;

function stamp(dir:string,name:string):Stamp|null{
 const s=lstatSync(path.join(dir,name),{throwIfNoEntry:false});
 return s?.isFile()?{name,bytes:s.size,mtime:s.mtimeMs,ctime:s.ctimeMs,ino:s.ino}:null;
}
// Called only after acquire/verifyPublisher has checked the pinned file hashes.
export function registerVerifiedProjector(store:Store,dir:string,p:Publisher){
 const pair=p.visionPair;if(!pair)return;
 const files=p.files.filter(f=>f.name.endsWith('.gguf')).map(f=>{
   const s=stamp(dir,f.name);
   if(!s||s.bytes!==f.bytes)throw Error('Vision component changed during setup: '+f.name);
   return s;
 });
 if(![pair.model,pair.projector].every(name=>files.some(f=>f.name===name)))throw Error('Incomplete publisher vision manifest.');
 const pairs=store.setting<Pairs>('gguf-vision-pairs',{});
 pairs[path.join(dir,pair.model)]={repo:p.repo,revision:p.revision,projector:pair.projector,files};
 store.set('gguf-vision-pairs',pairs);
}
export function verifiedProjector(store:Store,file:string){
 const pair=store.setting<Pairs>('gguf-vision-pairs',{})[file];
 if(!pair)return;
 const dir=path.dirname(file);
 if(!pair.files.every(f=>{
   const s=stamp(dir,f.name);return s?.bytes===f.bytes&&s.mtime===f.mtime&&s.ctime===f.ctime&&s.ino===f.ino;
 }))return;
 const projector=pair.files.find(f=>f.name===pair.projector)!;
 return {path:path.join(dir,projector.name),bytes:projector.bytes,revision:pair.revision};
}
