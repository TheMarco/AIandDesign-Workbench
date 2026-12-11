import React, { useCallback, useEffect, useState } from 'react';
import {invoke,isTauri} from '@tauri-apps/api/core';
import { Cpu, Download, FloppyDisk, Trash, Upload } from '@phosphor-icons/react';
import { api, request } from './api';
import { Empty, ErrorNote, JobFeedback, StatusNotice, useToast } from './ui';
import { errMsg, fmtBytes, usePollJob, type Job, type Model } from './types';

interface BuildOption {
  id: string;
  label: string;
  binary?: string;
  source: string;
  version: string;
  present: boolean;
}

interface RuntimeProfile {
  id: string;
  name: string;
  modelId: string | null;
  build: string;
  context: number;
  nBatch: number;
  nUbatch: number;
  cacheTypeK: string;
  cacheTypeV: string;
  flashAttn: boolean;
  sampling: Record<string, number | undefined>;
}

interface Proposed {
  probed?:boolean;
  id: string | null;
  name: string;
  context: number;
  binary?: string;
  build: string;
  launchArgs: string[];
  sampling: Record<string, unknown>;
  signature: string;
}

interface InstanceRow {
  id: string;
  binding?: string;
  profile?: string;
  build?: string;
  context: number | null;
  owner: string;
  state?: string;
}

const KV_TYPES = ['f16', 'f32', 'q8_0', 'q4_0'];

const EMPTY_FORM = {
  name: '',
  build: 'default',
  context: '8192',
  nBatch: '512',
  nUbatch: '512',
  cacheTypeK: 'f16',
  cacheTypeV: 'f16',
  flashAttn: true,
  temperature: '',
  minP:'',repeatPenalty:'',
  topP: '',
  topK: '',
  seed: '',
};

function numOr(value: string, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && value.trim() !== '' ? n : fallback;
}

function samplingBody(f: typeof EMPTY_FORM): Record<string, number> {
  const out: Record<string, number> = {};
  if (f.temperature.trim() !== '') out.temperature = Number(f.temperature);
  if(f.minP.trim())out.minP=Number(f.minP);
  if(f.repeatPenalty.trim())out.repeatPenalty=Number(f.repeatPenalty);
  if (f.topP.trim() !== '') out.topP = Number(f.topP);
  if (f.topK.trim() !== '') out.topK = Number(f.topK);
  if (f.seed.trim() !== '') out.seed = Number(f.seed);
  return out;
}

