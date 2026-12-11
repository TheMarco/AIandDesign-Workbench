import { useCallback, useEffect, useState } from 'react';
import { api, chooseDirectory, openPublisher } from './api';
import { errMsg, fmtBytes } from './types';
import { ErrorNote } from './ui';
import { OfflineLibrary } from './OfflineLibrary';

interface TaskLicense {
  name: string;
  url: string;
  gated: boolean;
}

interface SetupTask {
  id: string;
  name: string;
  group: string;
  description: string;
  bytes: number;
  runtime: string;
  ramBytes: number;
  budgetBytes: number;
  fits: boolean;
  ready: boolean;
  licenses: TaskLicense[];
  destination: string;
  runtimeSpace: number;
  binding?: string;
  vision?:boolean;
}

type InstallState = 'installing' | 'ready' | 'failed' | 'cancelled' | 'access';

interface InstallInfo {
  id: string;
  task: string;
  directory: string;
  state: InstallState;
  phase: string;
  file: string;
  received: number;
  total: number;
  error: string;
}

interface SetupResponse {
  directory: string;
  tasks: SetupTask[];
  install: InstallInfo | null;
}

const selectedKey = 'wb-task-setup-selected';

export function TaskSetup({ onReady,initialChoice,verifyOnly=false }: { verifyOnly?:boolean;initialChoice?:string;onReady: (id: string, binding?: string,vision?:boolean) => void }) {
  const [data, setData] = useState<SetupResponse | null>(null);
  const [choice, setChoice] = useState(() => initialChoice || sessionStorage.getItem(selectedKey) || '');
  const [accepted, setAccepted] = useState(false);
  const [token, setToken] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const active = data?.install?.state === 'installing';
  const load = useCallback(async () => {
    const next = await api<SetupResponse>('/task-setup');
    setData(next);
    setError('');
  }, []);
  useEffect(() => { void load().catch(e => setError(errMsg(e))); }, [load]);
  useEffect(() => {
    if (!active) return;
    let closed = false;
    let timer: number;
    async function poll() {
      try {
        const next = await api<SetupResponse>('/task-setup');
        if (closed) return;
        setData(next);
        setError('');
        if (next.install?.state !== 'installing') return;
      } catch (e) { if (!closed) setError(errMsg(e)); }
      if (!closed) timer = window.setTimeout(poll, 1200);
    }
    timer = window.setTimeout(poll, 500);
    return () => { closed = true; window.clearTimeout(timer); };
  }, [active]);
  const selected = data?.tasks.find(t => t.id === (active ? data.install?.task : choice || data.install?.task)) ?? data?.tasks[0];
  const current = data?.install?.task === selected?.id && data?.install?.directory === data?.directory ? data?.install : null;
  const gated = selected?.licenses.filter(l => l.gated) ?? [];
  async function act(action: () => Promise<void>) {
    setWorking(true); setError('');
    try { await action(); } catch (e) { setError(errMsg(e)); } finally { setWorking(false); }
  }
  async function changeDrive() {
    const directory = await chooseDirectory();
    if (directory) setData(await api<SetupResponse>('/task-setup/directory', {directory}));
  }
  async function install() {
    if (!selected) return;
    const next = await api<InstallInfo>('/task-setup/start', { task: selected.id, accepted, ...(gated.length && token ? {token:token.trim()} : {}) });
    setToken('');
    setData(prev => prev && {...prev,install:next});
    await load();
  }
  function link(name: string, url: string) {
    return <a href={url} target="_blank" rel="noopener noreferrer" onClick={event => {
      event.preventDefault(); void openPublisher(url).catch(e => setError(errMsg(e)));
    }}>{name}</a>;
  }
  const downloading = current?.phase.startsWith('Downloading') && current.total > 0;
  if (verifyOnly) return <div className="wb-stack">
    <ErrorNote error={error || null} />
    {data ? <OfflineLibrary initialTask={selected?.id} tasks={data.tasks} /> :
      <button type="button" className="wb-btn" onClick={() => void act(load)}>{error ? 'Retry' : 'Loading tasks…'}</button>}
  </div>;
  return <section className="wb-surface wb-stack" aria-labelledby="task-setup-title">
    <h2 id="task-setup-title" style={{margin:0}}>Set up a task</h2>
    <ErrorNote error={error || null}/>
    {!data && <button type="button" className="wb-btn" onClick={() => void act(load)}>{error ? 'Retry' : 'Loading tasks…'}</button>}
    {data && selected && <>
      <label className="wb-field">What do you want to do?
        <select className="wb-select" value={selected.id} disabled={working || active} onChange={e => {
          setChoice(e.target.value); sessionStorage.setItem(selectedKey,e.target.value); setAccepted(false); setToken(''); setError('');
        }}>
          {[...new Set(data.tasks.map(t => t.group))].map(group => <optgroup key={group} label={group}>
            {data.tasks.filter(t => t.group === group).map(t => <option key={t.id} value={t.id}>{t.name}{t.ready ? ' · Ready' : ''}</option>)}
          </optgroup>)}
        </select>
      </label>
      <div className="wb-row">
        <span><strong>Install folder</strong><br/><span className="wb-mono wb-hint">{data.directory}</span></span>
        <button className="wb-btn wb-btn-secondary" disabled={working || active} onClick={() => void act(changeDrive)}>Choose drive or folder…</button>
      </div>
      <p className="wb-hint" style={{overflowWrap:'anywhere'}}>{selected.description}</p>
      <div className="wb-row">
        <span className="wb-badge">{fmtBytes(selected.bytes)} weights</span>
        <span className="wb-badge">{selected.runtime}</span>
        <span className={'wb-badge '+(selected.fits ? '' : 'warn')}>{fmtBytes(selected.ramBytes)} estimated RAM · {fmtBytes(selected.budgetBytes)} budget</span>
      </div>
      {!selected.ready && <p className="wb-hint">Allow another {fmtBytes(selected.runtimeSpace)} on this drive for the runtime, packages and temporary files.</p>}
      {!selected.ready && !active && <div>
        {gated.length > 0 && <ol>
          <li>Open the publisher page below and sign in to Hugging Face. Review the terms and request access with your own account.</li>
          <li>Once approved, {link('create a Hugging Face read token','https://huggingface.co/settings/tokens')} with permission to read gated models.</li>
          <li>Paste the token here and start setup. Workbench uses it for this installation only.</li>
        </ol>}
        <ul>{selected.licenses.map(l => <li key={l.url}>{link(l.name,l.url)}{l.gated ? ' · Publisher approval required' : ''}</li>)}</ul>
        {gated.length > 0 && <label className="wb-field">Hugging Face read token<input className="wb-input" type="password" autoComplete="off" spellCheck={false} value={token} onChange={e => setToken(e.target.value)}/></label>}
        <label><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)}/> I have reviewed and accept these publisher terms.</label>
      </div>}
      {current && !selected.ready && <div role="status" aria-live="polite">
        <strong>{current.phase}</strong>{current.file && <p className="wb-hint" style={{overflowWrap:'anywhere'}}>{current.file}</p>}
        {active && (downloading ? <><progress max={current.total} value={current.received}/> {fmtBytes(current.received)} of {fmtBytes(current.total)}</> : <progress aria-label={current.phase}/>)}
        {current.error && <p>{current.error}</p>}
      </div>}
      <div className="wb-row">
        {selected.ready ? <><span className="wb-badge ok">Ready</span><button className="wb-btn wb-btn-primary" onClick={() => onReady(selected.id, selected.binding,selected.vision)}>Open task</button></>
         : active ? <button className="wb-btn" disabled={working} onClick={() => void act(async () => {await api('/task-setup/cancel',{id:data.install!.id});await load();})}>Cancel setup</button>
         : <button className="wb-btn wb-btn-primary" disabled={working || !selected.fits || !accepted || (gated.length > 0 && !token.trim())} onClick={() => void act(install)}>
            {working ? 'Starting…' : current ? 'Retry setup' : 'Install task'}</button>}
        {!selected.fits && <span className="wb-hint">Choose a smaller task for this Mac.</span>}
      </div>
    </>}
  </section>;
}
