import {z} from 'zod';
import {Fault,digest,canonical} from '../storage';
export const Decision=z.object({
 method:z.enum(['rules','structured','native','candidate']).default('structured'),question:z.string().min(1).max(8192),choices:z.array(z.string().min(1).max(240)).min(2).max(32),
 contains:z.string().min(1).max(4096).optional(),type:z.enum(['choice','boolean','ordinal']).default('choice'),abstain:z.string().optional()
}).strict().refine(v=>new Set(v.choices).size===v.choices.length&&(!v.abstain||v.choices.includes(v.abstain))&&(v.type!=='boolean'||v.choices.length===2),'Choices must be unique, with a valid abstention label and a binary boolean scale.');
export type Decision=z.infer<typeof Decision>;
const invalid=()=>new Fault('INVALID_MODEL_OUTPUT','Decision output does not match the complete rubric.');
export function distribution(raw:unknown,ids:string[]){
 if(!raw||typeof raw!=='object'||Object.keys(raw).length!==ids.length)throw invalid();
 const vals=ids.map(k=>(raw as Record<string,unknown>)[k]);
 if(vals.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0||v>1))throw invalid();
 if(Math.abs((vals as number[]).reduce((a,b)=>a+b,0)-1)>.001)throw invalid();
 return Object.fromEntries(ids.map((k,i)=>[k,vals[i] as number]));
}
export function decisionResult(d:Decision,value:unknown,dist:Record<string,number>|null,extra={}){
 if(typeof value!=='string'||!d.choices.includes(value))throw invalid();
 return {value,method:d.method,distribution:dist,calibration:null,abstained:value===d.abstain,rubricFingerprint:digest(canonical(d)),...extra};
}
export function nativeQuestion(d:Decision){
 const criteria=Object.fromEntries(d.choices.map((v,i)=>['o'+i,v]));
 return d.type==='boolean'?{type:'noul',instructions:d.question,criteria:{true:d.choices[0],false:d.choices[1]}}:d.type==='ordinal'?{type:'score',instructions:d.question,criteria:d.choices}:{type:'choice',instructions:d.question,criteria};
}
export function nativeResult(d:Decision,payload:any){
 if(!payload?.answers||Object.keys(payload.answers).join()!=='judgment')throw invalid();
 const a=payload.answers.judgment;const q=nativeQuestion(d);if(a.type!==q.type)throw invalid();
 if(q.type==='noul'){
  const p=a.noul;if(typeof p!=='number'||!Number.isFinite(p)||p<0||p>1)throw invalid();
  return decisionResult(d,d.choices[p>=.5?0:1],Object.fromEntries([[d.choices[0],p],[d.choices[1],1-p]]),{probabilitySource:'native'});
 }
 const labels=d.choices.map((_,i)=>q.type==='score'?String(i):'o'+i);
 const dist=distribution(a.probabilities,labels);
 const top=labels.reduce((best,k)=>dist[k]>dist[best]?k:best,labels[0]);
 if(q.type==='choice'&&(!Object.hasOwn(dist,a.choice)||dist[a.choice]!==dist[top]))throw invalid();
 const expected=labels.reduce((sum,k,i)=>sum+dist[k]*i,0);
 if(q.type==='score'&&(!Number.isFinite(a.score)||Math.abs(a.score-expected)>.01||a.score<0||a.score>labels.length-1))throw invalid();
 const n=labels.indexOf(q.type==='choice'?a.choice:top);
 return decisionResult(d,d.choices[n],Object.fromEntries(d.choices.map((v,i)=>[v,dist[labels[i]]])),{probabilitySource:'native',providerConfidence:a.confidence??null,expectedOrdinal:q.type==='score'?expected:null});
}
export function parseChoice(d:Decision,text:string){let raw;try{raw=JSON.parse(text)}catch{throw invalid()}if(!raw||Object.keys(raw).join()!=='value')throw invalid();return decisionResult(d,raw.value,null)}
