import {z} from 'zod';
import {distribution} from './decisions';
import {digest,canonical,Fault} from '../storage';
const Example=z.object({source:z.string().min(1),actual:z.string(),probabilities:z.record(z.string(),z.number())}).strict();
export const CalibrationInput=z.object({modelFingerprint:z.string().min(1),rubricFingerprint:z.string().min(1),method:z.enum(['native','candidate']),labels:z.array(z.string().min(1)).min(2).max(32),inputDomain:z.enum(['native','candidate','vendor-calibrated']),examples:z.array(Example).min(3).max(20000)}).strict();
export type Calibration=z.infer<typeof CalibrationInput>;
function transform(p:Record<string,number>,temperature:number){
 const weights=Object.entries(p).map(([k,v])=>[k,Math.pow(v,1/temperature)] as const);const total=weights.reduce((s,[,v])=>s+v,0);
 return Object.fromEntries(weights.map(([k,v])=>[k,v/total]));
}
function metrics(rows:Calibration['examples'],labels:string[],temp:number){
 let correct=0,brier=0,loss=0;const counts=labels.map(()=>({tp:0,predicted:0,actual:0}));
 const bins=Array.from({length:10},()=>({n:0,correct:0,confidence:0}));
 for(const r of rows){
  const p=transform(r.probabilities,temp),top=labels.reduce((a,b)=>p[a]>=p[b]?a:b);
  counts[labels.indexOf(top)].predicted++;counts[labels.indexOf(r.actual)].actual++;const matches=top===r.actual;
  if(matches){correct++;counts[labels.indexOf(top)].tp++}
  for(const l of labels)brier+=(p[l]-Number(l===r.actual))**2;loss-=Math.log(Math.max(p[r.actual],1e-15));
  const bin=bins[Math.min(9,Math.floor(p[top]*10))];bin.n++;bin.correct+=Number(matches);bin.confidence+=p[top];
 }
 return {samples:rows.length,accuracy:correct/rows.length,macroF1:counts.reduce((s,c)=>s+(c.actual+c.predicted?2*c.tp/(c.actual+c.predicted):0),0)/labels.length,brier:brier/rows.length,logLoss:loss/rows.length,bins:bins.map((b,i)=>({lower:i/10,n:b.n,accuracy:b.n?b.correct/b.n:null,confidence:b.n?b.confidence/b.n:null}))};
}
export function fit(raw:unknown){
 const d=CalibrationInput.parse(raw),labels=d.labels;if(new Set(labels).size!==labels.length)throw Error('Duplicate option IDs.');
 for(const r of d.examples){if(!labels.includes(r.actual))throw Error('Label outside rubric.');distribution(r.probabilities,labels)}
 const groups=[...new Set(d.examples.map(r=>r.source))].sort((a,b)=>digest(a).localeCompare(digest(b)));
 if(groups.length<3)throw Error('Provide at least three independent source groups for tuning, calibration and held-out measurement.');
 const split=Object.fromEntries(groups.map((s,i)=>[s,['calibration','held-out','tuning'][i%3]]));
 const calibrate=d.examples.filter(r=>split[r.source]==='calibration'),held=d.examples.filter(r=>split[r.source]==='held-out');
 const temperature=[.5,.7,.85,1,1.25,1.5,2,3].map(t=>({t,loss:metrics(calibrate,labels,t).logLoss})).sort((a,b)=>a.loss-b.loss||Math.abs(a.t-1)-Math.abs(b.t-1))[0].t;
 return {id:digest(canonical(d)),modelFingerprint:d.modelFingerprint,rubricFingerprint:d.rubricFingerprint,inputDomain:d.inputDomain,labels,temperature,sourceSplits:split,calibrationSamples:calibrate.length,heldOutBefore:metrics(held,labels,1),heldOutAfter:metrics(held,labels,temperature)};
}
export function calibrated(record:ReturnType<typeof fit>,sample:{modelFingerprint:string;rubricFingerprint:string;inputDomain:string;probabilities:Record<string,number>;calibrationId?:string}){
 if(sample.calibrationId||sample.inputDomain!==record.inputDomain||sample.modelFingerprint!==record.modelFingerprint||sample.rubricFingerprint!==record.rubricFingerprint)throw new Fault('CALIBRATION_MISMATCH','Calibration already applied or fingerprint changed.');
 return {...sample,original:distribution(sample.probabilities,record.labels),probabilities:transform(sample.probabilities,record.temperature),calibrationId:record.id,inputDomain:'locally-calibrated'};
}