export function RuntimeProfiles({ models, onChanged }: { models: Model[] | null; onChanged: () => void }): React.JSX.Element {
  const toast = useToast();
  const [profiles, setProfiles] = useState<RuntimeProfile[]>([]);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [builds, setBuilds] = useState<BuildOption[]>([]);
  const [instances, setInstances] = useState<InstanceRow[]>([]);
  const [modelId, setModelId] = useState('');
  const [proposed, setProposed] = useState<Proposed | null>(null);
  const [editId,setEditId]=useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [probeId, setProbeId] = useState<string | null>(null);
  const probeJob = usePollJob(probeId);

  const gguf = (models ?? []).filter((m) => m.runtime === 'llama.cpp');

  const load = useCallback(async () => {
    try {
      const data = await api<{ profiles: RuntimeProfile[]; selection: Record<string, string>; builds: BuildOption[] }>('/runtime-profiles');
      setProfiles(data.profiles);
      setSelection(data.selection ?? {});
      setBuilds(data.builds ?? []);
      setInstances(await api<InstanceRow[]>('/instances'));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!modelId) {
      setProposed(null);
      return;
    }
    let current=true;
    api<{ proposed: Proposed }>(`/runtime-profiles/resolve?modelId=${encodeURIComponent(modelId)}`)
      .then((d) => {if(current)setProposed(d.proposed)})
      .catch((e) => setError(errMsg(e)));
    return ()=>{current=false};
  }, [modelId, selection, profiles,probeJob?.state]);

  useEffect(()=>{let live=true;const timer=window.setInterval(()=>void api<InstanceRow[]>('/instances').then(v=>{if(live)setInstances(v)}).catch(()=>{}),4000);
    return ()=>{live=false;window.clearInterval(timer)}},[]);
  function pickProfile(id:string){
    setEditId(id);const p=profiles.find(x=>x.id===id);
    if(!p){setForm(EMPTY_FORM);return}
    setForm({name:p.name,build:p.build,context:String(p.context),nBatch:String(p.nBatch),nUbatch:String(p.nUbatch),
      cacheTypeK:p.cacheTypeK,cacheTypeV:p.cacheTypeV,flashAttn:p.flashAttn,temperature:String(p.sampling.temperature??''),minP:String(p.sampling.minP??''),repeatPenalty:String(p.sampling.repeatPenalty??''),topP:String(p.sampling.topP??''),topK:String(p.sampling.topK??''),seed:String(p.sampling.seed??'')});
  }
  const firstGguf = gguf.length > 0 ? gguf[0].id : '';
  useEffect(() => {
    if (!modelId && firstGguf) setModelId(firstGguf);
  }, [firstGguf, modelId]);

  const set = (k: keyof typeof EMPTY_FORM) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value }));

  async function save(): Promise<void> {
    if (!form.name.trim()) {
      setError('Name the profile before saving.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await api<RuntimeProfile>('/runtime-profiles', {
        id:editId||undefined,
        name: form.name.trim(),
        modelId: null,
        build: form.build,
        context: numOr(form.context, 8192),
        nBatch: numOr(form.nBatch, 512),
        nUbatch: numOr(form.nUbatch, 512),
        cacheTypeK: form.cacheTypeK,
        cacheTypeV: form.cacheTypeV,
        flashAttn: form.flashAttn,
        sampling: samplingBody(form),
      });
      setEditId(saved.id);
      setNotice(`Profile “${saved.name}” saved. Activate it per model to use it on the next launch.`);
      toast.push(`Runtime profile ${saved.name} saved`, 'ok');
      await load();
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function activate(): Promise<void> {
    if (!modelId) {
      setError('Pick a llama.cpp model first.');
      return;
    }
    const target=profiles.find(p=>p.id===editId);
    if (!target) {
      setError('Save a profile before activating it.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('/runtime-profiles/select', {modelId, profileId: target.id});
      setNotice(`“${target.name}” activates on the next launch of this model. The running instance is unchanged.`);
      toast.push('Profile activated for next launch', 'ok');
      await load();
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function revert(): Promise<void> {
    if (!modelId) return;
    setBusy(true);
    setError(null);
    try {
      await api('/runtime-profiles/revert', {modelId});
      setNotice('Reverted to the automatic runtime settings for the next launch.');
      await load();
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await request(`/runtime-profiles/${encodeURIComponent(id)}`, {method: 'DELETE'});
      await load();
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function runProbe(): Promise<void> {
    if (!modelId) {
      setError('Pick a llama.cpp model first.');
      return;
    }
    setError(null);
    try {
      const j = await api<Job>('/models/probe', {model: modelId, idempotencyKey: crypto.randomUUID()});
      setProbeId(j.id);
    } catch (e) {
      setError(errMsg(e));
    }
  }

  async function exportJson(): Promise<void> {
    try {
      const data = await api<unknown>('/runtime-profiles/export');
      const content=JSON.stringify(data,null,2);
      if(isTauri()){await invoke('save_output',new TextEncoder().encode(content),{headers:{'x-output-name':'runtime-profiles.json'}});return}
      const blob = new Blob([content], {type: 'application/json'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'runtime-profiles.json';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(errMsg(e));
    }
  }

  async function importJson(): Promise<void> {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        await api('/runtime-profiles/import', data);
        setNotice('Profiles imported. Absolute paths and credentials are never imported.');
        await load();
        onChanged();
      } catch (e) {
        setError(errMsg(e));
      }
    };
    input.click();
  }

  const running = instances.filter((i) => i.binding === modelId);
  const selectedName = modelId && selection[modelId] ? profiles.find((p) => p.id === selection[modelId])?.name : null;

  return (
    <div className="wb-surface wb-stack" id="wb-runtime-profiles" tabIndex={-1} aria-label="llama.cpp runtime profiles">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <Cpu size={16} />
            <span>llama.cpp runtime profiles</span>
          </h2>
          <p className="wb-section-desc">
            Saved launch configurations per model. A selection applies to the next launch only; it never
            describes the currently running instance.
          </p>
        </div>
      </div>

      <ErrorNote error={error} />
      <StatusNotice text={notice} tone="ok" />

      {gguf.length === 0 ? (
        <Empty compact icon={<Cpu size={18} />} text="No llama.cpp models inventoried. Add a local GGUF folder, then inspect runtimes." />
      ) : (
        <>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-rp-model">Model</label>
            <select id="wb-rp-model" className="wb-select" value={modelId} onChange={(e) => setModelId(e.target.value)} aria-label="Profile model">
              {gguf.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({fmtBytes(m.bytes)})
                </option>
              ))}
            </select>
          </div>

          <label className="wb-field">Saved configuration
            <select className="wb-select" value={editId} onChange={e=>pickProfile(e.target.value)}>
              <option value="">New configuration</option>
              {profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <div className="wb-grid-2">
            <div className="wb-card wb-stack-sm">
              <strong style={{ fontSize: 13 }}>Currently running</strong>
              {running.length === 0 ? (
                <span className="wb-muted" style={{ fontSize: 12.5 }}>No resident instance. Nothing is loaded right now.</span>
              ) : (
                running.map((i) => (
                  <div key={i.id} className="wb-row-between">
                    <span className="wb-mono" style={{ fontSize: 12 }}>{i.profile ?? i.id} {i.build && <small>· {i.build}</small>}</span>
                    <span className="wb-badge ok">{i.context?.toLocaleString() ?? '—'} ctx</span>
                  </div>
                ))
              )}
            </div>
            <div className="wb-card wb-stack-sm">
              <strong style={{ fontSize: 13 }}>Next launch (proposed)</strong>
              {!proposed ? (
                <span className="wb-muted" style={{ fontSize: 12.5 }}>Select a model to preview its next launch.</span>
              ) : (
                <>
                  <div className="wb-row-between">
                    <span style={{ fontSize: 12.5 }}>{proposed.name}</span>
                    <span className="wb-badge">{proposed.context.toLocaleString()} ctx</span>
                  </div>
                  <div className="wb-muted wb-mono" style={{ fontSize: 11.5, wordBreak: 'break-all' }}>
                    {proposed.binary ?? `Missing build “${proposed.build}” — install it, no silent fallback.`}
                  </div>
                  {proposed.probed&&<span className='wb-badge ok'>Passed a labeled check with this configuration</span>}
                  {selectedName && <span className="wb-muted" style={{ fontSize: 12 }}>Selected profile: {selectedName}</span>}
                </>
              )}
            </div>
          </div>

          <div className="wb-grid-3">
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-rp-name">Profile name</label>
              <input id="wb-rp-name" className="wb-input" value={form.name} onChange={set('name')} placeholder="e.g. Long context Q8" />
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-rp-build">Known local build</label>
              <select id="wb-rp-build" className="wb-select" value={form.build} onChange={set('build')} aria-label="Known local build">
                {builds.map((b) => (
                  <option key={b.id} value={b.id} disabled={!b.present}>
                    {b.label}{b.present ? '' : ' (missing)'}
                  </option>
                ))}
              </select>
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-rp-ctx">Context tokens</label>
              <input id="wb-rp-ctx" className="wb-input wb-mono" value={form.context} onChange={set('context')} inputMode="numeric" placeholder="8192" />
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-rp-batch">Batch size</label>
              <input id="wb-rp-batch" className="wb-input wb-mono" value={form.nBatch} onChange={set('nBatch')} inputMode="numeric" placeholder="512" />
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-rp-ubatch">Micro-batch</label>
              <input id="wb-rp-ubatch" className="wb-input wb-mono" value={form.nUbatch} onChange={set('nUbatch')} inputMode="numeric" placeholder="512" />
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-rp-kv">KV cache types</label>
              <div className="wb-row">
                <select id="wb-rp-kv" className="wb-select" value={form.cacheTypeK} onChange={set('cacheTypeK')} aria-label="Key cache type">
                  {KV_TYPES.map((t) => <option key={t} value={t}>K {t}</option>)}
                </select>
                <select className="wb-select" value={form.cacheTypeV} onChange={set('cacheTypeV')} aria-label="Value cache type">
                  {KV_TYPES.map((t) => <option key={t} value={t}>V {t}</option>)}
                </select>
              </div>
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-rp-temp">Temperature</label>
              <input id="wb-rp-temp" className="wb-input wb-mono" value={form.temperature} onChange={set('temperature')} inputMode="decimal" placeholder="unset" />
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-rp-minp">Min-p</label>
              <input id="wb-rp-minp" className="wb-input wb-mono" value={form.minP} onChange={set('minP')} inputMode="decimal" placeholder="Runtime default"/>
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-rp-repeat">Repeat penalty</label>
              <input id="wb-rp-repeat" className="wb-input wb-mono" value={form.repeatPenalty} onChange={set('repeatPenalty')} inputMode="decimal" placeholder="Runtime default"/>
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-rp-topp">Top-p</label>
              <input id="wb-rp-topp" className="wb-input wb-mono" value={form.topP} onChange={set('topP')} inputMode="decimal" placeholder="unset" />
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-rp-topk">Top-k</label>
              <input id="wb-rp-topk" className="wb-input wb-mono" value={form.topK} onChange={set('topK')} inputMode="numeric" placeholder="unset" />
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-rp-seed">Seed</label>
              <input id="wb-rp-seed" className="wb-input wb-mono" value={form.seed} onChange={set('seed')} inputMode="numeric" placeholder="unset" />
            </div>
          </div>

          <label className="wb-check-card">
            <input type="checkbox" checked={form.flashAttn} onChange={set('flashAttn')} />
            <span>
              <span className="wb-check-card-title">Flash attention</span>
              <span className="wb-check-card-sub">Verified llama-server flag only, no custom arguments</span>
            </span>
          </label>

          <div className="wb-row">
            <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm" disabled={busy} onClick={() => void save()}>
              <FloppyDisk size={14} />
              <span>{busy ? 'Saving…' : 'Save working config'}</span>
            </button>
            <button type="button" className="wb-btn wb-btn-primary wb-btn-sm" disabled={busy||!editId} onClick={() => void activate()}>
              <span>{busy ? 'Activating…' : 'Activate for model'}</span>
            </button>
            <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm" disabled={busy} onClick={() => void revert()}>
              <span>Revert to Auto</span>
            </button>
            <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm" onClick={() => void runProbe()}>
              <span>Probe model</span>
            </button>
            <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm" onClick={() => void exportJson()}>
              <Download size={14} />
              <span>Export</span>
            </button>
            <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm" onClick={() => void importJson()}>
              <Upload size={14} />
              <span>Import</span>
            </button>
          </div>

          {probeJob && <JobFeedback job={probeJob} />}

          {profiles.length > 0 && (
            <div className="wb-stack-sm">
              {profiles.map((p) => (
                <div key={p.id} className="wb-row-between">
                  <span style={{ fontSize: 12.5 }}>
                    <strong>{p.name}</strong>
                    <span className="wb-muted"> · {p.context.toLocaleString()} ctx · {p.build}</span>
                  </span>
                  <button
                    type="button"
                    className="wb-btn wb-btn-secondary wb-btn-sm"
                    aria-label={`Delete profile ${p.name}`}
                    onClick={() => void remove(p.id)}
                  >
                    <Trash size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
