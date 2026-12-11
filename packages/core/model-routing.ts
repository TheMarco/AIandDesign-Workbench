import os from 'node:os';
import type {ExtraModel, Settings} from '../adapters/inventory';
import type {Task} from '../contracts';
import {chatContextSize, type OutputLimit} from '../contracts/output-limit';
import {categories,categoryLabels,difficulties,modeLabels,type Assessment,type Category,type Evidence,type ModelProfile,type Ratings,type RouteDecision} from '../contracts/routing';
import {Fault, type Store} from '../storage';
import {GiB,memoryBudget,stageEstimate,type Snapshot} from './scheduler';
import {classify} from './task-classification';

export type RouteContext = {
  assessment?:Assessment; input?:number; snapshot?:Snapshot; resident?:number;
  warm?:(model:ExtraModel)=>boolean; interactive?:boolean;
};
export type Route = {
  chosen:ExtraModel|null; reason:string; alternatives:{id?:string;name:string;reason:string}[];
  decision?:RouteDecision;
};

export function metadata(m:ExtraModel) {
  // Publisher and directory names (e.g. thinkingmachines/) are not specialties.
  const name=[m.name,m.family,m.providerKey].map(s=>s.split('/').pop()).join(' ');
  const size=name.match(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)\s*b\b/i);
  const quant=name.match(/(?:^|[ @._-])((?:[io]?q\d(?:_[a-z0-9]+)*)|(?:[248]|16)[ -]?bit|bf16|fp16)(?=[ ._-]|$)/i);
  const strengths:Category[]=[];
  if(/coder|codestral|devstral|starcode|codegemma|deepseek.code|code.llama/i.test(name))strengths.push('programming','architecture');
  if(/(?:^|[ ._-])(?:math|olympiad)(?=[ @._-]|$)/i.test(name))strengths.push('math');
  if(/(?:^|[ ._-])(?:reasoning|think(?:ing)?|qwq|r1)(?=[ @._-]|$)/i.test(name))strengths.push('reasoning','math');
  if(/translate|multilingual|translation/i.test(name))strengths.push('translation');
  if(/creative|story|writer/i.test(name))strengths.push('writing');
  if(m.operations.includes('vision'))strengths.push('vision');
  return {parameters:size?Number(size[1]):null,quantization:quant?.[1]??null,strengths:[...new Set(strengths)]};
}

function emptyEvidence():Evidence {return {matches:0,samples:0,positive:0,negative:0}}

export function profiles(store:Store,models:ExtraModel[]):ModelProfile[] {
  const evidence=new Map<string,ModelProfile['evidence']>();
  function bucket(fingerprint:string,category:Category){
    let row=evidence.get(fingerprint);
    if(!row){row={};evidence.set(fingerprint,row)}
    return row[category]??=emptyEvidence();
  }
  // Previous unlabelled 'chat' rows remain in Recommendations. They are
  // not evidence that a model handles a particular subject well.
  const tests=store.db.prepare('SELECT fingerprint,task,COUNT(*) samples,SUM(matched) matches FROM evaluations GROUP BY fingerprint,task')
    .all() as {fingerprint:string;task:Category;samples:number;matches:number}[];
  for(const row of tests)if(categories.includes(row.task)){
    const e=bucket(row.fingerprint,row.task);e.samples=row.samples;e.matches=row.matches;
  }
  // One current vote per answer. History retention removes its events too.
  const votes=store.db.prepare(`SELECT data FROM events WHERE (job,seq) IN
    (SELECT job,MAX(seq) FROM events WHERE type='routing.feedback' GROUP BY job)`).all() as {data:string}[];
  for(const row of votes){
    const {fingerprint,category,vote}=JSON.parse(row.data);
    if(vote&&categories.includes(category))bucket(fingerprint,category)[vote===1?'positive':'negative']++;
  }
  const speed=store.db.prepare(`SELECT json_extract(data,'$.fingerprint') fingerprint,AVG(json_extract(data,'$.generationTokensPerSecond')) rate
    FROM (SELECT data FROM events WHERE type='insight.performance' ORDER BY at DESC LIMIT 500)
    WHERE json_extract(data,'$.generationTokensPerSecond')>0 AND json_extract(data,'$.finish') NOT IN ('cancelled','failed')
    GROUP BY fingerprint`).all() as {fingerprint:string;rate:number}[];
  const overrides=store.setting<Record<string,Ratings>>('routing-ratings',{});
  return models.filter(m=>m.operations.some(op=>['chat','decision','vision'].includes(op))).map(m=>({
    id:m.id,name:m.name,runtime:m.runtime,fingerprint:m.fingerprint,...metadata(m),
    context:m.instances[0]?.context??m.maxContext??m.context,operations:m.operations,
    memoryBytes:stageEstimate(m.bytes,Math.min(8192,chatContextSize(m)),false,true),
    tokensPerSecond:speed.find(s=>s.fingerprint===m.fingerprint)?.rate??null,
    ratings:overrides[m.id]??{},evidence:evidence.get(m.fingerprint)??{},
  }));
}

