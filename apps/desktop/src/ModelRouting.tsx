import React, {useEffect, useState} from 'react';
import {CaretRight, ThumbsDown, ThumbsUp, ArrowClockwise} from '@phosphor-icons/react';
import {categories,categoryLabels,modeLabels,type ModelProfile,type Ratings,type RouteDecision} from '../../../packages/contracts/routing';
import {api} from './api';
import {errMsg, type Model, type Job, type Profile} from './types';
import {ErrorNote, SkeletonList, useToast} from './ui';

export function ProfilePicker({profile,setProfile,pinned}:{profile:Profile;setProfile:(v:Profile)=>void;pinned:boolean}) {
  return <label className="wb-row" style={{gap:6,fontSize: 'var(--text-meta)',color:'var(--ink-2)'}}>
    <span>Profile</span>
    <select className="wb-select" style={{width:'auto',padding:'4px 9px',fontSize: 'var(--text-small)'}}
      value={pinned?'manual':profile} disabled={pinned} onChange={e=>setProfile(e.target.value as Profile)} aria-label="Routing profile">
      {Object.entries(modeLabels).filter(([key])=>key!=='manual'||pinned).map(([key,label])=>
        <option key={key} value={key}>{label}</option>)}
    </select>
  </label>;
}

export function ReplyRouting({job,decision,models,needsVision,onRated,onRegenerate}:{
  job:Job;decision?:RouteDecision;models:Model[];needsVision:boolean;
  onRated:(j:Job)=>void;onRegenerate:(model:string,key:string)=>Promise<void>;
}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [model,setModel]=useState('');
  const [key,setKey]=useState(()=>crypto.randomUUID());
  const eligible=models.filter(m=>m.operations.includes(needsVision?'vision':'chat'));
  async function run(work:()=>Promise<void>){
    setBusy(true);setError(null);
    try{await work()}catch(e){setError(errMsg(e))}finally{setBusy(false)}
  }
  const vote=(value:1|-1)=>run(async()=>{
    onRated(await api<Job>('/jobs/'+job.id+'/feedback',{vote:decision?.feedback===value?0:value}));
  });
  return <div className="wb-reply-routing">
    <details>
      <summary>
        <CaretRight size={12}/>
        {decision ? modeLabels[decision.mode]+' · '+categoryLabels[decision.category]+' · '+decision.difficulty+' difficulty' : 'Regenerate with another model'}
      </summary>
      {decision && <>
        <p>{decision.reason}</p>
        {decision.source==='local model'&&<p>A small local model classified this request.</p>}
        {decision.source==='fallback'&&<p>The task type was uncertain. Workbench used a general estimate.</p>}
        {decision.alternatives.length>0&&<details>
          <summary><CaretRight size={12}/>Other compatible models</summary>
          {decision.alternatives.map(a=><p key={a.id}><strong>{a.name}</strong> · {a.reason}</p>)}
        </details>}
      </>}
      <div className="wb-row">
        <select aria-label="Regenerate with model" className="wb-select" value={model}
          onChange={e=>{setModel(e.target.value);setKey(crypto.randomUUID())}}>
          <option value="">Choose a model…</option>
          {eligible.map(m=><option key={m.id} value={m.id}>{m.name} ({m.runtime})</option>)}
        </select>
        <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs" disabled={busy||!model}
          onClick={()=>void run(()=>onRegenerate(model,key))}>
          <ArrowClockwise size={13}/>Regenerate
        </button>
      </div>
      <p className="wb-hint">Starts a branch with the same prompt, attachments and earlier conversation.</p>
    </details>
    {decision&&<div className="wb-row" aria-label="Rate this answer">
      {([1,-1] as const).map(value=>{
        const Icon=value===1?ThumbsUp:ThumbsDown;
        const label=value===1?'Helpful answer':'Unhelpful answer';
        return <button key={value} type="button" className="wb-btn wb-btn-ghost wb-btn-xs"
          title={label+' · Guide future model choices for '+categoryLabels[decision.category].toLowerCase()}
          aria-label={label} aria-pressed={decision.feedback===value} disabled={busy} onClick={()=>void vote(value)}>
          <Icon size={15} weight={decision.feedback===value?'fill':'regular'}/>
        </button>;
      })}
    </div>}
    {error&&<ErrorNote error={error}/>}
  </div>;
}

