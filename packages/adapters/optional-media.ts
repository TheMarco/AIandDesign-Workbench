import os from 'node:os';
import path from 'node:path';
import {createReadStream, closeSync, openSync, readSync, realpathSync, statSync, readFileSync, writeFileSync, mkdtempSync, rmSync} from 'node:fs';
import {createHash,randomInt} from 'node:crypto';
import {z} from 'zod';
import {Store,Fault,digest,canonical} from '../storage';
import {command} from '../core/scheduler';
import {launch,type RuntimeContext} from './execute';
import {resourceDir,processIdentity,type ExtraModel} from './inventory';

const comfyRevision='c194dd00cd42aa18d9dbf27d977bf6b85d9ea565';
const registeredKey='optional-media';
type FileStamp={file:string;bytes:number;mtime:number};
type Binding={model:ExtraModel;binary:string;repository?:string;files:FileStamp[]};

function stamp(file:string):FileStamp {
 const real=realpathSync(file),s=statSync(real);
 if(!s.isFile())throw new Fault('PIPELINE_INCOMPLETE','Choose a local file.');
 return {file:real,bytes:s.size,mtime:s.mtimeMs};
}
async function sha256(file:string){
 const hash=createHash('sha256');for await(const data of createReadStream(file))hash.update(data);return hash.digest('hex');
}
async function checkComfy(repo:string){
 const git=(args:string[])=>command('/usr/bin/git',['-C',repo,...args],{timeout:15000});
 const head=(await git(['rev-parse','HEAD'])).stdout.trim();
 if(head!==comfyRevision||(await git(['status','--porcelain','--untracked-files=no'])).stdout.trim())throw new Fault('RUNTIME_MISMATCH','Choose a clean ComfyUI checkout at '+comfyRevision+'.');
}
function bindings(store:Store){return store.setting<Binding[]>(registeredKey,[])}
function available(b:Binding){return b.files.every(f=>{const s=statSync(f.file,{throwIfNoEntry:false});return s?.size===f.bytes&&s.mtimeMs===f.mtime})}
export function optionalMedia(store:Store){return bindings(store).map(b=>({...b.model,available:available(b),reason:available(b)?undefined:'Reconnect the local files and register the binding again.'}))}
export async function registerOptional(store:Store,kind:'comfy'|'whisper-cpp',program:string,weights:string){
 const comfy=kind==='comfy',dir=comfy?realpathSync(program):undefined;
 const binary=comfy?path.join(dir!,'.venv/bin/python'):realpathSync(program);
 const modelFile=stamp(weights),files=[modelFile,stamp(binary)];
 let version:string;
 if(comfy){
  if(!modelFile.file.endsWith('.safetensors'))throw new Fault('INPUT_TYPE','Choose an SDXL safetensors checkpoint.');
  await checkComfy(dir!);files.push(stamp(path.join(dir!,'main.py')));version=comfyRevision;
 }else{
  if(path.basename(binary)!=='whisper-cli')throw new Fault('RUNTIME_MISMATCH','Select the installed whisper.cpp whisper-cli executable.');
  const fd=openSync(modelFile.file,'r'),buf=Buffer.alloc(4);
  try{readSync(fd,buf,0,4,0)}finally{closeSync(fd)}
  if(buf.readUInt32LE()!==0x67676d6c)throw new Fault('PIPELINE_INCOMPLETE','Select a whisper.cpp GGML model.');
  const help=await command(binary,['--help'],{timeout:6000});
  if(!['--output-json','--output-file','--language'].every(flag=>(help.stdout+help.stderr).includes(flag)))throw new Fault('RUNTIME_MISMATCH','This whisper-cli lacks the required JSON output interface.');
  version=await sha256(binary);
 }
 const fingerprint=digest(canonical([kind,await sha256(modelFile.file),version,files,os.release()]));
 const model:ExtraModel={id:kind+':'+fingerprint.slice(0,24),name:path.basename(modelFile.file),family:comfy?'SDXL':'Whisper',format:comfy?'safetensors':'GGML',runtime:comfy?'ComfyUI':'whisper.cpp',bytes:modelFile.bytes,path:modelFile.file,providerKey:modelFile.file,operations:[comfy?'image.generate':'audio.transcribe'],instances:[],context:null,fingerprint,available:true};
 store.set(registeredKey,[...bindings(store).filter(b=>b.model.runtime!==model.runtime||b.model.path!==model.path),{model,binary,repository:dir,files}]);return model;
}
async function owned(file:string,args:string[],cwd:string,ctx:RuntimeContext){
 ctx.signal.throwIfAborted();
 const child=launch(file,args,cwd);child.proc.stdout!.resume();
 const cancel=()=>{if(child.proc.connected)child.proc.disconnect()};
 ctx.signal.addEventListener('abort',cancel,{once:true});
 try{
  ctx.lease.owned(await processIdentity(await child.pid));if(ctx.signal.aborted)cancel();
  const code=await child.done;ctx.signal.throwIfAborted();if(code!==0)throw new Fault('WORKER_ERROR',child.diagnostic()||'Local media process failed.');
 }finally{ctx.signal.removeEventListener('abort',cancel);cancel();await child.done}
}
export async function optionalExecute(store:Store,m:ExtraModel,prompt:string,input:string|undefined,opts:Record<string,unknown>,ctx:RuntimeContext):Promise<Record<string,unknown>>{
 const b=bindings(store).find(x=>x.model.id===m.id);
 if(!b||!available(b))throw new Fault('PIPELINE_INCOMPLETE','Reconnect and verify the registered local files.');
 const work=mkdtempSync(path.join(store.dir,'worker-'));
 try{
  if(b.repository){
   await checkComfy(b.repository);
   const settings={prompt,width:Number(opts.width??1024),height:Number(opts.height??1024),steps:Number(opts.steps??20),seed:Number(opts.seed??randomInt(2**32))};
   const config=path.join(work,'request.json'),out=path.join(work,'result.png');writeFileSync(config,JSON.stringify(settings),{mode:0o600});
   ctx.phase('Generating in private ComfyUI');
   await owned('/usr/bin/python3',['-I','-B',path.join(resourceDir(),'workers/comfy_local.py'),b.binary,b.repository,m.path,config,out],work,ctx);
   const png=readFileSync(out);if(png.toString('hex',0,8)!=='89504e470d0a1a0a'||png.readUInt32BE(16)!==settings.width||png.readUInt32BE(20)!==settings.height)throw Error('Invalid image returned by ComfyUI.');
   const manifest={...settings,model:m.id,fingerprint:m.fingerprint,operation:'image.generate',runtime:'ComfyUI '+comfyRevision,inputs:[],final:true};
   return {...manifest,assetId:store.put('SDXL image.png','image/png',png,manifest).id};
  }
  if(!input)throw new Fault('INPUT_REQUIRED','Select audio to transcribe.');
  const wav=path.join(work,'input.wav'),prefix=path.join(work,'transcript');
  ctx.phase('Decoding audio');
  await owned('/usr/bin/afconvert',['-f','WAVE','-d','LEI16@16000','-c','1',input,wav],work,ctx);
  ctx.phase('Transcribing with whisper.cpp');
  await owned(b.binary,['-m',m.path,'-f',wav,'-l',String(opts.language||'auto'),'-oj','-of',prefix],work,ctx);
  const raw=z.object({result:z.object({language:z.string()}),transcription:z.array(z.object({text:z.string(),offsets:z.object({from:z.number().nonnegative(),to:z.number().nonnegative()})}))}).parse(JSON.parse(readFileSync(prefix+'.json','utf8')));
  const segments=raw.transcription.map(s=>{if(s.offsets.to<s.offsets.from)throw Error('Invalid transcript timestamp.');return {start:s.offsets.from/1000,end:s.offsets.to/1000,text:s.text.trim()}});
  return {model:m.id,fingerprint:m.fingerprint,evidence:'waveform',language:raw.result.language,text:segments.map(s=>s.text).join(' '),segments};
 }finally{rmSync(work,{recursive:true,force:true})}
}
