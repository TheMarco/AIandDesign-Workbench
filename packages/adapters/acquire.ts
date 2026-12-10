import path from 'node:path';
import {createHash} from 'node:crypto';
import {createReadStream,createWriteStream,readFileSync,existsSync,lstatSync,mkdirSync,realpathSync,statfsSync,statSync,renameSync,writeFileSync,rmSync} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {Readable,Transform} from 'node:stream';
import {Fault} from '../storage';
import {resourceDir} from './inventory';
type File={name:string;bytes:number;sha256?:string;gitBlob?:string};
export type Publisher={repo:string;revision:string;gated:boolean;license:string|null;bytes:number;files:File[]};
export const publishers=():Record<string,Publisher>=>JSON.parse(readFileSync(path.join(resourceDir(),'recipes/publishers.json'),'utf8'));
export async function verifyFile(name:string,f:File){
 if(!existsSync(name)||!lstatSync(name).isFile()||statSync(name).size!==f.bytes)return false;
 const h=createHash(f.sha256?'sha256':'sha1');if(!f.sha256)h.update('blob '+f.bytes+'\0');
 for await(const chunk of createReadStream(name))h.update(chunk);
 return h.digest('hex')===(f.sha256||f.gitBlob);
}
function inside(root:string,rel:string){
 const parts=rel.split('/');if(parts.some(p=>!p||p==='.'||p==='..'||p.includes('\\')))throw Error('Invalid manifest path.');
 let out=root;for(const p of parts){out=path.join(out,p);if(lstatSync(out,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('Symlink in managed acquisition directory.')}return out;
}
export async function verifyPublisher(dir:string,p:Publisher){
 for(const f of p.files)if(!await verifyFile(inside(dir,f.name),f))throw new Fault('PIPELINE_INCOMPLETE','Missing or changed component for '+p.repo+': '+f.name);
}
const inFlight=new Set<string>();
export async function acquire(p:Publisher,storageRoot:string,progress:(file:string,received:number)=>void,signal:AbortSignal){
 if(!path.isAbsolute(storageRoot)||!statSync(storageRoot).isDirectory())throw Error('Select an existing model storage folder.');
 const root=realpathSync(storageRoot),key=p.repo.replaceAll('/','--')+'-'+p.revision.slice(0,12);
 const target=inside(root,key),stage=inside(root,key+'.partial');
 if(inFlight.has(target))throw new Fault('INSTALL_BUSY','An install is already in progress.',409);
 inFlight.add(target);
 try{
  if(existsSync(target)){
   for(const f of p.files)if(!await verifyFile(inside(target,f.name),f))throw new Fault('MANIFEST_MISMATCH','Existing model differs from publisher manifest: '+f.name);
   return target;
  }
  mkdirSync(stage,{recursive:true,mode:0o700});const disk=statfsSync(stage);
  const allocated=p.files.reduce((sum,f)=>{const file=inside(stage,f.name);return sum+(existsSync(file)?statSync(file).size:0)},0);
  if(p.bytes-allocated+128*2**20>disk.bavail*disk.bsize)throw new Fault('DISK_UNAVAILABLE','Insufficient free space on the selected model volume.');
  let complete=0;
  for(const f of p.files){
   signal.throwIfAborted();const final=inside(stage,f.name);mkdirSync(path.dirname(final),{recursive:true,mode:0o700});
   if(await verifyFile(final,f)){complete+=f.bytes;continue}
   const part=inside(stage,f.name+'.part');let offset=existsSync(part)?statSync(part).size:0;
   if(offset===f.bytes && await verifyFile(part,f)){renameSync(part,final);complete+=f.bytes;continue}
   if(offset>=f.bytes)offset=0;
   const source='https://huggingface.co/'+p.repo+'/resolve/'+p.revision+'/'+f.name.split('/').map(encodeURIComponent).join('/');
   const token=p.gated?process.env.WB_CATALOG_TOKEN:undefined;
   const res=await fetch(source,{headers:{...(offset?{Range:'bytes='+offset+'-'}:{}),...(token?{Authorization:'Bearer '+token}:{})},signal});
   if(!res.ok||!res.body)throw new Fault('DOWNLOAD_FAILED',f.name+' returned HTTP '+res.status+(p.gated?'. This model requires publisher access.':''));
   if(res.status===206){if(!res.headers.get('content-range')?.startsWith('bytes '+offset+'-'))throw Error('Invalid resume range.')}
   else offset=0;
   let bytes=offset,last=0;
   const count=new Transform({transform(chunk,_enc,next){bytes+=chunk.length;if(bytes>f.bytes)return next(Error('Download exceeds manifest size.'));if(Date.now()-last>500){progress(f.name,complete+bytes);last=Date.now()}next(null,chunk)}});
   await pipeline(Readable.fromWeb(res.body as any),count,createWriteStream(part,{flags:offset?'a':'w',mode:0o600}),{signal});
   if(!await verifyFile(part,f)){rmSync(part,{force:true});throw new Fault('CHECKSUM_MISMATCH','Publisher checksum failed for '+f.name);}
   renameSync(part,final);complete+=f.bytes;progress(f.name,complete);
  }
  writeFileSync(path.join(stage,'workbench-manifest.json'),JSON.stringify(p,null,2),{mode:0o600});
  renameSync(stage,target);return target;
 }finally{inFlight.delete(target)}
}
