import { invoke, isTauri } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowSquareOut, ArrowsClockwise, CaretRight, CheckCircle, CloudArrowDown,
  Sparkle, Wrench, HardDrive, LockSimple, SlidersHorizontal, Stack, Stop, Package,
} from '@phosphor-icons/react';
import {
  essentials, estimateSetup, type BatchItem, type InstallBatch, type SetupResponse, type SetupTask,
} from '../../../packages/contracts/library-setup';
import { api, chooseDirectory, openPublisher } from './api';
import { errMsg, fmtBytes } from './types';
import { ErrorNote, SkeletonList } from './ui';
import { recommendTasks, downloadTime, capabilityLabel } from '../../../packages/contracts/recommendations';
import './quick-install.css';

type Preset = 'recommended' | 'essentials' | 'everything' | 'custom';
type Progress = Pick<SetupResponse, 'batch' | 'install'>;
type Props = {
  initial: Preset;
  onReady: (id: string, binding?: string, vision?: boolean) => void;
  onChanged: () => void;
  onVerify: (id: string) => void;
};
const presets = [
  { id: 'recommended', label: 'Recommended', icon: Sparkle },
  { id: 'essentials', label: 'Essentials', icon: Package },
  { id: 'everything', label: 'Everything', icon: Stack },
  { id: 'custom', label: 'Custom', icon: SlidersHorizontal },
] as const;
const endpoint = '/task-setup';
const restricted = (task: SetupTask) => task.licenses.some(l => l.gated);
const countTasks = (n: number) => n + (n === 1 ? ' task' : ' tasks');
const scrollUp = () => document.getElementById('wb-main')?.scrollTo(0, 0);
const incomplete = (item: BatchItem) => ['waiting', 'failed', 'access'].includes(item.state);

