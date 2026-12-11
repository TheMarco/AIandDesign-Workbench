import React, { useEffect, useState } from 'react';
import {
  CheckCircle,
  FolderOpen,
  PlugsConnected,
  Plus,
  ShieldCheck,
  Terminal,
  Trash,
} from '@phosphor-icons/react';
import { api, chooseDirectory } from './api';
import { Empty, ErrorNote, SkeletonList, StatusNotice, useToast } from './ui';
import { basenameOf, errMsg } from './types';

export interface CheckSource {
  id: string;
  path: string;
}

export interface CheckGrant {
  id: string;
  sourceId: string;
  name: string;
  executable: string;
  args: string[];
}

function isAbsolute(p: string): boolean {
  return p.startsWith('/');
}

export function ProjectChecks({ sources }: { sources: CheckSource[] }): React.JSX.Element {
  const [grants, setGrants] = useState<CheckGrant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sourceId, setSourceId] = useState('');
  const [name, setName] = useState('');
  const [executable, setExecutable] = useState('');
  const [argsRaw, setArgsRaw] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const toast = useToast();

  useEffect(() => {
    setSourceId(current => sources.some(s => s.id === current) ? current : sources[0]?.id ?? '');
    // The service revokes checks when their source is removed.
    let current = true;
    setGrants(null);
    api<CheckGrant[]>('/checks').then(next => {
      if (current) {
        setGrants(next);
        setError(null);
      }
    }).catch(e => { if (current) setError(errMsg(e)); });
    return () => { current = false; };
  }, [sources]);

  async function save(next: CheckGrant[]): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const saved = await api<CheckGrant[]>('/checks', next);
      setGrants(saved);
      return true;
    } catch (e) {
      setError(errMsg(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(): Promise<void> {
    setFormError(null);
    const trimmedName = name.trim();
    const trimmedExe = executable.trim();
    if (!sourceId) {
      setFormError('Choose a workspace source.');
      return;
    }
    if (!trimmedName) {
      setFormError('Enter a descriptive name for the check.');
      return;
    }
    if (!isAbsolute(trimmedExe)) {
      setFormError('Executable must be an absolute path.');
      return;
    }
    const args = argsRaw
      .split('\n')
      .map((a) => a.trim())
      .filter(Boolean);
    const next = [
      ...(grants ?? []),
      { id: crypto.randomUUID(), sourceId, name: trimmedName, executable: trimmedExe, args },
    ];
    if (await save(next)) {
      setName('');
      setExecutable('');
      setArgsRaw('');
      toast.push(`Approved check "${trimmedName}"`, 'ok');
    }
  }

  async function remove(id: string): Promise<void> {
    if (await save((grants ?? []).filter((g) => g.id !== id))) {
      toast.push('Check grant removed');
    }
  }

  const sourcePathById = new Map(sources.map((s) => [s.id, s.path]));

  return (
    <section className="wb-surface wb-stack" aria-label="Project checks">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <ShieldCheck size={16} />
            <span>Project checks</span>
          </h2>
          <p className="wb-section-desc">
            Approved commands execute trusted project code under your user account inside an isolated Git worktree. Only grant executables you trust.
          </p>
        </div>
        {grants && <span className="wb-badge wb-tabular">{grants.length} granted</span>}
      </div>

      <ErrorNote error={error} />

      {!grants ? (
        <SkeletonList count={1} />
      ) : grants.length === 0 ? (
        <Empty
          compact
          icon={<Terminal size={18} />}
          text="No check grants approved yet. Add an exact executable below to let coding tasks run local verification."
        />
      ) : (
        <ul className="wb-list">
          {grants.map((g) => (
            <li key={g.id} className="wb-card">
              <div className="wb-row-between">
                <div style={{ minWidth: 0 }}>
                  <div className="wb-row" style={{ gap: 8 }}>
                    <strong>{g.name}</strong>
                    {sourcePathById.has(g.sourceId) && (
                      <span className="wb-badge">{basenameOf(sourcePathById.get(g.sourceId)!)}</span>
                    )}
                  </div>
                  <div className="wb-mono wb-muted" style={{ fontSize: 12, marginTop: 4, wordBreak: 'break-all' }}>
                    {g.executable}
                    {g.args.length > 0 ? ` ${g.args.join(' ')}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className="wb-btn wb-btn-danger wb-btn-xs"
                  disabled={busy}
                  onClick={() => void remove(g.id)}
                >
                  <Trash size={13} />
                  <span>Remove grant</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="wb-stack" style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
        <h3 className="wb-section-title" style={{ fontSize: 13 }}>
          <Plus size={14} weight="bold" />
          <span>Approve a check</span>
        </h3>
        <div className="wb-grid-2">
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-check-source">Source</label>
            <select
              id="wb-check-source"
              className="wb-select"
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
            >
              {sources.length === 0 && <option value="">Add a workspace folder first</option>}
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.path}
                </option>
              ))}
            </select>
          </div>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-check-name">Name</label>
            <input
              id="wb-check-name"
              className="wb-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. unit tests"
            />
          </div>
        </div>
        <div className="wb-field">
          <label className="wb-label" htmlFor="wb-check-exe">Executable (absolute path)</label>
          <input
            id="wb-check-exe"
            className="wb-input wb-mono"
            value={executable}
            onChange={(e) => setExecutable(e.target.value)}
            placeholder="/usr/bin/make"
          />
        </div>
        <div className="wb-field">
          <label className="wb-label" htmlFor="wb-check-args">Arguments (one per line)</label>
          <textarea
            id="wb-check-args"
            className="wb-textarea wb-mono"
            rows={2}
            value={argsRaw}
            onChange={(e) => setArgsRaw(e.target.value)}
            placeholder="test"
          />
        </div>
        <ErrorNote error={formError} />
        <div className="wb-row">
          <button
            type="button"
            className="wb-btn wb-btn-secondary wb-btn-sm"
            disabled={busy || !grants || sources.length === 0}
            onClick={() => void add()}
          >
            <CheckCircle size={14} />
            <span>{busy ? 'Saving…' : 'Approve check'}</span>
          </button>
        </div>
      </div>
    </section>
  );
}

export function LocalBindings({ onDone }: { onDone: () => unknown }): React.JSX.Element {
  const [dtExe, setDtExe] = useState('');
  const [dtModels, setDtModels] = useState('');
  const [comfyDir, setComfyDir] = useState('');
  const [comfyCheckpoint, setComfyCheckpoint] = useState('');
  const [whisperExe, setWhisperExe] = useState('');
  const [whisperModel, setWhisperModel] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const toast = useToast();

  async function pickDir(set: (v: string) => void): Promise<void> {
    const d = await chooseDirectory();
    if (d) set(d);
  }

  async function submit(
    kind: 'draw-things' | 'comfy' | 'whisper-cpp',
    body: Record<string, string>,
  ): Promise<void> {
    const paths = Object.values(body);
    if (paths.some((p) => !isAbsolute(p.trim()))) {
      setError('All runtime paths must be absolute local paths.');
      return;
    }
    const routes = {
      'draw-things': '/runtimes/draw-things',
      comfy: '/runtimes/comfy',
      'whisper-cpp': '/runtimes/whisper-cpp',
    } as const;
    setBusy(kind);
    setError(null);
    setDone(null);
    try {
      await api(routes[kind], body);
      const msg = `${kind} binding saved and verified.`;
      setDone(msg);
      toast.push(msg, 'ok');
      onDone();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="wb-surface wb-stack" aria-label="Local runtime bindings">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <PlugsConnected size={16} />
            <span>Local runtime bindings</span>
          </h2>
          <p className="wb-section-desc">
            Register absolute local paths for native engines. Files stay on this Mac and are verified offline.
          </p>
        </div>
      </div>

      <ErrorNote error={error} />
      <StatusNotice text={done} tone="ok" />

      <div className="wb-grid-3">
        <div className="wb-card wb-stack">
          <div>
            <strong style={{ fontSize: 13.5 }}>Draw Things</strong>
            <p className="wb-hint">FLUX 3 Image Klein distilled image generation &amp; editing</p>
          </div>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-dt-exe">Executable (absolute path)</label>
            <input
              id="wb-dt-exe"
              className="wb-input wb-mono"
              value={dtExe}
              onChange={(e) => setDtExe(e.target.value)}
              placeholder="/path/to/draw-things-cli"
            />
          </div>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-dt-models">Model directory</label>
            <div className="wb-row" style={{ flexWrap: 'nowrap' }}>
              <input
                id="wb-dt-models"
                className="wb-input wb-mono"
                value={dtModels}
                onChange={(e) => setDtModels(e.target.value)}
                placeholder="/Models/draw-things"
              />
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-icon"
                title="Choose model directory"
                aria-label="Choose Draw Things model directory"
                onClick={() => void pickDir(setDtModels)}
              >
                <FolderOpen size={15} />
              </button>
            </div>
          </div>
          <div style={{ marginTop: 'auto' }}>
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-sm"
              style={{ width: '100%' }}
              disabled={busy !== null}
              onClick={() =>
                void submit('draw-things', {
                  executable: dtExe.trim(),
                  modelDirectory: dtModels.trim(),
                })
              }
            >
              {busy === 'draw-things' ? 'Verifying & saving…' : 'Save Draw Things'}
            </button>
          </div>
        </div>

        <div className="wb-card wb-stack">
          <div>
            <strong style={{ fontSize: 13.5 }}>ComfyUI</strong>
            <p className="wb-hint">Local SDXL generation graph binding</p>
          </div>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-comfy-dir">Directory</label>
            <div className="wb-row" style={{ flexWrap: 'nowrap' }}>
              <input
                id="wb-comfy-dir"
                className="wb-input wb-mono"
                value={comfyDir}
                onChange={(e) => setComfyDir(e.target.value)}
                placeholder="/apps/ComfyUI"
              />
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-icon"
                title="Choose ComfyUI directory"
                aria-label="Choose ComfyUI directory"
                onClick={() => void pickDir(setComfyDir)}
              >
                <FolderOpen size={15} />
              </button>
            </div>
          </div>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-comfy-ckpt">Checkpoint</label>
            <div className="wb-row" style={{ flexWrap: 'nowrap' }}>
              <input
                id="wb-comfy-ckpt"
                className="wb-input wb-mono"
                value={comfyCheckpoint}
                onChange={(e) => setComfyCheckpoint(e.target.value)}
                placeholder="/Models/comfy/sdxl.safetensors"
              />
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-icon"
                title="Choose checkpoint"
                aria-label="Choose ComfyUI checkpoint"
                onClick={() => void pickDir(setComfyCheckpoint)}
              >
                <FolderOpen size={15} />
              </button>
            </div>
          </div>
          <div style={{ marginTop: 'auto' }}>
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-sm"
              style={{ width: '100%' }}
              disabled={busy !== null}
              onClick={() =>
                void submit('comfy', {
                  directory: comfyDir.trim(),
                  checkpoint: comfyCheckpoint.trim(),
                })
              }
            >
              {busy === 'comfy' ? 'Saving…' : 'Save ComfyUI'}
            </button>
          </div>
        </div>

        <div className="wb-card wb-stack">
          <div>
            <strong style={{ fontSize: 13.5 }}>whisper.cpp</strong>
            <p className="wb-hint">Native local speech transcription CLI</p>
          </div>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-whisper-exe">Executable (absolute path)</label>
            <input
              id="wb-whisper-exe"
              className="wb-input wb-mono"
              value={whisperExe}
              onChange={(e) => setWhisperExe(e.target.value)}
              placeholder="/usr/local/bin/whisper-cpp"
            />
          </div>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-whisper-model">Model</label>
            <div className="wb-row" style={{ flexWrap: 'nowrap' }}>
              <input
                id="wb-whisper-model"
                className="wb-input wb-mono"
                value={whisperModel}
                onChange={(e) => setWhisperModel(e.target.value)}
                placeholder="/Models/whisper/ggml-base.en.bin"
              />
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-icon"
                title="Choose whisper model"
                aria-label="Choose whisper model"
                onClick={() => void pickDir(setWhisperModel)}
              >
                <FolderOpen size={15} />
              </button>
            </div>
          </div>
          <div style={{ marginTop: 'auto' }}>
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-sm"
              style={{ width: '100%' }}
              disabled={busy !== null}
              onClick={() =>
                void submit('whisper-cpp', {
                  executable: whisperExe.trim(),
                  model: whisperModel.trim(),
                })
              }
            >
              {busy === 'whisper-cpp' ? 'Saving…' : 'Save whisper.cpp'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
