import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  CheckCircle,
  FolderOpen,
  Key,
  LockSimple,
  Package,
  Play,
  Plugs,
  TerminalWindow,
  WarningCircle,
} from '@phosphor-icons/react';
import { api, chooseDirectory, configureCredential } from '../api';
import { LocalBindings } from '../LocalControls';
import { RuntimeProfiles } from '../RuntimeProfiles';
import { Empty, ErrorNote, JobFeedback, SkeletonList, StatusNotice, useToast } from '../ui';
import { errMsg, usePollJob, type Job, type Model, type Recipe } from '../types';

function RecipeInstall({ onDone }: { onDone: () => void }): React.JSX.Element {
  const [id, setId] = useState('');
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const toast = useToast();

  async function submit(): Promise<void> {
    if (!id.trim() || !path) {
      setError('Enter a recipe id and pick a complete local model folder.');
      return;
    }
    setBusy(true);
    setError(null);
    setOk(false);
    try {
      await api('/recipes/install', { id: id.trim(), path });
      setOk(true);
      toast.push(`Registered recipe ${id.trim()}`, 'ok');
      onDone();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wb-surface wb-stack">
      <div className="wb-section-head">
        <div>
          <h3 className="wb-section-title">
            <Package size={15} />
            <span>Install recipe</span>
          </h3>
          <p className="wb-section-desc">
            Register an existing local pipeline directory after verifying its component weights and worker environment.
          </p>
        </div>
      </div>

      <div className="wb-field">
        <label className="wb-label" htmlFor="wb-rec-id">Recipe id</label>
        <input
          id="wb-rec-id"
          className="wb-input wb-mono"
          value={id}
          onChange={(e) => setId(e.target.value)}
          placeholder="e.g. audio.qwen2-audio-7b"
        />
      </div>

      <div className="wb-field">
        <label className="wb-label" htmlFor="wb-rec-path">Model folder</label>
        <div className="wb-row" style={{ flexWrap: 'nowrap' }}>
          <input
            id="wb-rec-path"
            className="wb-input wb-mono"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="/path/to/downloaded/pipeline"
          />
          <button
            type="button"
            className="wb-btn wb-btn-secondary wb-btn-sm"
            onClick={async () => {
              const d = await chooseDirectory();
              if (d) setPath(d);
            }}
          >
            <FolderOpen size={14} />
            <span>Pick folder…</span>
          </button>
        </div>
      </div>

      <div className="wb-row">
        <button
          type="button"
          className="wb-btn wb-btn-secondary wb-btn-sm"
          disabled={busy}
          onClick={() => void submit()}
        >
          {busy ? 'Verifying & registering…' : 'Register folder'}
        </button>
      </div>
      {ok && <StatusNotice text="Recipe folder registered and preflight passed." tone="ok" />}
      <ErrorNote error={error} />
    </div>
  );
}

function CodexClient({ models }: { models: Model[] | null }): React.JSX.Element {
  const [model, setModel] = useState('');
  const [prompt, setPrompt] = useState('');
  const [direct, setDirect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = usePollJob(jobId);

  const eligible = (models ?? []).filter(
    (m) =>
      m.available &&
      m.instances.length > 0 &&
      /lm\s*studio/i.test(m.runtime) &&
      (m.context ?? 0) >= 16384,
  );

  async function submit(): Promise<void> {
    if (!model || !prompt.trim()) {
      setError('Pick an eligible model and enter a prompt.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const j = await api<Job>('/clients/codex', {
        model,
        prompt: prompt.trim(),
        idempotencyKey: crypto.randomUUID(),
        direct,
      });
      setJobId(j.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wb-surface wb-stack">
      <div className="wb-section-head">
        <div>
          <h3 className="wb-section-title">
            <TerminalWindow size={15} />
            <span>Local Codex client</span>
          </h3>
          <p className="wb-section-desc">
            Runs the local Codex CLI against an already-loaded LM Studio model with at least 16,384 tokens of context.
          </p>
        </div>
      </div>

      {!models ? (
        <SkeletonList count={1} />
      ) : eligible.length === 0 ? (
        <Empty
          compact
          icon={<TerminalWindow size={18} />}
          text="No loaded LM Studio model with context ≥ 16,384 tokens. Load a large-context model in LM Studio, then inspect runtimes."
        />
      ) : (
        <>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-codex-model">Model</label>
            <select
              id="wb-codex-model"
              className="wb-select"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              aria-label="Codex model"
            >
              <option value="">Choose a loaded model…</option>
              {eligible.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.context?.toLocaleString()} ctx)
                </option>
              ))}
            </select>
          </div>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-codex-prompt">Prompt</label>
            <textarea
              id="wb-codex-prompt"
              className="wb-textarea"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe the local task for Codex…"
            />
          </div>
          <label className="wb-check-card">
            <input
              type="checkbox"
              checked={direct}
              onChange={(e) => setDirect(e.target.checked)}
            />
            <span>
              <span className="wb-check-card-title">Direct mode</span>
              <span className="wb-check-card-sub">
                Exclusive session lease without workbench delegation
              </span>
            </span>
          </label>
          <div className="wb-row">
            <button
              type="button"
              className="wb-btn wb-btn-primary wb-btn-sm"
              disabled={busy}
              onClick={() => void submit()}
            >
              <Play size={14} weight="fill" />
              <span>{busy ? 'Submitting…' : 'Run via Codex'}</span>
            </button>
          </div>
        </>
      )}
      <ErrorNote error={error} />
      {job && <JobFeedback job={job} />}
    </div>
  );
}