export function saveRatings(store:Store,models:ExtraModel[],id:string,ratings:Ratings){
  if(!models.some(m=>m.id===id&&m.operations.includes('chat')))throw new Fault('MODEL_MISSING','Choose an installed chat model.');
  store.set('routing-ratings',{...store.setting('routing-ratings',{}),[id]:ratings});
}

export function rateAnswer(store:Store,id:string,vote:-1|0|1){
  return store.db.transaction(()=>{
    const job=store.get(id);
    const decision=(job.result as {routing?:RouteDecision}|null)?.routing;
    if(job.state!=='completed'||!['chat','vision'].includes(job.operation)||!decision)
      throw new Fault('INVALID_FEEDBACK','Choose a completed chat reply with routing details.');
    if((decision.feedback??0)!==vote){
      store.event(id,'routing.feedback',{category:decision.category,fingerprint:decision.fingerprint,vote});
      store.db.prepare("UPDATE jobs SET result=json_set(result,'$.routing.feedback',?) WHERE id=?").run(vote,id);
    }
    return store.get(id);
  })();
}

const gib=(bytes:number)=>(bytes/GiB).toFixed(1)+' GiB';
function rank(m:ExtraModel,p:ModelProfile,t:Task,assessment:Assessment,settings:Settings,ctx:RouteContext,previous?:string){
  const {category,difficulty}=assessment;
  const target=[1,5,12,32,60][difficulties.indexOf(difficulty)];
  const input=ctx.input??Buffer.byteLength(t.prompt)+192;
  const requested=(t.options.maxTokens??settings.maxOutputTokens) as OutputLimit;
  const normal=chatContextSize(m);
  const capacity=ctx.interactive?chatContextSize(m,requested,input):normal;
  const flexible=ctx.interactive&&(m.maxContext!==undefined||m.runtime==='MLX'||(m.runtime==='LM Studio'&&!m.instances.length));
  const hot=!!m.instances.length||!!ctx.warm?.({...m,context:capacity});
  const total=ctx.snapshot?.total??os.totalmem();
  const budget=memoryBudget(total,settings);
  const room=Math.min(budget-(ctx.resident??0),(ctx.snapshot?.available??total)-settings.headroomGiB*GiB);
  const window=m.runtime==='MLX'&&requested!=='max'?Math.min(capacity,input+requested):capacity;
  const minimum=flexible?Math.min(window,Math.max(m.runtime==='MLX'?8192:normal,input+1)):window;
  const minBytes=stageEstimate(m.bytes,minimum,false,!hot);
  const bytes=stageEstimate(m.bytes,window,false,!hot);
  const tooLarge=minBytes>budget;
  const tight=minBytes>room;
  const contextShort=input>=capacity;
  // Size is a prior only. Unknown parameter counts use a conservative weight-size proxy.
  const size=p.parameters??Math.min(24,Math.max(1,m.bytes/GiB));
  const strength=p.ratings[category];
  const specialist=strength==='strong'||(!strength&&p.strengths.includes(category));
  const e=p.evidence[category]??emptyEvidence();
  const votes=e.positive+e.negative;
  const evidence=100*(2*e.matches-e.samples)/(e.samples+2)+65*(e.positive-e.negative)/(votes+2);
  const skill=strength==='weak'?-60:strength==='strong'?60:specialist?24:0;
  const adequate=(size>=target*.45||specialist||evidence>=25)&&strength!=='weak'&&evidence>-30;
  const power=10*Math.log2(1+size);
  const cost=6*Math.log2(1+m.bytes/GiB);
  const speed=p.tokensPerSecond?12*Math.log2(1+p.tokensPerSecond):54-1.8*cost;
  const quality=power+skill+evidence;
  const preferred=m.id===settings.defaultModel,continuity=m.id===previous;
  const preference=(continuity?14:preferred?10:0)*(adequate?1:.2);
  // Auto targets a size band. Larger models earn diminishing credit once
  // the requested difficulty is covered. Prefer measured category evidence.
  const fit=30*Math.min(1,size/target)-7*Math.abs(Math.log2(size/target));
  let score:number;
  switch(t.profile){
    case 'best':score=quality+preference*.1;break;
    case 'fast':score=speed+(hot?20:0)+quality*.12+preference*.1;break;
    case 'balanced':score=quality-cost*.95+speed*.15+preference*.4+(hot?5:0);break;
    default:score=fit+skill+evidence+preference+(hot?5:0)-cost*.15;
  }
  if(t.profile!=='best'&&!adequate)score-=35;
  if(requested!=='max'&&capacity-input<requested)score-=12;
  const fitRank=tooLarge?3:contextShort?2:tight?1:0;
  const notes:string[]=[];
  if(strength)notes.push('rated '+strength+' by you');
  else if(specialist)notes.push('specialty inferred from model metadata');
  if(e.samples)notes.push(e.matches+'/'+e.samples+' category checks matched');
  if(votes)notes.push(e.positive+' positive and '+e.negative+' negative ratings');
  if(continuity)notes.push('previous model in this chat');
  if(preferred)notes.push('your default');
  if(hot)notes.push('already loaded');
  if(p.tokensPerSecond)notes.push(p.tokensPerSecond.toFixed(1)+' tokens/s measured');
  notes.push(p.parameters?p.parameters+'B parameters':'size estimated from weights');
  notes.push(gib(bytes)+' estimated for this stage');
  if(tooLarge)notes.push('exceeds memory budget');
  else if(contextShort)notes.push('input may exceed context');
  else if(tight)notes.push('may need to wait for memory');
  else if(bytes>room&&flexible)notes.push('context may shrink to fit memory');
  return {m,score,fitRank,bytes,notes:notes.join(' · '),adequate};
}

