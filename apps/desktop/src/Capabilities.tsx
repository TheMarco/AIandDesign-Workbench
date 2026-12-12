import { useEffect, useState } from 'react';
import { ArrowRight, ChatTeardropText, Cube, FilmStrip, Image, MagnifyingGlass, Microphone,
  MusicNotes, PaintBrush, SpeakerHigh, Wrench } from '@phosphor-icons/react';
import { capabilities, recommendTasks } from '../../../packages/contracts/recommendations';
import type { SetupResponse, SetupTask } from '../../../packages/contracts/library-setup';
import { api } from './api';
import { errMsg, fmtBytes, type Model } from './types';
import { ErrorNote, SkeletonList } from './ui';
import './capabilities.css';

const icons = [ChatTeardropText, Image, PaintBrush, FilmStrip, MusicNotes, SpeakerHigh, Microphone, MagnifyingGlass, Cube];
const operations = ['chat','image.generate','image.edit','','audio.music','audio.synthesize','audio.transcribe','',''];
export function Capabilities({ open, setup, more }: {
  open: (index:number,task?:SetupTask) => void; setup:(id:string)=>void; more:()=>void;
}) {
  const [data,setData]=useState<[SetupResponse,Model[]]>();
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    let live=true;
    Promise.all([api<SetupResponse>('/task-setup'),api<Model[]>('/models')])
      .then(result=>{if(live)setData(result)})
      .catch(e=>{if(live)setError(errMsg(e))});
    return ()=>{live=false};
  },[refresh]);
  if(error)return <div className="wb-stack"><ErrorNote error={error}/><button className="wb-btn wb-btn-secondary" onClick={()=>{setError('');setRefresh(n=>n+1)}}>Check again</button></div>;
  if(!data)return <SkeletonList count={5}/>;
  const [{tasks,memoryBytes,freeBytes},models]=data;
  const recommended=recommendTasks(tasks,memoryBytes,freeBytes);
  const available=models.filter(m=>m.available);
  const blocked=new Set(tasks.filter(t=>!t.fits).map(t=>t.binding ?? t.id));
  return <div className="wb-stack wb-capabilities">
    <div className="wb-row-between">
      <h2 className="wb-section-title">What would you like to do?</h2>
      <button className="wb-btn wb-btn-secondary wb-btn-sm" onClick={more}><Wrench size={16}/>All tools</button>
    </div>
    <div className="wb-capability-list">
      {capabilities.map(({label,ids},i)=>{
        const Icon=icons[i];
        const choices=ids.map(id=>tasks.find(t=>t.id===id)).filter((t):t is SetupTask=>!!t);
        const eligible=choices.filter(t=>t.fits);
        const active=eligible.find(t=>t.installed||t.ready||available.some(m=>m.id===t.id));
        const auto=available.some(m=>m.operations.includes(operations[i])&&!blocked.has(m.id));
        const usable=auto||!!active;
        const best=eligible.find(t=>recommended.includes(t)) ?? eligible.find(t=>!t.licenses.some(l=>l.gated)) ?? eligible[0];
        const target=best ?? [...choices].sort((a,b)=>a.ramBytes-b.ramBytes)[0];
        const hint=usable?'Ready on this Mac':!best?target?'Needs '+fmtBytes(target.ramBytes)+' of model memory':'Unavailable'
          :best.licenses.some(l=>l.gated)?'Request access':best.onDisk?'Finish setup':'Set up · '+fmtBytes(best.bytes);
        return <button key={label} className="wb-capability" disabled={!usable&&!target}
          onClick={()=>usable?open(i,auto && i!==4?undefined:active):target&&setup(target.id)}>
          <Icon aria-hidden="true" size={23}/><span>{label}</span>
          <small className={usable?'is-ready':''}>{hint}</small><ArrowRight aria-hidden="true" size={17}/>
        </button>;
      })}
    </div>
    <p className="wb-hint">Ready tasks open with a local engine selected. Choose any other task to review its requirements and setup.</p>
  </div>;
}