export function QuickInstall({ initial, onReady, onChanged, onVerify }: Props) {
  const [data, setData] = useState<SetupResponse | null>(null);
  const [preset, setPreset] = useState<Preset>(initial);
  const [custom, setCustom] = useState<Set<string>>(new Set());
  const [accepted, setAccepted] = useState(false);
  const [repair, setRepair] = useState(false);
  const [reuse, setReuse] = useState(true);
  const [autoResume, setAutoResume] = useState(true);
  const [speed, setSpeed] = useState(100);
  const [verify, setVerify] = useState(true);
  const [token, setToken] = useState('');
  const [includeH3, setIncludeH3] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showReport, setShowReport] = useState(false);
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const refresh = useCallback(async () => {
    const next = await api<SetupResponse>(endpoint);
    setData(next);
    setError(null);
  }, []);
  useEffect(() => { void refresh().catch(e => setError(errMsg(e))); }, [refresh]);

  const running = data?.batch?.state === 'installing';
  const single = !running && data?.install?.state === 'installing';
  useEffect(() => {
    if (!running && !single) return;
    let closed = false;
    let timer: number;
    async function update() {
      try {
        const status = await api<Progress>(endpoint + '/batch');
        if (closed) return;
        if (status.batch?.state !== 'installing' && status.install?.state !== 'installing') {
          await refresh();
          if (running) setShowReport(true);
          changed.current();
          return;
        }
        setData(prev => prev ? { ...prev, ...status } : prev);
        setError(null);
      } catch (e) { if (!closed) setError(errMsg(e)); }
      if (!closed) timer = window.setTimeout(update, 1400);
    }
    timer = window.setTimeout(update, 600);
    return () => { closed = true; window.clearTimeout(timer); };
  }, [running, single, refresh]);

  async function act(fn: () => Promise<void>) {
    setError(null);
    setWorking(true);
    try { await fn(); } catch (e) { setError(errMsg(e)); }
    finally { setWorking(false); }
  }
  if (!data) return error ? <div className="wb-stack">
    <ErrorNote error={error} />
    <button className="wb-btn wb-btn-secondary" disabled={working} onClick={() => void act(refresh)}>Retry</button>
  </div> : <SkeletonList count={3} />;

  const { tasks, directory, batch, install, freeBytes } = data;
  const previous = batch?.directory === directory ? batch : null;
  const fixes = tasks.filter(t => t.needsRepair && t.fits);
  const chosen = preset === 'recommended' ? recommendTasks(tasks,data.memoryBytes,freeBytes) : tasks.filter(t => preset === 'custom' ? custom.has(t.id) :
    preset === 'everything' || essentials.includes(t.id));
  const pending = chosen.filter(t => t.fits && (!t.ready || repair));
  const gated = pending.filter(restricted);
  const hasToken = !!token.trim();
  const h3 = pending.find(t => t.id === 'studio:h3');
  const selected = pending.filter(t => !t.needsCompiler && (t !== h3 || includeH3) && (!restricted(t) || hasToken));
  const estimate = estimateSetup(selected,reuse,repair);
  const possibleReuse = estimateSetup(selected,true,repair).reusable;
  const short = freeBytes !== null && freeBytes < estimate.required;
  const licenses = [...new Map(selected.flatMap(t => t.licenses).map(l => [l.url, l])).values()];
  const groups = [...new Set(tasks.map(t => t.group))];
  const ready = chosen.filter(t => t.ready && !repair).length;
  const incompatible = chosen.length - pending.length - ready;

  function choose(next: Preset, ids?: string[], fixing = false) {
    setRepair(fixing);
    setIncludeH3(false);
    if (next === 'custom') setCustom(new Set(ids ?? pending.map(t => t.id)));
    setPreset(next);
    setAccepted(false);
    setShowReport(false);
  }
  function toggle(task: SetupTask) {
    const ids = new Set(pending.map(t => t.id));
    if (ids.has(task.id)) ids.delete(task.id);
    else ids.add(task.id);
    choose('custom', [...ids], repair);
  }
  function publisher(url: string, name: string) {
    return <a key={url} href={url} onClick={e => {
      e.preventDefault();
      void openPublisher(url).catch(e => setError(errMsg(e)));
    }}>{name} <ArrowSquareOut aria-hidden="true" size={14} /></a>;
  }
  async function switchDrive() {
    const folder = await chooseDirectory();
    if (!folder) return;
    setData(await api<SetupResponse>(endpoint + '/directory', { directory: folder }));
    setAccepted(false);
    setToken('');
    setIncludeH3(false);
    setShowReport(false);
    setRepair(false);
  }
  async function findCopies(clear=false) {
    const folder = clear ? null : await chooseDirectory();
    if (!clear && !folder) return;
    setData(await api<SetupResponse>(endpoint + '/import-directory', {directory:folder}));
    setAccepted(false);
    setReuse(true);
  }
  async function start() {
    const result = await api<Progress>(endpoint + '/batch', {
      tasks: pending.filter(t => !t.needsCompiler && (t !== h3 || includeH3)).map(t => t.id),
      directory, accepted, verify, repair, reuse, autoResume: autoResume && !repair && !data?.importDirectory, ...(gated.length && hasToken ? { token: token.trim() } : {}),
    });
    setToken('');
    setAccepted(false);
    setShowReport(true);
    setData(prev => prev && { ...prev, ...result });
    scrollUp();
    if (result.batch?.state !== 'installing') { await refresh(); changed.current(); }
  }
  function resume(previous: InstallBatch) {
    setVerify(previous.verify);
    choose('custom', previous.items.filter(incomplete).map(i => i.id), !!previous.repair);
    scrollUp();
  }
  if (previous && (running || showReport)) return <div className="qi wb-stack">
    <ErrorNote error={error} />
    <BatchReport batch={previous} data={data} onReady={onReady} onVerify={onVerify}
      onClose={() => setShowReport(false)} onResume={() => resume(previous)}
      onCancel={() => void act(async () => { await api(endpoint + '/batch/cancel', { id: previous.id }); })}
      working={working} />
  </div>;

  return <div className="qi wb-stack">
    <ErrorNote error={error} />
    {single && <p role="status">A single installation is running. See Set up a task for progress.</p>}
    {previous && <div className="qi-notice wb-row-between">
      <span>{previous.state === 'interrupted' ? 'Setup was interrupted.' : previous.state === 'cancelled' ? 'Setup stopped.' : 'Last setup finished.'}
        {' '}{previous.items.filter(incomplete).length > 0 && countTasks(previous.items.filter(incomplete).length) + ' remaining.'}</span>
      <div className="wb-row">
        <button className="wb-btn wb-btn-ghost wb-btn-sm" onClick={() => setShowReport(true)}>View results</button>
        {previous.items.some(incomplete) && <button className="wb-btn wb-btn-secondary wb-btn-sm" onClick={() => resume(previous)}>Resume setup</button>}
      </div>
    </div>}
    <div className="qi-drive wb-surface">
      <HardDrive size={24} aria-hidden="true" />
      <div><strong>{directory.startsWith('/Volumes/') ? directory.split('/')[2] : 'Model library'}</strong>
        <span className="qi-path">{directory}</span></div>
      <span className="wb-tabular">{freeBytes == null ? 'Drive unavailable' : fmtBytes(freeBytes) + ' free'}</span>
      <button className="wb-btn wb-btn-secondary wb-btn-sm" disabled={working || single} onClick={() => void act(switchDrive)}>Change folder…</button>
      <button className="wb-btn wb-btn-icon wb-btn-ghost" title="Refresh library" aria-label="Refresh library" disabled={working}
        onClick={() => { setAccepted(false); void act(refresh); }}><ArrowsClockwise /></button>
    </div>
    <div className="qi-actions wb-row-between">
      <span>{data.chip && data.chip + ' · '}{fmtBytes(data.memoryBytes)} RAM · {fmtBytes(tasks[0]?.budgetBytes)} model budget</span>
      <div className="wb-row">
        <button className="wb-btn wb-btn-ghost wb-btn-sm" disabled={working || single} onClick={() => void act(() => findCopies())}>Find existing models…</button>
        {(fixes.length > 0 || tasks.some(t=>t.managed)) && <button className="wb-btn wb-btn-secondary wb-btn-sm" disabled={working||single}
          onClick={() => choose('custom', (fixes.length ? fixes : tasks.filter(t=>t.managed && t.fits)).map(t=>t.id), true)}>
          <Wrench size={16} />Fix everything{fixes.length ? ' ('+fixes.length+')' : ''}
        </button>}
      </div>
    </div>
    {data.importDirectory && <div className="qi-notice wb-row-between"><span>Looking for copies in {data.importDirectory}</span>
      <button className="wb-btn wb-btn-ghost wb-btn-sm" onClick={() => void act(() => findCopies(true))}>Remove folder</button></div>}
    {repair && <div className="qi-notice wb-row-between"><span>Repair checks model files, restores missing or damaged ones and reinstalls dependencies. Existing files are backed up before replacement.</span>
      <button className="wb-btn wb-btn-secondary wb-btn-sm" onClick={()=>choose('recommended')}>Exit repair</button></div>}
    <div className="qi-layout">
      <div className="qi-selection">
        <div role="group" aria-label="Installation preset" className="qi-presets">
          {presets.map(({id, label, icon: Icon}) => <button key={id} type="button" aria-pressed={preset === id}
            onClick={() => choose(id)}><Icon size={19} aria-hidden="true" />{label}</button>)}
        </div>
        <p className="qi-caption">{repair ? 'Review the tasks to repair. Choose a different preset to exit repair.'
          : preset === 'recommended' ? chosen.length ? 'Selected for this Mac and drive. Workbench prioritizes a chat model, then adds tools that fit.' : 'There isn’t enough room for a starter setup. Change folders or choose individual tasks.'
          : preset === 'essentials' ? 'Start with local chat, speech, transcription and image generation where memory allows.'
          : preset === 'everything' ? 'All compatible setup tasks. Workbench reuses files in this folder. Standalone apps and catalog-only downloads stay separate.'
          : 'Choose individual tasks. Workbench includes the models and tools they need.'}</p>
        <div className="wb-row-between qi-list-head">
          <strong>{preset === 'custom' ? 'Choose tasks' : 'Included tasks'}</strong>
          {preset === 'custom' && <button className="wb-btn wb-btn-ghost wb-btn-xs"
            onClick={() => choose('custom', pending.length ? [] : tasks.filter(t => t.fits && !t.ready).map(t => t.id))}>
            {pending.length ? 'Clear selection' : 'Select all compatible'}</button>}
        </div>
        <div className="qi-groups">
          {groups.map(group => {
            const rows = (preset === 'custom' ? tasks : chosen).filter(t => t.group === group);
            if (!rows.length) return null;
            const selectedRows = selected.filter(t => t.group === group);
            return <details key={group} open={preset !== 'everything'} className="qi-group">
              <summary><CaretRight aria-hidden="true" weight="bold" /><strong>{group}</strong>
                <span>{selectedRows.length} of {rows.length} to install</span></summary>
              {rows.map(task => {
                const active = pending.includes(task);
                const size = estimateSetup([task],reuse,repair).download;
                return <label className="qi-task" key={task.id}>
                  {task.ready && !repair ? <CheckCircle weight="fill" size={19} className="qi-ok" aria-label="Installed" /> :
                    <input type="checkbox" checked={active} disabled={!task.fits || working} onChange={() => toggle(task)} />}
                  <span>{preset === 'recommended' ? capabilityLabel(task) : task.name}<small>{preset === 'recommended' ? task.name : task.runtime} · {fmtBytes(task.ramBytes)} RAM</small></span>
                  <span className="qi-cost">{task.ready && !repair ? <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs" onClick={()=>onReady(task.id,task.binding,task.vision)}>Open</button> : !task.fits ? 'Needs more RAM' :
                    restricted(task) && !hasToken ? <><LockSimple size={14} /> Access</> :
                    task === h3 && !includeH3 ? 'Check region' : !size ? task.onDisk ? 'On disk' : 'Local copy' : fmtBytes(size)}</span>
                </label>;
              })}
            </details>;
          })}
        </div>
        <p className="qi-caption">Select a task to customize this list.
          {incompatible > 0 && ' Skipping ' + countTasks(incompatible) + ' over budget.'}
          {ready > 0 && ' Already set up here for ' + countTasks(ready) + '.'}</p>
      </div>
      <aside className="qi-summary wb-surface wb-stack" aria-label="Installation summary">
        <div aria-live="polite">
          <h2>{selected.length ? (repair?'Repair ':'Install ') + countTasks(selected.length) : pending.length ? 'Review access' : ready ? 'Already installed' : 'Choose tasks'}</h2>
          <dl className="qi-totals">
            <div><dt>Models to download</dt><dd>{fmtBytes(estimate.download)}</dd></div>
            <div><dt>Tools &amp; temporary space</dt><dd>{fmtBytes(estimate.allowance)}</dd></div>
            <div><dt>Space to allow</dt><dd>{fmtBytes(estimate.required)}</dd></div>
          </dl>
          {estimate.download > 0 && <label className="qi-speed">{downloadTime(estimate.download,speed)} at
            <select aria-label="Estimated connection speed" value={speed} onChange={e=>setSpeed(Number(e.target.value))}>
              {[10,25,50,100,250,500,1000].map(n=><option key={n} value={n}>{n} Mbps</option>)}
            </select></label>}
          {freeBytes == null ? <p className="qi-warning">Reconnect this drive or choose another folder.</p> :
            short && <p className="qi-warning">You need {fmtBytes(estimate.required - freeBytes)} more. Change folders or choose fewer tasks.</p>}
        </div>
        {possibleReuse > 0 && <label className="qi-option">
          <input type="checkbox" checked={reuse} onChange={e=>{setReuse(e.target.checked);setAccepted(false)}}/>
          <span>Reuse up to {fmtBytes(possibleReuse)}<small>Copy matching files into this library. Originals stay in place. If a copy fails verification, Workbench downloads it.</small></span>
        </label>}
        {pending.some(t=>t.needsCompiler) && <div className="wb-stack-sm">
          <p>3D setup needs Apple’s Command Line Tools. You can install other tasks now and come back to 3D later.</p>
          {isTauri() && <button className="wb-btn wb-btn-secondary wb-btn-sm" disabled={working} onClick={()=>void act(async()=>{await invoke('install_mesh_prerequisite')})}>Get Apple tools for 3D…</button>}
          <small>After installing, refresh the library to include 3D.</small>
        </div>}
        {!!gated.length && <details className="qi-access">
          <summary><LockSimple aria-hidden="true" />{hasToken ? 'Access token added' : gated.length === 1 ? '1 task needs access' : countTasks(gated.length) + ' need access'}<CaretRight aria-hidden="true" /></summary>
          <div className="wb-stack-sm">
            <p>Without a token these tasks are skipped. Request access from each publisher first.</p>
            {gated.map(t => t.licenses.filter(l => l.gated).map(l => publisher(l.url, t.name)))}
            {publisher('https://huggingface.co/settings/tokens','Create a read token')}
            <label className="wb-field">Hugging Face token
              <input className="wb-input" type="password" autoComplete="off" value={token} placeholder="Optional · used once"
                onChange={e => { setToken(e.target.value); setAccepted(false); }}/></label>
          </div>
        </details>}
        {h3 && <label className="qi-option">
          <input type="checkbox" checked={includeH3} onChange={e => { setIncludeH3(e.target.checked); setAccepted(false); }} />
          <span>Include MiniMax H3<small>Its {publisher(h3.licenses[0].url, 'license')} excludes the US, UK, EU and South Korea.</small></span>
        </label>}
        {selected.length > 0 && <>
          <details className="qi-terms"><summary>Review publisher terms ({licenses.length})</summary>
            <div className="wb-stack-sm">{licenses.map(l => publisher(l.url, l.name))}</div>
          </details>
          <label className="qi-option"><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} />
            <span>I accept the publisher terms for these tasks.</span></label>
          <label className="qi-option"><input type="checkbox" checked={verify} onChange={e => setVerify(e.target.checked)} />
            <span>Test after installation<small>Sample runs appear in Activity. Some checks need your own files.</small></span></label>
          {!repair && !data.importDirectory && <label className="qi-option"><input type="checkbox" checked={autoResume} onChange={e=>setAutoResume(e.target.checked)}/>
            <span>Resume after restarting<small>Restricted downloads require a new token.</small></span></label>}
          <button className="wb-btn wb-btn-primary qi-start" onClick={() => void act(start)}
            disabled={working || single || !accepted || short || freeBytes == null}>
            <CloudArrowDown size={20} />{working ? 'Preparing…' : (repair?'Repair ':'Install ') + countTasks(selected.length)}
          </button>
        </>}
        {!pending.length && preset !== 'everything' && <button className="wb-btn wb-btn-secondary" onClick={() => choose('everything')}>See everything</button>}
      </aside>
    </div>
  </div>;
}