function LmTokenControl(): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="wb-surface wb-stack">
      <div className="wb-section-head">
        <div>
          <h3 className="wb-section-title">
            <Key size={15} />
            <span>LM Studio token</span>
          </h3>
          <p className="wb-section-desc">
            Store your local LM Studio API token securely in macOS Keychain when server authentication is enabled.
          </p>
        </div>
      </div>
      <div className="wb-row">
        <button
          type="button"
          className="wb-btn wb-btn-secondary wb-btn-sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setMessage(null);
            setError(null);
            try {
              await configureCredential();
              setMessage('Local runtime credential updated in Keychain.');
            } catch (e) {
              setError(errMsg(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Key size={14} />
          <span>{busy ? 'Opening Keychain…' : 'Configure Keychain token'}</span>
        </button>
      </div>
      <StatusNotice text={message} tone="ok" />
      <ErrorNote error={error} />
    </div>
  );
}

function recipeTone(status: string): 'ok' | 'warn' | 'bad' | '' {
  if (status === 'verified' || status === 'ready') return 'ok';
  if (status === 'registered' || status === 'on disk') return 'warn';
  if (status === 'blocked') return 'bad';
  return '';
}

export function ConnectionsView({ onChanged, onTask }: { onChanged: () => void; onTask: (id: string) => void }): React.JSX.Element {
  const [models, setModels] = useState<Model[] | null>(null);
  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [recipeFilter, setRecipeFilter] = useState<'all' | 'ready' | 'missing'>('all');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      setModels(await api<Model[]>('/models'));
      setRecipes(await api<Recipe[]>('/recipes'));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function inspect(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await api('/runtimes/inspect', {});
      await load();
      onChanged();
      toast.push('Runtimes inspected', 'ok');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  // Group discovered models by runtime for clear health overview
  const byRuntime = new Map<string, { total: number; available: number; loaded: number }>();
  for (const m of models ?? []) {
    const cur = byRuntime.get(m.runtime) ?? { total: 0, available: 0, loaded: 0 };
    cur.total += 1;
    if (m.available) cur.available += 1;
    cur.loaded += m.instances.length;
    byRuntime.set(m.runtime, cur);
  }

  return (
    <section className="wb-stack-lg" aria-label="Connections">
      <div className="wb-row">
        <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm"
          onClick={() => document.getElementById('wb-runtime-profiles')?.focus()}>llama.cpp runtime profiles</button>
      </div>
      <div className="wb-surface wb-row-between">
        <div className="wb-row" style={{ gap: 10 }}>
          <span className="wb-badge ok">
            <LockSimple size={12} weight="bold" /> Local runtimes only
          </span>
          <span className="wb-muted wb-text-small">
            {models
              ? `${models.filter((m) => m.available).length} of ${models.length} models available across ${byRuntime.size} runtimes.`
              : 'Checking local runtimes…'}
          </span>
        </div>
        <button
          type="button"
          className="wb-btn wb-btn-primary wb-btn-sm"
          disabled={busy}
          onClick={() => void inspect()}
        >
          <ArrowsClockwise size={14} />
          <span>{busy ? 'Inspecting…' : 'Inspect runtimes'}</span>
        </button>
      </div>

      <ErrorNote error={error} />

      {byRuntime.size > 0 && (
        <div className="wb-grid-4">
          {Array.from(byRuntime.entries()).map(([runtime, stats]) => (
            <div key={runtime} className="wb-card wb-stack-sm">
              <div className="wb-row-between">
                <strong>{runtime}</strong>
                {stats.available > 0 ? (
                  <CheckCircle size={15} weight="fill" style={{ color: 'var(--ok)' }} />
                ) : (
                  <WarningCircle size={15} weight="fill" style={{ color: 'var(--warn)' }} />
                )}
              </div>
              <div className="wb-muted wb-tabular" style={{ fontSize: 'var(--text-meta)' }}>
                {stats.available}/{stats.total} available · {stats.loaded} loaded
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="wb-surface wb-stack">
        <div className="wb-section-head">
          <div>
            <h2 className="wb-section-title">
              <Plugs size={16} />
              <span>Recipes</span>
            </h2>
            <p className="wb-section-desc">
              Each recipe pairs a model with a runtime. Several recipes can do the same job.
            </p>
          </div>
          {recipes && (
            <div className="wb-segmented" role="group" aria-label="Filter recipes">
              {(
                [
                  ['all', 'All', recipes.length],
                  [
                    'ready',
                    'Installed',
                    recipes.filter((r) => ['verified', 'ready', 'registered'].includes(r.status)).length,
                  ],
                  [
                    'missing',
                    'Needs setup',
                    recipes.filter((r) => !['verified', 'ready', 'registered'].includes(r.status)).length,
                  ],
                ] as const
              ).map(([id, label, count]) => (
                <button
                  key={id}
                  type="button"
                  className="wb-seg-btn"
                  aria-pressed={recipeFilter === id}
                  onClick={() => setRecipeFilter(id)}
                >
                  <span>{label}</span>
                  <span className="wb-seg-count">{count}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {!recipes ? (
          <SkeletonList count={3} />
        ) : recipes.length === 0 ? (
          <Empty
            compact
            text="No recipes installed. Installation is explicit: source, version, and disk estimate are shown before you confirm."
          />
        ) : (
          <div className="wb-grid-2" style={{ maxHeight: 380, overflowY: 'auto', paddingRight: 4 }}>
            {recipes
              .filter((r) => {
                const installed = ['verified', 'ready', 'registered'].includes(r.status);
                if (recipeFilter === 'ready') return installed;
                if (recipeFilter === 'missing') return !installed;
                return true;
              })
              .map((r) => (
                <div key={r.id} className="wb-card wb-stack-sm">
                  <div className="wb-row-between" style={{ alignItems: 'flex-start' }}>
                    <strong>{r.name}</strong>
                    <span className={`wb-badge ${recipeTone(r.status)}`}>{r.status === 'on disk' ? 'On disk' : r.status}</span>
                  </div>
                  <div className="wb-row" style={{ gap: 6 }}>
                    <span className="wb-badge wb-mono">{r.operation}</span>
                    <span className="wb-muted" style={{ fontSize: 'var(--text-meta)', wordBreak: 'break-all' }}>
                      {r.source}
                    </span>
                  </div>
                  {r.reason && (
                    <p style={{ margin: 0, fontSize: 'var(--text-small)', color: 'var(--ink-2)' }}>{r.reason}</p>
                  )}
                  {r.taskId && (
                    <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm"
                      style={{ alignSelf: 'flex-start' }} onClick={() => onTask(r.taskId!)}>
                      Finish setup…
                    </button>
                  )}
                </div>
              ))}
          </div>
        )}
      </div>

      <LocalBindings onDone={load} />

      <RuntimeProfiles models={models} onChanged={load} />

      <div className="wb-grid-2">
        <RecipeInstall onDone={load} />
        <LmTokenControl />
      </div>

      <CodexClient models={models} />
    </section>
  );
}
