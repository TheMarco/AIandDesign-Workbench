import {publishers,type Publisher} from './acquire';
import {catalogFit,directChatModels,visionGGUF} from './catalog-fit';
import {catalog,operationFor} from './workers';
import {workerFamily} from './inventory';
import {studioTools,drawPackages} from './studio';
import {drawManifest} from './draw-things';
import {GiB,memoryBudget,type MemoryPolicy,type Snapshot} from '../core/scheduler';

export type Terms={name:string;url:string;gated:boolean};
type NativeFile={name:string;bytes:number;sha256?:string};
export type TaskPlan={id:string;name:string;group:string;description:string;kind:'gguf'|'recipe'|'studio'|'draw';
 runtime:string;family?:string;recipes?:string[];parts:Publisher[];native?:NativeFile[];licenses:Terms[];bytes:number;ramBytes:number;budgetBytes:number;fits:boolean};

const recipeNames:Record<string,string>={
 'text.mlx-lm':'Chat with Qwen3.5 0.8B using MLX',
 'audio.minimax-music3':'Compose music with MiniMax Music 3',
 'image.flux2-klein4.generate':'Create and edit images with FLUX.2 Klein','image.zimage-turbo.generate':'Create images with Z-Image Turbo',
 'audio.kokoro-82m':'Read text aloud with Kokoro','audio.qwen3-tts-customvoice':'Generate speech with Qwen3-TTS',
 'audio.whisper-large-v3-turbo':'Transcribe speech with Whisper','audio.qwen2-audio-7b':'Ask questions about a recording',
 'audio.stable-audio-sfx':'Make sound effects','audio.stable-audio-music':'Generate music',
 'audio.acestep-1.5':'Make a song with vocals using ACE-Step 1.5 Turbo',
};
const nativeTerms:Record<string,Terms>={
 flux3:{name:'FLUX Kommunity License',url:'https://huggingface.co/black-forest-labs/flux-3-image-klein',gated:true},
 krea:{name:'Krea 2 Community License',url:'https://huggingface.co/krea/Krea-2-Turbo',gated:true},
 wan:{name:'Wan 2.2 · Apache 2.0',url:'https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B',gated:false},
 ltx:{name:'LTX-2 Community License',url:'https://huggingface.co/Lightricks/LTX-2.3',gated:false},
 h3:{name:'MiniMax H3 Community License · excludes the US, UK, EU and South Korea',url:'https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE',gated:false},
};
const otherPublishers:Record<string,string>={
 'xinntao/Real-ESRGAN':'https://github.com/xinntao/Real-ESRGAN','Rikorose/DeepFilterNet':'https://github.com/Rikorose/DeepFilterNet',
 'facebookresearch/demucs':'https://github.com/facebookresearch/demucs','spotify/basic-pitch':'https://github.com/spotify/basic-pitch','danielgatis/rembg-u2netp':'https://github.com/danielgatis/rembg',
};
export function taskPlans(host:Pick<Snapshot,'total'|'available'>,policy:MemoryPolicy):TaskPlan[]{
 const entries=publishers(),budgetBytes=memoryBudget(host.total,policy),data:TaskPlan[]=[];
 const native=drawPackages();
 function add(spec:Pick<TaskPlan,'id'|'kind'|'name'|'group'|'runtime'|'parts'> & Partial<TaskPlan>){
   const bytes=spec.native?.reduce((s,f)=>s+f.bytes,0)??spec.parts.reduce((s,p)=>s+p.bytes,0);
   const ramBytes=spec.ramBytes??Math.max(...spec.parts.map(p=>catalogFit(p,host,policy).estimatedBytes??Infinity),bytes*1.25);
   const licenses=spec.licenses??spec.parts.map(p=>({name:p.repo+' · '+(p.license??'publisher terms'),url:otherPublishers[p.repo]??'https://huggingface.co/'+p.repo,gated:p.gated}));
   data.push({...spec,description:spec.description??(spec.parts.map(p=>p.repo).join(' + ')||spec.native?.map(f=>f.name).join(' + ')||''),bytes,ramBytes:Math.ceil(ramBytes),budgetBytes,fits:ramBytes<=budgetBytes,licenses});
 }
 for(const [repo,name] of Object.entries(directChatModels)){
   add({id:'gguf:'+repo,kind:'gguf',name:repo.startsWith('bartowski/')?name:repo===visionGGUF?'Chat with images using Qwen4-35B-A3B':repo.includes('Coder')?'Write and review code with Qwen3-Coder-Next':repo.includes('decision')?'Run structured decisions with Decision-4B':'Chat locally with a small Qwen model',group:'Chat and code',runtime:'llama.cpp',parts:[entries[repo]],description:name});
 }
 const recipes=catalog().filter(r=>r.source.weights&&entries[r.source.weights]&&r.validation_status!=='unavailable');
 for(const [id,name] of Object.entries(recipeNames)){
   const r=recipes.find(r=>r.id===id);if(!r)throw Error('Missing curated recipe '+id);
   const family=id==='audio.kokoro-82m'?'kokoro':workerFamily(operationFor(r),id);
   add({id,kind:'recipe',name,group:family==='mlx_text'?'Chat and code':family==='image'?'Image and video':'Audio',runtime:family==='mlx_text'?'MLX':family==='image'?'MFLUX':family==='acestep'?'ACE-Step (MLX)':'MLX Audio',family,parts:[entries[r.source.weights!]],recipes:recipes.filter(s=>s.source.weights===r.source.weights).map(s=>s.id)});
 }
 add({id:'draw:flux3',kind:'draw',name:'Create and edit images with FLUX.3 Klein',group:'Image and video',runtime:'Draw Things',parts:[],native:drawManifest().files,licenses:[nativeTerms.flux3],ramBytes:16*GiB});
 for(const t of studioTools()){
   const group=t.id==='mesh'?'3D':t.input==='audio'?'Audio':['document','source'].includes(t.input)?'Documents and search':'Image and video';
   add({id:'studio:'+t.id,kind:'studio',name:t.name,group,family:t.family,runtime:t.draw?'Draw Things':t.family!.replace('studio-','')+' worker',parts:(t.repos??[]).map(k=>entries[k]),
     description:t.description,
     ...(t.draw?{native:native[t.id],licenses:[nativeTerms[t.id]]}:{}),...(t.budgetGiB?{ramBytes:t.budgetGiB*GiB}:{}),
     ...(t.id==='mesh'?{ramBytes:10*GiB}:{}),...(t.id==='search'?{ramBytes:4*GiB}:{})});
 }
 return data;
}