const stateLabel: Record<BatchItem['state'], string> = {
  waiting: 'Waiting', installing: 'Installing', checking: 'Testing', ready: 'Ready', failed: 'Failed',
  access: 'Needs access', existing: 'Already installed', incompatible: 'Over budget',
};

function BatchReport({ batch, data, onCancel, onClose, onResume, onVerify, onReady, working }: {
  batch: InstallBatch; data: SetupResponse; working: boolean;
  onCancel: () => void; onClose: () => void; onResume: () => void;
  onVerify: Props['onVerify']; onReady: Props['onReady'];
}) {
  const live = batch.state === 'installing';
  const items = batch.items;
  const ready = items.filter(i => ['ready','existing'].includes(i.state)).length;
  const todo = items.filter(incomplete);
  const unchecked = items.filter(i => i.check && i.check.state !== 'passed');
  const current = items.find(i => i.state === 'installing' || i.state === 'checking');
  const job = data.install?.task === current?.id ? data.install : null;
  const byId = new Map(data.tasks.map(t => [t.id,t]));
  const active = items.filter(i => !['existing','incompatible','access'].includes(i.state));
  const finished = active.filter(i => ['ready','failed'].includes(i.state));
  const heading = live ? 'Installing your library' : batch.state === 'interrupted' ? 'Setup interrupted'
    : batch.state === 'cancelled' ? 'Setup stopped' : todo.length || unchecked.length ? 'Setup needs attention' : 'Setup complete';
  return <>
    <div className="wb-surface wb-stack">
      <div className="wb-row-between">
        <h2>{heading}</h2>
        <strong className="wb-tabular">{countTasks(ready)} ready</strong>
      </div>
      <div className="qi-path">{batch.directory}</div>
      {live ? <>
        <div role="status" className="wb-stack-sm">
          <strong>{finished.length + 1} of {active.length} · {byId.get(current?.id ?? '')?.name}</strong>
          <progress aria-label="Overall setup progress" max={active.length || 1} value={finished.length} />
          <span>{current?.state === 'checking' ? 'Running a local test…' : job?.phase}</span>
        </div>
        {job && current?.state === 'installing' && <>
          {job.received > 0 && <progress aria-label="Current task progress" max={job.total || 1} value={job.received} />}
          <span className="qi-path">{job.file} · {fmtBytes(job.received)} of {fmtBytes(job.total)}</span>
        </>}
        <div className="wb-row-between">
          <span>Keep Workbench open. You can use other screens.</span>
          <button className="wb-btn wb-btn-secondary" onClick={onCancel} disabled={working}><Stop /> Stop setup</button>
        </div>
      </> : <div className="wb-row">
        {todo.length > 0 && <button className="wb-btn wb-btn-primary" onClick={onResume}>Review {countTasks(todo.length)} remaining</button>}
        {unchecked.length > 0 && <button className="wb-btn wb-btn-secondary" onClick={() => onVerify(unchecked[0].id)}>Verify offline library</button>}
        <button className="wb-btn wb-btn-secondary" onClick={onClose}>Back to selection</button>
      </div>}
    </div>
    <div className="qi-groups">
      {items.map(item => {
        const task = byId.get(item.id);
        const open = task?.ready && (item.state === 'ready' || item.state === 'existing');
        const message = item.detail || (item.check?.state !== 'passed' ? item.check?.detail : '');
        return <div className="qi-task" key={item.id}>
          <span>{task ? capabilityLabel(task) : item.id}{task && task.name!==capabilityLabel(task) && <small>{task.name}</small>}{message && <small>{message}</small>}</span>
          <span className={item.check?.state === 'passed' || open && !message ? 'qi-ok' : message ? 'qi-warning' : ''}>
            {item.check?.state === 'passed' ? 'Tested' : item.check?.state === 'failed' ? 'Test failed'
              : item.check?.needsInput ? 'Needs sample' : !live && item.state === 'waiting' ? 'Not started' : stateLabel[item.state]}
          </span>
          {open && !live && <button className="wb-btn wb-btn-secondary wb-btn-xs" onClick={() => onReady(task.id,task.binding,task.vision)}>Open</button>}
        </div>;
      })}
    </div>
  </>;
}
