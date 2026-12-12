import {setTimeout as wait} from 'node:timers/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {copyFile} from 'node:fs/promises';
import {createReadStream,createWriteStream,readFileSync,existsSync,lstatSync,mkdirSync,realpathSync,statfsSync,statSync,renameSync,writeFileSync,rmSync} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {Readable,Transform} from 'node:stream';
import {Fault} from '../storage';
import {resourceDir} from './inventory';
type File={name:string;bytes:number;sha256?:string;gitBlob?:string;url?:string};
export type Publisher={repo:string;revision:string;gated:boolean;license:string|null;bytes:number;files:File[];visionPair?:{model:string;projector:string}};
export const publishers=():Record<string,Publisher>=>JSON.parse(readFileSync(path.join(resourceDir(),'recipes/publishers.json'),'utf8'));
export async function verifyFile(name:string,f:File,signal?:AbortSignal){
 if(!existsSync(name)||!lstatSync(name).isFile()||statSync(name).size!==f.bytes)return false;
 const h=createHash(f.sha256?'sha256':'sha1');if(!f.sha256)h.update('blob '+f.bytes+'\0');
 for await(const chunk of createReadStream(name,{signal}))h.update(chunk);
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
export async function acquire(p:Publisher,storageRoot:string,progress:(file:string,received:number)=>void,signal:AbortSignal,credential?:string,
 options:{copies?:Map<string,string>;repair?:boolean}={}){
 if(!path.isAbsolute(storageRoot)||!statSync(storageRoot).isDirectory())throw Error('Select an existing model storage folder.');
 const root=realpathSync(storageRoot),key=p.repo.replaceAll('/','--')+'-'+p.revision.slice(0,12);
 const target=inside(root,key),stage=inside(root,key+'.partial');
 if(inFlight.has(target))throw new Fault('INSTALL_BUSY','An install is already in progress.',409);
 inFlight.add(target);
 try{
  const repairs=new Set<string>();
  if(existsSync(target)){
   for(const f of p.files){
     signal.throwIfAborted();progress('Checking '+f.name,0);
     const file=inside(target,f.name);
     if(await verifyFile(file,f,signal))continue;
     if(!options.repair)throw new Fault('MANIFEST_MISMATCH','Existing model differs from publisher manifest: '+f.name+'. Choose Fix everything in Quick install.');
     if(existsSync(file)&&!lstatSync(file).isFile())throw Error('Choose a physical model file for '+f.name);
     repairs.add(f.name);
   }
   if(!repairs.size)return target;
  }
  mkdirSync(stage,{recursive:true,mode:0o700});const disk=statfsSync(stage);
  const allocated=p.files.reduce((sum,f)=>{if(repairs.size&&!repairs.has(f.name))return sum+f.bytes;const file=inside(stage,f.name);const part=inside(stage,f.name+'.part');return sum+Math.min(f.bytes,existsSync(file)?statSync(file).size:existsSync(part)?statSync(part).size:0)},0);
  if(p.bytes-allocated+128*2**20>disk.bavail*disk.bsize)throw new Fault('DISK_UNAVAILABLE','Insufficient free space on the selected model volume.');
  let complete=0;
  for(const f of p.files){
   if(repairs.size&&!repairs.has(f.name)){complete+=f.bytes;continue}
   signal.throwIfAborted();const final=inside(stage,f.name);mkdirSync(path.dirname(final),{recursive:true,mode:0o700});
   if(await verifyFile(final,f,signal)){complete+=f.bytes;continue}
   const part=inside(stage,f.name+'.part');
   const local=options.copies?.get(f.name);
   if(local && !existsSync(part)){
     progress('Checking local copy · '+f.name,complete);
     const tmp=inside(stage,'.copy-'+randomUUID());
     try{
       if(lstatSync(local,{throwIfNoEntry:false})?.isFile()){
         await copyFile(local,tmp);
         if(await verifyFile(tmp,f,signal)){
           signal.throwIfAborted();
           renameSync(tmp,final);complete+=f.bytes;progress('Reused '+f.name,complete);continue;
         }
       }
     }finally{rmSync(tmp,{force:true})}
     progress('Local file did not match · downloading '+f.name,complete);
   }
   for(let attempt=0; ;attempt++){
    signal.throwIfAborted();
    let offset=existsSync(part)?statSync(part).size:0;
    if(offset===f.bytes&&await verifyFile(part,f,signal))break;
    if(offset>=f.bytes)offset=0;
    const source=f.url??'https://huggingface.co/'+p.repo+'/resolve/'+p.revision+'/'+f.name.split('/').map(encodeURIComponent).join('/');
    const token=p.gated&&!f.url?(credential??process.env.WB_CATALOG_TOKEN):undefined;
    try{
     const res=await fetch(source,{headers:{...(offset?{Range:'bytes='+offset+'-'}:{}),...(token?{Authorization:'Bearer '+token}:{})},signal});
     if(p.gated&&[401,403].includes(res.status))throw new Fault('PUBLISHER_ACCESS','Check publisher approval and read-token access for '+p.repo+'.',403);
     if(!res.ok||!res.body)throw new Fault('DOWNLOAD_FAILED',f.name+' returned HTTP '+res.status,res.status);
     if(res.status===206){if(!res.headers.get('content-range')?.startsWith('bytes '+offset+'-'))throw Error('Invalid resume range.')}
     else offset=0;
     let bytes=offset,last=0;
     const count=new Transform({transform(chunk,_enc,next){bytes+=chunk.length;if(bytes>f.bytes)return next(Error('Download exceeds manifest size.'));if(Date.now()-last>500){progress(f.name,complete+bytes);last=Date.now()}next(null,chunk)}});
     await pipeline(Readable.fromWeb(res.body as any),count,createWriteStream(part,{flags:offset?'a':'w',mode:0o600}),{signal});
     if(!await verifyFile(part,f,signal)){rmSync(part,{force:true});throw new Fault('CHECKSUM_MISMATCH','Publisher checksum failed for '+f.name)}
     break;
    }catch(e){
     signal.throwIfAborted();
     const transient=e instanceof TypeError || (e instanceof Fault && (e.statusCode>=500||e.statusCode===429));
     if(!transient||attempt>=5)throw e;
     progress('Reconnecting · '+f.name,complete+(statSync(part,{throwIfNoEntry:false})?.size??0));
     await wait(750*2**attempt,undefined,{signal});
    }
   }
   renameSync(part,final);complete+=f.bytes;progress(f.name,complete);
  }
  if(repairs.size){
    // Replace only failed, manifest-owned files, after every replacement verified.
    // Preserve existing data and never move the whole folder or unrelated files.
    for(const name of repairs){
      signal.throwIfAborted();
      const dest=inside(target,name),backup=dest+'.replaced-'+randomUUID();
      mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});
      if(existsSync(dest))renameSync(dest,backup);
      try{renameSync(inside(stage,name),dest)}
      catch(e){if(existsSync(backup))renameSync(backup,dest);throw e}
    }
    return target;
  }
  writeFileSync(inside(stage,'workbench-manifest.json'),JSON.stringify(p,null,2),{mode:0o600});
  renameSync(stage,target);return target;
 }finally{inFlight.delete(target)}
}