export function chooseTextModel(store:Store,models:ExtraModel[],t:Task,need:string,settings:Settings,ctx:RouteContext,previous?:string):Route {
  const a=ctx.assessment??classify(t);
  const mode=t.model?'manual':t.profile;
  const candidates=models.filter(m=>m.available&&m.operations.includes(need));
  const byId=new Map(profiles(store,candidates).map(p=>[p.id,p]));
  const ranked=candidates.map(m=>rank(m,byId.get(m.id)!,t,a,settings,ctx,previous))
    .sort((x,y)=>x.fitRank-y.fitRank||(mode==='fast'?Number(y.adequate)-Number(x.adequate):0)||y.score-x.score||x.m.bytes-y.m.bytes||x.m.id.localeCompare(y.m.id));
  const best=t.model?ranked.find(x=>x.m.id===t.model):ranked[0];
  const alternatives=ranked.filter(x=>x!==best).map(x=>({id:x.m.id,name:x.m.name+' ('+x.m.runtime+')',reason:x.notes}));
  const unavailable=models.filter(m=>!m.available||!m.operations.includes(need)).map(m=>({id:m.id,name:m.name,reason:m.available?'Operation unsupported':m.reason||'Unavailable'}));
  const options=[...alternatives,...unavailable];
  if(!best)return {chosen:null,reason:t.model?'The pinned model is unavailable or cannot perform this task.':'No verified local model supports this task.',alternatives:options};
  const goal={manual:'Pinned by you',auto:'Matched task difficulty and specialization',fast:'Prioritized speed among suitable models',balanced:'Balanced expected quality and load cost',best:'Prioritized expected quality'}[mode];
  const reason=goal+' · '+best.notes+'.';
  const decision:RouteDecision={...a,mode,name:best.m.name,runtime:best.m.runtime,fingerprint:best.m.fingerprint,memoryBytes:best.bytes,reason,alternatives:alternatives.slice(0,4)};
  return {chosen:best.m,decision,reason:categoryLabels[a.category]+' · '+a.difficulty+' · '+modeLabels[mode]+' · '+reason,alternatives:options};
}
