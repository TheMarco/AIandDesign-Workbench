import {chooseTextModel,type Route,type RouteContext} from '../core/model-routing';
import {optionalMedia} from './optional-media';
import {existsSync,readFileSync,readdirSync,statSync,realpathSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {z} from 'zod';
import {digest,Fault,Store} from '../storage';
import {command,defaultHeadroom} from '../core/scheduler';
import {OutputTokens,type Model,type Task} from '../contracts';
import {DEFAULT_OUTPUT_TOKENS} from '../contracts/output-limit';
import {studioModels} from './studio';
import {drawModels} from './draw-things';
import {nativeMedia} from './native-media';
import {publishers} from './acquire';
import {verifiedProjector} from './gguf-vision';
import {ggufContext,mlxContext} from './model-context';
import {resolveRuntimeProfile} from './runtime-profiles';
export const Settings=z.object({
 lmPort:z.number().int().min(1).max(65535),modelRoots:z.array(z.string().max(8192)).max(32),
 defaultModel:z.string().max(512),maxOutputTokens:OutputTokens.default(DEFAULT_OUTPUT_TOKENS),autoMtp:z.boolean().default(true),
 managedFraction:z.number().min(.1).max(.9),headroomGiB:z.number().min(1).max(64)
}).strict();
export type Settings=z.infer<typeof Settings>;
export const defaults:Settings=Settings.parse({lmPort:1234,modelRoots:[],defaultModel:'',managedFraction:.75,headroomGiB:defaultHeadroom(os.totalmem())});
const home=os.homedir();
export const resourceDir=()=>process.env.WB_RESOURCES||process.cwd();
export function llamaBinary(){
 const pinned=path.join(home,'.cache/lm-studio/extensions/backends/llama.cpp-mac-arm64-apple-metal-advsimd-2.86.1/llama-server');
 return [path.join(resourceDir(),'tools/llama/llama-server'),'/opt/homebrew/bin/llama-server','/usr/local/bin/llama-server',pinned].find(p=>existsSync(p));
}
export const lms=()=>[path.join(home,'.cache/lm-studio/bin/lms'),path.join(home,'.lmstudio/bin/lms')].find(p=>existsSync(p));
async function processInfo(pid:number,field:'start'|'path'){
 const helper=process.env.WB_RESOURCES?path.join(resourceDir(),'process-info'):path.resolve('dist/process-info');
 if(process.platform==='darwin'&&existsSync(helper))return (await command(helper,[field,String(pid)])).stdout.trim();
 return (await command('/bin/ps',['-ww','-p',String(pid),'-o',field==='path'?'comm=':'lstart='])).stdout.trim();
}
export async function processIdentity(pid:number){
 const start=await processInfo(pid,'start');
 if(!start)throw Error('Process no longer present');
 return pid+'@'+start;
}
export async function listener(port:number){
 const {stdout}=await command('/usr/sbin/lsof',['-nP','-iTCP:'+port,'-sTCP:LISTEN','-Fp'],{timeout:4000});
 const ids=[...new Set(stdout.match(/^p\d+$/gm)||[])];
 if(ids.length!==1)throw new Fault('LOCALITY_UNVERIFIED','A unique local LM Studio listener could not be established.');
 const pid=Number(ids[0].slice(1));const exe=await processInfo(pid,'path');
 if(!/^\/(?:Applications|Users\/[^/]+\/Applications)\/LM Studio\.app\/Contents\/(?:MacOS\/LM Studio|Frameworks\/.+\/LM Studio Helper[^/]*)$/.test(exe))throw new Fault('LOCALITY_UNVERIFIED','The listener is not a recognized local LM Studio process.');
 return processIdentity(pid);
}
export async function localFetch(port:number,route:string,init:RequestInit={},token?:string){
 if(!Number.isInteger(port)||port<1||port>65535||!route.startsWith('/')||route.startsWith('//'))throw new Fault('LOCALITY_UNVERIFIED','An invalid local endpoint was rejected.');
 const res=await fetch('http://127.0.0.1:'+port+route,{...init,redirect:'error',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...init.headers}});
 if(!res.ok){const diagnostic=(await res.text()).slice(0,600);throw new Fault(res.status===401?'AUTH_REQUIRED':'RUNTIME_ERROR',res.status===401?'LM Studio requires a valid local API token.':('Runtime HTTP '+res.status+' '+diagnostic),502)}
 return res;
}
export type ExtraModel=Model&{identity?:string,variant?:string,loadKey?:string,studioArtifact?:string,recipe?:string,python?:string,binary?:string,workingBytes?:number,projector?:string,projectorCandidate?:boolean,launchProfile?:ReturnType<typeof resolveRuntimeProfile>};
function directModels(store:Store,roots:string[],managed:Record<string,string>={}):ExtraModel[]{
 const pairs=Object.values(publishers()).flatMap(p=>p.visionPair?[p.visionPair.model]:[]);
 const out:ExtraModel[]=[];const fallback=llamaBinary();let bin=fallback;const seen=new Set<string>();let scanned=0;
 function walk(dir:string,depth:number){
  if(depth>6||seen.has(dir)||scanned>10000)return;seen.add(dir);let entries;
  try{entries=readdirSync(dir,{withFileTypes:true})}catch{return}
  const safes=entries.filter(e=>e.isFile()&&e.name.endsWith('.safetensors'));
  const add=(file:string,format:string,files:string[],available:boolean,reason?:string)=>{
    const stats=files.map(f=>statSync(f));const fp=digest(JSON.stringify(files.map((f,i)=>[f,stats[i].size,stats[i].mtimeMs])));
    const id=format+':'+fp.slice(0,24),projector=format==='GGUF'?verifiedProjector(store,file):undefined;
    let profile:ReturnType<typeof resolveRuntimeProfile>|undefined;
    if(format==='GGUF'){
      try{profile=resolveRuntimeProfile(store,id,bin)}catch(e){available=false;reason=String(e instanceof Error?e.message:e)}
    }
    const binary=profile?.binary;
    if(format==='GGUF'&&!binary){available=false;reason??='The selected llama.cpp build is missing.'}
    const maxContext=format==='GGUF'&&!profile?.id?ggufContext(file):undefined;
    const context=format==='MLX'?mlxContext(file)??null:profile?.id?profile.context:Math.min(projector?16384:8192,maxContext??Infinity);
    const runtimeSignature=format==='MLX'?'mlx-lm/0.32.2':binary?binary+':'+statSync(binary,{throwIfNoEntry:false})?.mtimeMs:'missing';
    const fingerprint=digest(JSON.stringify([fp,runtimeSignature,os.release(),context,...(profile?.id?[profile.signature]:[]),...(projector?[projector.revision]:[])]));
    const name=path.basename(file);out.push({id,name,family:path.basename(dir),runtime:format==='GGUF'?'llama.cpp':'MLX',format,bytes:stats.reduce((s,f)=>s+f.size,projector?.bytes??0),providerKey:file,path:file,binary,projector:projector?.path,projectorCandidate:format==='GGUF'&&pairs.includes(name),launchProfile:profile,fingerprint,operations:format==='MLX'?['chat','candidate']:projector?['chat','decision','vision']:['chat','decision'],instances:[],available,reason,context,maxContext});
  };
  if(safes.length&&entries.some(e=>e.name==='config.json')){
    const files=entries.filter(e=>e.isFile()&&/\.(safetensors|json|model|jinja)$/.test(e.name)).map(e=>path.join(dir,e.name)).sort();
    const ready=existsSync(path.join(dir,'tokenizer.json'))&&existsSync(workerPython('chat'));
    add(dir,'MLX',files,ready,ready?undefined:'Install the pinned MLX text environment and local tokenizer.');
  }
  for(const e of entries){
    if(++scanned>10000)return;
    if(e.name.startsWith('.')||e.isSymbolicLink())continue;
    if(e.isDirectory())walk(path.join(dir,e.name),depth+1);
    if(!e.isFile()||!e.name.toLowerCase().endsWith('.gguf')||/mmproj|projector|draft|mtp[-_.]?32k/i.test(e.name))continue;
    const file=path.join(dir,e.name);const shard=e.name.match(/^(.*)-(\d{5})-of-(\d{5})\.gguf$/i);
    if(shard && shard[2]!=='00001')continue;
    const files=shard?entries.filter(v=>v.isFile() && v.name.startsWith(shard[1]+'-')&&v.name.endsWith('-of-'+shard[3]+'.gguf')).map(v=>path.join(dir,v.name)).sort():[file];
    const complete=!shard||files.length===Number(shard[3])&&files.every((name,i)=>path.basename(name)===shard[1]+'-'+String(i+1).padStart(5,'0')+'-of-'+shard[3]+'.gguf');
    add(file,'GGUF',files,complete,complete?undefined:'Missing GGUF shard.');
  }
 }
 for(const root of [...roots].sort((a,b)=>b.length-a.length)){bin=managed[root]?(existsSync(managed[root])?managed[root]:undefined):fallback;if(existsSync(root))walk(realpathSync(root),0)}return out;
}
export function workerFamily(operation:string,recipe?:string){
 return recipe==='audio.acestep-1.5'?'acestep':operation==='faster-whisper'?'transcribe':(operation==='chat'||operation==='candidate')?'mlx_text':operation.startsWith('image')?'image':'audio';
}
export function workerPython(operation:string,recipe?:string){
 const family=workerFamily(operation,recipe);
 return path.join(process.env.WB_WORKER_ENVS||path.join(home,'Library/Application Support/Local AI Workbench/environments'),family,'bin/python');
}
export class Inventory{
 models:ExtraModel[]=[];diagnostic='Discovering local runtimes';connected=false;identity='';private savedToken?:string;private refreshTask?:Promise<ExtraModel[]>;
 constructor(readonly store:Store){}
 settings(){return Settings.parse(this.store.setting('config',defaults))}
 get port(){return this.settings().lmPort}
 token(){return process.env.WB_LM_TOKEN||this.savedToken}
 async reloadCredential(){this.savedToken=undefined;try{this.savedToken=(await command('/usr/bin/security',['find-generic-password','-s','studio.localai.workbench.lmstudio','-a','local','-w'],{timeout:20000})).stdout.trim()||undefined}catch{}return !!this.savedToken}
 async refresh(){return this.refreshTask??=this.discover().finally(()=>{this.refreshTask=undefined})}
 async refreshAfterChange(){if(this.refreshTask)await this.refreshTask;return this.refresh()}
 private async discover(){
   const all=[...directModels(this.store,this.settings().modelRoots,this.store.setting('task-llama-servers',{})),...nativeMedia(),...optionalMedia(this.store),...drawModels(this.store),...studioModels(this.store).filter(m=>m.available),...this.store.setting<ExtraModel[]>('installed-recipes',[]).map(m=>({...m,available:existsSync(m.path)&&existsSync(m.python??workerPython(m.operations[0],m.recipe))}))];const cli=lms();this.connected=false;this.identity='';
  try{
    if(!cli)throw Error('LM Studio CLI missing. Install it or add a local GGUF folder.');
    const id=await listener(this.port);if(!this.token()&&this.store.setting('keychain-enabled',false))await this.reloadCredential();
    const [rest,localRes,variantRows]=await Promise.all([
      localFetch(this.port,'/api/v1/models',{signal:AbortSignal.timeout(4000)},this.token()).then(r=>r.json()),
      command(cli,['ls','--json'],{timeout:10000,maxBuffer:8*2**20}),
      command(cli,['ls','--variants','--json'],{timeout:10000,maxBuffer:8*2**20})
    ]);
    const locals=JSON.parse(localRes.stdout) as any[];
    const variants=JSON.parse(variantRows.stdout) as any[];
    const plist='/Applications/LM Studio.app/Contents/Info.plist';
    const hostVersion=existsSync(plist)?digest(readFileSync(plist)):id;
    const backends=path.join(home,'.cache/lm-studio/extensions/backends');
    const engines=existsSync(backends)?readdirSync(backends).filter(x=>!x.startsWith('.')).sort():[];
    for(const m of rest.models){
      const local=locals.find(v=>v.modelKey===m.key&&v.deviceIdentifier===null);
      const group=variants.find(g=>g.model?.modelKey===m.key);
      const choices: any[]=group?.variants?.length?group.variants:local?[local]:[{}];
      for(const v of choices){
        const exact=v.modelKey||m.key;const located=!!local&&v.deviceIdentifier===null&&!m.from_remote&&!m.remote&&!m.device_identifier&&!!v.path;
        const selected=choices.length===1||exact===m.selected_variant;
        const loaded=selected?(m.loaded_instances||[]):[];
        const kind=m.type==='decision'?['native']:m.type==='embedding'?['embedding']:['chat','decision',...(m.capabilities?.vision?['vision']:[])];
        const finger=digest(JSON.stringify([v.indexedModelIdentifier,exact,v.sizeBytes,v.quantization,m.architecture,m.format,hostVersion,engines,os.release(),loaded.map((v:any)=>[v.config?.context_length,v.config?.flash_attention,v.engine])]));
        // The CLI can fuzzy-match keys and see remote devices. Only consider
        // exact, unambiguous local artifacts for load-time CLI options.
        const unique=located&&choices.length===1&&locals.filter(row=>row.modelKey===m.key).length===1;
        const studioArtifact=unique&&!m.key.startsWith('-')&&kind.includes('chat')
          ? (group?.variants?.length?v.indexedModelIdentifier?.split('@').slice(1).join('@'):v.path):undefined;
        all.push({id:'lm:'+exact,name:m.display_name+(choices.length>1?' · '+(v.quantization?.name||exact):''),family:m.key,runtime:'LM Studio',path:v.indexedModelIdentifier||v.path||'',format:v.format||m.format,providerKey:exact,loadKey:choices.length===1?m.key:v.indexedModelIdentifier,studioArtifact,fingerprint:finger,bytes:v.sizeBytes||m.size_bytes||0,operations:kind,instances:loaded.map((i:any)=>({id:i.id,context:i.config?.context_length||null,owner:'external'})),context:m.max_context_length||null,available:located,reason:located?undefined:'Local artifact and device could not be verified.',identity:id});
      }
    }
    this.connected=true;this.identity=id;this.diagnostic='Local LM Studio process and on-disk CLI inventory verified.';
  }catch(e){this.diagnostic=e instanceof Fault?e.message:'LM Studio unavailable. Start its local server, check its port, or add a local model folder.'}
  this.models=all;return all;
 }
 route(t:Task,sessionModel?:string,ctx:RouteContext={}):Route{
  const need=t.operation==='decision'&&t.options.method==='candidate'?'candidate':t.operation==='decision'&&t.options.method==='native'?'native':['workflow','evaluation','knowledge','code'].includes(t.operation)?'chat':t.operation;
  if(['chat','vision','decision'].includes(need))return chooseTextModel(this.store,this.models,t,need,this.settings(),ctx,sessionModel);
  const scores=this.store.db.prepare('SELECT fingerprint,AVG(matched) quality,AVG(elapsed) latency,COUNT(*) n FROM evaluations WHERE task=? GROUP BY fingerprint').all(t.operation==='evaluation'?'chat':need) as {fingerprint:string;quality:number;latency:number;n:number}[];
  const score=(m:ExtraModel)=>scores.find(x=>x.fingerprint===m.fingerprint);
  const pref=t.operation.startsWith('image.')&&this.models.some(m=>m.runtime==='Draw Things'&&m.available)?'drawthings:flux3-klein-distilled:'+t.operation:this.settings().defaultModel;
  const eligible=this.models.filter(m=>m.available&&m.operations.includes(need)&&(!t.model||m.id===t.model));
  const priority=(m:ExtraModel)=>m.id===sessionModel?3:m.id===pref?2:score(m)?1:0;
  eligible.sort((a,b)=>priority(b)-priority(a)||((t.profile==='fast'&&score(a)&&score(b)&&score(a)!.quality>=.8&&score(b)!.quality>=.8)?score(a)!.latency-score(b)!.latency:(score(b)?.quality??-1)-(score(a)?.quality??-1))||b.instances.length-a.instances.length||a.bytes-b.bytes||a.id.localeCompare(b.id));
  const chosen=eligible[0]||null;
  const reason=!chosen?'No verified local binding meets this request.':t.model?'Exact binding selected.':chosen.id===sessionModel?'Retaining the session binding.':chosen.id===pref?'Using your preferred eligible binding.':score(chosen)?'Local comparison evidence from '+score(chosen)!.n+' case(s).':chosen.instances.length?'Reusing a resident local model. Quality has not been evaluated.':'Smallest eligible cold load. Quality has not been evaluated.';
  return {chosen,reason,alternatives:this.models.filter(m=>m!==chosen).map(m=>({name:m.name,reason:!m.available?m.reason||'Unavailable':!m.operations.includes(need)?'Operation unsupported':t.model?'Another binding pinned':'Eligible alternative'}))};
 }
}