export function ModelRoutingSettings(){
  const [models,setModels]=useState<ModelProfile[]|null>(null);
  const [id,setId]=useState('');
  const [ratings,setRatings]=useState<Ratings>({});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const toast=useToast();
  useEffect(()=>{
    api<ModelProfile[]>('/routing/profiles').then(rows=>{
      setModels(rows);setId(rows[0]?.id??'');setRatings(rows[0]?.ratings??{});
    }).catch(e=>setError(errMsg(e)));
  },[]);
  const current=models?.find(m=>m.id===id);
  async function save(){
    setBusy(true);setError(null);
    try{
      await api('/routing/profiles',{model:id,ratings});
      setModels(rows=>rows?.map(row=>row.id===id?{...row,ratings}:row)??null);
      toast.push('Routing preferences saved','ok');
    }catch(e){setError(errMsg(e))}finally{setBusy(false)}
  }
  const dirty=categories.some(c=>ratings[c]!==current?.ratings[c]);
  return <div className="wb-surface wb-stack">
    <div>
      <h2 className="wb-section-title">Model routing</h2>
      <p className="wb-section-desc">Auto uses task difficulty, model specialties and available memory. Fast favors speed, Balanced weighs quality against cost, and Best local favors quality. Pin a model in chat to bypass ranking.</p>
    </div>
    <ErrorNote error={error}/>
    {!models&&!error&&<SkeletonList count={2}/>}
    {models?.length===0&&<p>No chat models discovered yet.</p>}
    {current&&<>
      <label className="wb-field"><span className="wb-label">Model capability profile</span>
        <select className="wb-select" value={id} disabled={busy||dirty} onChange={e=>{
          setId(e.target.value);setRatings(models?.find(m=>m.id===e.target.value)?.ratings??{});
        }}>
          {models?.map(m=><option key={m.id} value={m.id}>{m.name} ({m.runtime}) · {m.id.slice(-10)}</option>)}
        </select>
      </label>
      <div className="wb-row">
        {current.parameters&&<span className="wb-badge">{current.parameters}B parameters</span>}
        {current.quantization&&<span className="wb-badge">{current.quantization}</span>}
        {current.context&&<span className="wb-badge">{current.context.toLocaleString()} context</span>}
        <span className="wb-badge">{(current.memoryBytes/2**30).toFixed(1)} GiB estimated cold load</span>
        <span className="wb-badge">{current.tokensPerSecond?current.tokensPerSecond.toFixed(1)+' tokens/s':'Speed unmeasured'}</span>
      </div>
      <p className="wb-hint">Capabilities include {current.operations.join(', ')}. Size and specialties are inferred from metadata. Input and output share the context window. Rate a specialty below to override the estimate. Ratings cannot enable unsupported operations.</p>
      {categories.filter(c=>c!=='vision'||current.operations.includes('vision')).map(c=>{
        const evidence=current.evidence[c];
        return <div className="wb-row-between" key={c}>
          <div>
            <label className="wb-label" htmlFor={'rating-'+c}>{categoryLabels[c]}</label>
            <div className="wb-hint">{evidence?.samples?evidence.matches+'/'+evidence.samples+' checks matched':'No category checks'}
              {evidence&&(evidence.positive+evidence.negative)>0?' · '+evidence.positive+' helpful, '+evidence.negative+' unhelpful':''}</div>
          </div>
          <select id={'rating-'+c} className="wb-select" style={{maxWidth:185}} disabled={busy} value={ratings[c]??''}
            onChange={e=>{const next={...ratings};if(e.target.value)next[c]=e.target.value as Ratings[typeof c];else delete next[c];setRatings(next)}}>
            <option value="">{current.strengths.includes(c)?'Auto (specialty)':'Auto'}</option>
            <option value="strong">Strong</option><option value="neutral">Neutral</option><option value="weak">Weak</option>
          </select>
        </div>;
      })}
      <div className="wb-row">
        <button className="wb-btn wb-btn-primary wb-btn-sm" disabled={!dirty||busy} onClick={()=>void save()}>Save ratings</button>
        {dirty&&<button className="wb-btn wb-btn-secondary wb-btn-sm" disabled={busy} onClick={()=>setRatings(current.ratings)}>Discard changes</button>}
        <button className="wb-btn wb-btn-ghost wb-btn-sm" disabled={busy||!Object.keys(ratings).length} onClick={()=>setRatings({})}>Reset to Auto</button>
      </div>
    </>}
  </div>;
}
