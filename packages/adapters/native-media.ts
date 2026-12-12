import {existsSync,realpathSync,readFileSync,readdirSync,statSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {Store,Fault,digest} from '../storage';
import {type ExtraModel,resourceDir,workerPython,processIdentity} from './inventory';
import {type RuntimeContext,launch} from './execute';
import {command} from '../core/scheduler';
export function nativeMedia():ExtraModel[]{
 const models:ExtraModel[]=[];
 const base={family:'Speech',context:null,instances:[],available:true};
 if(process.platform==='darwin'&&existsSync('/usr/bin/say'))models.push({...base,id:'speech:macos',name:'macOS installed voices',runtime:'macOS Speech',format:'System voice',bytes:128*2**20,providerKey:'say',path:'/usr/bin/say',fingerprint:digest('say:'+os.release()),operations:['audio.synthesize']});
 const root=path.join(os.homedir(),'.cache/huggingface/hub');if(!existsSync(root))return models;
 for(const entry of readdirSync(root).filter(n=>/^models--Systran--faster-whisper-(tiny|base|small|medium)(\.en)?$/.test(n))){
  const snapshots=path.join(root,entry,'snapshots');if(!existsSync(snapshots))continue;
  for(const rev of readdirSync(snapshots).filter(n=>/^[a-f0-9]{40}$/.test(n))){
   const dir=path.join(snapshots,rev),files=['model.bin','config.json','tokenizer.json','vocabulary.txt'];
   if(!files.every(f=>existsSync(path.join(dir,f))))continue;
   const ready=existsSync(workerPython('faster-whisper'));
   models.push({...base,id:'whisper:'+rev,name:entry.split('--').at(-1)!,runtime:'faster-whisper',format:'CTranslate2',bytes:files.reduce((v,f)=>v+statSync(path.join(dir,f)).size,0),providerKey:rev,path:dir,fingerprint:digest(entry+rev+'1.2.1'),operations:['audio.transcribe'],available:ready,reason:ready?undefined:'Install the locked transcription environment.'});
  }
 }return models;
}
export function speakable(text:string){
 if(!text.trim()||/<\/?(?:think|thinking|analysis|tool_call|tool_response|function|reasoning)(?:\s|>)|<\|(?:channel|message|im_start)|^\s*[[{]/im.test(text))throw new Fault('UNSPEAKABLE','Speech requires committed, user-facing prose. Remove tool markup, JSON or reasoning blocks first.');
 if(text.length>30000)throw new Fault('INPUT_TOO_LARGE','Speech synthesis accepts up to 30,000 characters.');
 return text;
}
export async function nativeExecute(m:ExtraModel,prompt:string,assets:string[],opts:Record<string,unknown>,ctx:RuntimeContext,store:Store){
 const tmp=mkdtempSync(path.join(store.dir,'worker-'));
 try{
  const speech=m.runtime==='macOS Speech';let voice=String(opts.voice||'');const wav=path.join(tmp,'speech.wav');
  let file,args;
  if(speech){
   if(voice){
    const {stdout}=await command('/usr/bin/say',['-v','?']);const names=stdout.split('\n').map(l=>l.split(/\s+[a-z]{2,3}_[A-Z]{2}\s/)[0].trim());
    if(!names.includes(voice))voice=names.find(n=>n.startsWith(voice+' ('))||voice;
    if(!names.includes(voice))throw new Fault('VOICE_UNAVAILABLE','Choose an installed macOS voice.');
   }
   const input=path.join(tmp,'input.txt');writeFileSync(input,speakable(prompt),{mode:0o600});file='/usr/bin/say';args=[...(voice?['-v',voice]:[]),'-f',input,'--file-format=WAVE','--data-format=LEI16@22050','-o',wav];ctx.phase('Synthesizing speech');
  }else{
   if(!assets[0])throw new Fault('INPUT_REQUIRED','Select a local audio file.');
   file=workerPython('faster-whisper');args=['-I','-B',path.join(resourceDir(),process.env.WB_RESOURCES?'native-stt.py':'packages/adapters/native-stt.py'),m.path,assets[0],String(opts.language||'')];ctx.phase('Transcribing');
  }
  const child=launch(file,args,tmp);
  const abort=()=>{if(child.proc.connected)child.proc.disconnect()};ctx.signal.addEventListener('abort',abort,{once:true});
  let out='';child.proc.stdout!.on('data',b=>{out+=b;if(out.length>2**20)abort()});
  try{const pid=await child.pid;const identity=await processIdentity(pid).catch(()=>null);if(identity)ctx.lease.owned(identity);if(ctx.signal.aborted)abort();const code=await child.done;ctx.signal.throwIfAborted();if(code!==0)throw new Fault('WORKER_ERROR',child.diagnostic()||'Local speech worker failed.')}
  finally{ctx.signal.removeEventListener('abort',abort);abort();await child.done}
  if(!speech)return {...JSON.parse(out),evidence:'waveform',model:m.id};
  const buf=readFileSync(wav);if(buf.toString('ascii',0,4)!=='RIFF'||buf.length<48)throw Error('Invalid speech output.');
  const manifest={operation:'audio.synthesize',voice:voice||'System default',model:m.id,fingerprint:m.fingerprint,prompt,sampleRate:22050,channels:1,final:true};
  const a=store.put('Speech.wav','audio/wav',buf,manifest);return {assetId:a.id,...manifest};
 }finally{rmSync(tmp,{recursive:true,force:true})}
}
