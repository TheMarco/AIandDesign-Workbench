import { TaskSetup } from '../TaskSetup';
import { QuickInstall } from '../QuickInstall';
import { ConnectionsView } from './ConnectionsView';
import { useWorkspaceMode } from '../theme';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  CaretDown,
  CaretRight,
  CheckCircle,
  CloudArrowDown,
  Cube,
  Flask,
  LockSimple,
  MagnifyingGlass,
  Package,
  Stop,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { api, chooseDirectory,openPublisher } from '../api';
import {
  CopyButton,
  Empty,
  ErrorNote,
  JobFeedback,
  SkeletonList,
  useToast,
} from '../ui';
import {
  errMsg,
  fmtBytes,
  usePollJob,
  type CatalogDownload,
  type CatalogEntry,
  type Job,
  type Model,
} from '../types';

function Probe({ id }: { id: string }): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = usePollJob(jobId);

  async function probe(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const j = await api<Job>('/models/probe', {
        model: id,
        idempotencyKey: crypto.randomUUID(),
      });
      setJobId(j.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wb-stack-sm" style={{ marginTop: 10 }}>
      <div className="wb-row">
        <button
          type="button"
          className="wb-btn wb-btn-secondary wb-btn-xs"
          disabled={busy}
          onClick={() => void probe()}
        >
          <Flask size={13} />
          <span>{busy ? 'Probing…' : 'Probe compatibility'}</span>
        </button>
      </div>
      <ErrorNote error={error} />
      {job && <JobFeedback job={job} />}
    </div>
  );
}

function FitBadge({ entry }: { entry: CatalogEntry }): React.JSX.Element {
  const fit = entry.fit;
  if (!fit || fit.status === 'unknown') {
    return (
      <span className="wb-badge warn" title="The coordinator has no working-memory estimate for this entry, so fit can't be checked.">
        <WarningCircle size={12} weight="fill" />
        <span>Fit unknown</span>
      </span>
    );
  }
  if (fit.status === 'too-large') {
    return (
      <span
        className="wb-badge bad"
        title={`Needs about ${fmtBytes(fit.estimatedBytes ?? fit.totalBytes)} of working memory, over the ${fmtBytes(fit.budgetBytes)} Mac budget.`}
      >
        <WarningCircle size={12} weight="fill" />
        <span>Too large for this Mac</span>
      </span>
    );
  }
  return (
    <span className="wb-badge ok" title={`Estimated working memory ${fmtBytes(fit.estimatedBytes ?? fit.totalBytes)} is within the ${fmtBytes(fit.budgetBytes)} Mac budget.`}>
      <CheckCircle size={12} weight="fill" />
      <span>Fits on this Mac</span>
    </span>
  );
}

function CatalogCard({
  onTask,
  purpose,
  entry,
  starting,
  onStart,
}: {
  onTask:(id:string)=>void;
  purpose?: string;
  entry: CatalogEntry;
  starting: boolean;
  onStart: (entry: CatalogEntry, directory: string | null) => Promise<void>;
}): React.JSX.Element {
  const { isPower } = useWorkspaceMode();
  const [evidenceError,setEvidenceError]=useState<string|null>(null);
  const [confirming, setConfirming] = useState(false);
  const [customDir, setCustomDir] = useState<string | null>(null);
  const [useDefault, setUseDefault] = useState(true);
  const fit = entry.fit;
  const tooLarge = fit?.status === 'too-large';
  const blockReason = tooLarge
    ? `Download disabled: needs about ${fmtBytes(fit.estimatedBytes ?? fit.totalBytes)} of working memory, over the ${fmtBytes(fit.budgetBytes)} Mac budget.`
    : null;

  async function choose(): Promise<void> {
    const dir = await chooseDirectory();
    if (dir) {
      setCustomDir(dir);
      setUseDefault(false);
    }
  }

  async function start(): Promise<void> {
    await onStart(entry, useDefault ? null : customDir);
    setConfirming(false);
    setUseDefault(true);
    setCustomDir(null);
  }

  return (
    <div className="wb-card wb-stack-sm">
      {purpose && (
        <span className="wb-muted" style={{ fontSize: 'var(--text-meta)', fontWeight: 540 }}>
          {purpose}
        </span>
      )}
      <div className="wb-row-between" style={{ alignItems: 'flex-start' }}>
        <strong style={{ fontSize: 'var(--text-body)', lineHeight: 1.3 }}>{entry.name || entry.repo}</strong>
        {entry.gated && (
          <span className="wb-badge warn">
            <LockSimple size={11} /> Gated
          </span>
        )}
      </div>
      <div className="wb-row wb-tabular" style={{ gap: 6, fontSize: 'var(--text-meta)' }}>
        <span className="wb-badge" title="Download size on disk">{fmtBytes(entry.bytes)}</span>
        <FitBadge entry={entry} />
        {isPower && (
          <span className="wb-badge" title="Estimated working memory when loaded">
            Est. RAM {fit && fit.estimatedBytes != null ? fmtBytes(fit.estimatedBytes) : 'unknown'}
          </span>
        )}
      </div>
      {isPower ? (
        <>
          <div className="wb-mono wb-muted" style={{ fontSize: 'var(--text-meta)', wordBreak: 'break-word' }}>
            {entry.repo}
          </div>
          {entry.evidence && (
            <div className="wb-stack-sm">
              <span>{entry.evidence.format} · {entry.evidence.runtime}</span>
              <span className="wb-hint">{entry.evidence.validation} · {entry.evidence.detail}</span>
              <button className="wb-btn wb-btn-ghost wb-btn-xs" type="button" onClick={()=>void openPublisher(entry.evidence!.source).catch(e=>setEvidenceError(errMsg(e)))}>Publisher · {entry.revision.slice(0,10)}</button>
              <ErrorNote error={evidenceError}/>
            </div>
          )}
        </>
      ) : (
        <details className="wb-disclosure">
          <summary>
            <span>Model details</span>
            <CaretDown size={12} />
          </summary>
          <div className="wb-disclosure-body" style={{ padding: '10px 12px', gap: 6 }}>
            <div className="wb-mono wb-muted" style={{ fontSize: 'var(--text-meta)', wordBreak: 'break-word' }}>
              {entry.repo}
            </div>
            <div className="wb-row wb-tabular" style={{ gap: 6, fontSize: 'var(--text-meta)' }}>
              <span className="wb-badge">
                Est. RAM {fit && fit.estimatedBytes != null ? fmtBytes(fit.estimatedBytes) : 'unknown'}
              </span>
              <span className="wb-badge">Budget {fit ? fmtBytes(fit.budgetBytes) : '—'}</span>
            </div>
            {entry.evidence && (
              <div className="wb-stack-sm">
                <span className="wb-text-meta">{entry.evidence.format} · {entry.evidence.runtime}</span>
                <span className="wb-hint">{entry.evidence.validation} · {entry.evidence.detail}</span>
                <button className="wb-btn wb-btn-ghost wb-btn-xs" style={{ alignSelf: 'flex-start' }} type="button" onClick={()=>void openPublisher(entry.evidence!.source).catch(e=>setEvidenceError(errMsg(e)))}>Publisher · {entry.revision.slice(0,10)}</button>
                <ErrorNote error={evidenceError}/>
              </div>
            )}
          </div>
        </details>
      )}
      {!entry.taskId && entry.recipes.length > 0 && !entry.recipes[0].workerReady && (
        <p className="wb-hint">Install the {entry.recipes[0].worker} worker from your source checkout with <code>sh scripts/worker-env.sh {entry.recipes[0].worker}</code>.</p>
      )}
      {(!fit || fit.status === 'unknown') && (
        <p className="wb-hint">
          Working-memory estimate unavailable, so fit can&apos;t be checked. Download size is shown above —
          proceed only if you have headroom.
        </p>
      )}
      {fit?.currentlyLimited && !tooLarge && (
        <p className="wb-hint">
          Currently available memory is below this estimate plus system headroom. Close other apps before running this model.
        </p>
      )}
      {!entry.directGGUF && (!entry.recipes || entry.recipes.length === 0) && (
        <p className="wb-hint">
          {entry.taskId ? 'Task setup installs the complete runtime and weights.' : 'This download requires a custom runtime binding.'}
        </p>
      )}
      {!confirming ? (
        <div className="wb-stack-sm" style={{ marginTop: 'auto', paddingTop: 8 }}>
          <div className="wb-row" style={{ gap: 8 }}>
            {entry.taskId && (
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-sm"
                onClick={() => onTask(entry.taskId!)}
              >
                Set up task…
              </button>
            )}
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-btn-sm"
              disabled={starting || tooLarge}
              title={blockReason ?? undefined}
              onClick={() => setConfirming(true)}
            >
              <CloudArrowDown size={14} />
              <span>Download…</span>
            </button>
          </div>
          {blockReason && (
            <p className="wb-hint">{blockReason}</p>
          )}
        </div>
      ) : (
        <div className="wb-stack-sm" style={{ paddingTop: 6, borderTop: '1px solid var(--border)' }}>
          <div className="wb-row wb-tabular" style={{ gap: 6, fontSize: 'var(--text-meta)' }}>
            <span className="wb-badge wb-mono">rev {String(entry.revision).slice(0, 10)}</span>
            <span className="wb-badge">{entry.license || 'Check publisher license'}</span>
            <span className="wb-badge">Download {fmtBytes(entry.bytes)}</span>
          </div>
          <div className="wb-row" style={{ fontSize: 'var(--text-meta)' }}>
            <label className="wb-row" style={{ gap: 4 }}>
              <input
                type="radio"
                name={`dir-${entry.repo}`}
                checked={useDefault}
                onChange={() => setUseDefault(true)}
              />
              <span title={entry.modelDirectory}>Default folder</span>
            </label>
            <label className="wb-row" style={{ gap: 4 }}>
              <input
                type="radio"
                name={`dir-${entry.repo}`}
                checked={!useDefault}
                onChange={() => setUseDefault(false)}
              />
              <span>Choose folder…</span>
            </label>
          </div>
          {useDefault && <p className="wb-hint" style={{ overflowWrap: 'anywhere' }}>{entry.modelDirectory}</p>}
          {!useDefault && (
            <div className="wb-row" style={{ fontSize: 'var(--text-meta)' }}>
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-xs"
                onClick={() => void choose()}
              >
                <span>{customDir ? 'Change folder…' : 'Choose existing folder…'}</span>
              </button>
              {customDir && (
                <span className="wb-mono wb-muted" style={{ fontSize: 'var(--text-meta)', wordBreak: 'break-all' }}>
                  {customDir}
                </span>
              )}
            </div>
          )}
          <div className="wb-row">
            <button
              type="button"
              className="wb-btn wb-btn-primary wb-btn-xs"
              disabled={starting || (!useDefault && !customDir)}
              onClick={() => void start()}
            >
              <CloudArrowDown size={14} />
              <span>{starting ? 'Starting…' : 'Start download'}</span>
            </button>
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-xs"
              disabled={starting}
              onClick={() => setConfirming(false)}
            >
              <span>Back</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function UseActions({
  track,
  entry,
  onUsed,
  onReloadCatalog,
}: {
  track: CatalogDownload;
  entry: CatalogEntry | undefined;
  onUsed: () => void;
  onReloadCatalog: () => void;
}): React.JSX.Element {
  const [busyKind, setBusyKind] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  async function use(kind: 'gguf' | 'recipe', recipeId?: string): Promise<void> {
    const key = kind === 'gguf' ? 'gguf' : recipeId ?? 'recipe';
    setBusyKind(key);
    setError(null);
    try {
      await api('/catalog/use', {
        downloadId: track.id,
        kind,
        ...(recipeId ? { recipeId } : {}),
      });
      toast.push('Model registered — inventory refreshing', 'ok');
      onUsed();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusyKind(null);
    }
  }

  if (!entry) return <></>;
  const recipes = entry.recipes ?? [];
  return (
    <div className="wb-stack-sm" style={{ marginTop: 8 }}>
      {entry.directGGUF && (
        <div className="wb-row">
          <button
            type="button"
            className="wb-btn wb-btn-primary wb-btn-xs"
            disabled={busyKind !== null}
            onClick={() => void use('gguf')}
          >
            <span>{busyKind === 'gguf' ? 'Registering…' : 'Use as GGUF'}</span>
          </button>
        </div>
      )}
      {recipes.map((r) => (
        <div key={r.id} className="wb-stack-sm">
          <div className="wb-row">
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-xs"
              disabled={busyKind !== null || !r.workerReady}
              title={r.workerReady ? undefined : `Worker "${r.worker}" is not set up`}
              onClick={() => void use('recipe', r.id)}
            >
              <span>{busyKind === r.id ? 'Registering…' : `Use recipe: ${r.name}`}</span>
            </button>
            {!r.workerReady && (
              <span className="wb-badge warn">
                <WarningCircle size={11} /> Worker missing
              </span>
            )}
          </div>
          {!r.workerReady && (
            <p className="wb-hint">
              Worker <span className="wb-mono">{r.worker}</span> isn&apos;t set up. Run{' '}
              <span className="wb-mono">sh scripts/worker-env.sh {r.worker}</span>, then{' '}
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-xs"
                onClick={() => onReloadCatalog()}
              >
                <ArrowsClockwise size={12} />
                <span>Refresh catalog</span>
              </button>
            </p>
          )}
        </div>
      ))}
      {!entry.directGGUF && recipes.length === 0 && (
        <p className="wb-hint">
          No supported Workbench recipe for this download.
        </p>
      )}
      <ErrorNote error={error} />
    </div>
  );
}

function CatalogSection({ refreshInventory,onTask }: { onTask:(id:string)=>void;refreshInventory: () => void }): React.JSX.Element {
  const [entries, setEntries] = useState<CatalogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startingRepo, setStartingRepo] = useState<string | null>(null);
  const [tracks, setDownloads] = useState<CatalogDownload[]>([]);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      setEntries(await api<CatalogEntry[]>('/catalog'));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);

  const refreshDownloads = useCallback(async () => {
    try {
      setDownloads(await api<CatalogDownload[]>('/catalog/downloads'));
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);

  useEffect(() => {
    void load();
    void refreshDownloads();
  }, [load, refreshDownloads]);

  const downloading = tracks.some(t => t.state === 'downloading');
  useEffect(() => {
    if (!downloading) return;
    const timer = setInterval(() => {
      void refreshDownloads();
    }, 2000);
    return () => clearInterval(timer);
  }, [downloading, refreshDownloads]);

  useEffect(() => {
    function onShow(): void {
      if (document.hidden) return;
      void refreshDownloads();
    }
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('focus', onShow);
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('focus', onShow);
    };
  }, [refreshDownloads]);

  const entryByRepo = new Map((entries ?? []).map((e) => [e.repo, e]));

  async function startDownload(entry: CatalogEntry, directory: string | null): Promise<void> {
    setError(null);
    setStartingRepo(entry.repo);
    try {
      await api('/catalog/download', {
        repo: entry.repo,
        ...(directory ? { directory } : {}),
        idempotencyKey: crypto.randomUUID(),
      });
      toast.push(`Download started for ${entry.repo}`, 'ok');
      void refreshDownloads();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setStartingRepo(null);
    }
  }

  async function cancel(id: string): Promise<void> {
    setError(null);
    try {
      await api(`/catalog/download/${id}/cancel`, {});
      toast.push('Download cancellation requested');
      void refreshDownloads();
    } catch (e) {
      setError(errMsg(e));
    }
  }

  const groups = new Map<string, CatalogEntry[]>();
  for (const e of [...(entries ?? [])].sort(
    (a, b) => (a.purpose || '').localeCompare(b.purpose || '') || (a.name || a.repo).localeCompare(b.name || b.repo),
  )) {
    const key = e.purpose || 'Other';
    const list = groups.get(key);
    if (list) list.push(e);
    else groups.set(key, [e]);
  }

  return (
    <section className="wb-surface wb-stack" aria-label="Model catalog" id="wb-model-catalog" tabIndex={-1}>
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <Package size={16} />
            <span>Catalog</span>
          </h2>
          <p className="wb-section-desc">
            Choose a model for your task. Compare its download size and estimated RAM with the budget on this Mac.
          </p>
        </div>
        <button
          type="button"
          className="wb-btn wb-btn-secondary wb-btn-sm"
          onClick={() => void load()}
        >
          <ArrowsClockwise size={14} />
          <span>Refresh catalog</span>
        </button>
      </div>

      <ErrorNote error={error} />

      {tracks.length > 0 && (
        <div className="wb-stack-sm" style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <h3 className="wb-section-title">Downloads</h3>
          <ul className="wb-list">
            {tracks.map((t) => {
              const entry = entryByRepo.get(t.repo);
              const total = entry?.bytes;
              const done = t.state === 'complete';
              const failed = t.state === 'failed';
              return (
                <li key={t.id} className="wb-card wb-stack-sm">
                  <div className="wb-row-between">
                    <div className="wb-row" style={{ gap: 8, minWidth: 0 }}>
                      <strong className="wb-mono" style={{ fontSize: 'var(--text-small)', wordBreak: 'break-word' }}>{t.repo}</strong>
                      <span className={`wb-badge ${done ? 'ok' : failed ? 'bad' : 'accent'}`}>
                        {t.state}
                      </span>
                      {t.bytes != null && (
                        <span className="wb-muted wb-tabular" style={{ fontSize: 'var(--text-meta)' }}>
                          {fmtBytes(t.bytes)}{total != null ? ` of ${fmtBytes(total)}` : ''}
                        </span>
                      )}
                    </div>
                    <div className="wb-row" style={{ gap: 6 }}>
                      {(failed || t.state === 'cancelled') && entry && (
                        <button
                          type="button"
                          className="wb-btn wb-btn-secondary wb-btn-xs"
                          disabled={startingRepo === t.repo || entry.fit.status === 'too-large'}
                          title={t.path ? `Retries into ${t.path}` : 'Retries into the default folder'}
                          onClick={() => void startDownload(entry, t.path)}
                        >
                          <ArrowsClockwise size={12} />
                          <span>Retry</span>
                        </button>
                      )}
                      {t.state==='downloading' && (
                        <button
                          type="button"
                          className="wb-btn wb-btn-danger wb-btn-xs"
                          onClick={() => void cancel(t.id)}
                        >
                          <Stop size={12} weight="fill" />
                          <span>Cancel</span>
                        </button>
                      )}
                    </div>
                  </div>
                  {total != null && t.bytes != null && !done && (
                    <progress
                      max={total}
                      value={Math.min(t.bytes, total)}
                      style={{ width: '100%', height: 6 }}
                      aria-label={`Download progress for ${t.repo}`}
                    />
                  )}
                  {(t.file || t.path) && (
                    <div className="wb-mono wb-muted" style={{ fontSize: 'var(--text-meta)', wordBreak: 'break-all' }}>
                      {t.file || t.path}
                    </div>
                  )}
                  {t.error && <ErrorNote error={t.error} />}
                  {done && (
                    <UseActions
                      track={t}
                      entry={entry}
                      onUsed={refreshInventory}
                      onReloadCatalog={() => void load()}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {!entries ? (
        <SkeletonList count={2} />
      ) : entries.length === 0 ? (
        <Empty compact icon={<Package size={18} />} text="Catalog is empty." />
      ) : (
        <div className="wb-grid-2">
          {[...groups].flatMap(([purpose, list]) =>
            list.map((e) => (
              <CatalogCard
                onTask={onTask}
                purpose={purpose}
                key={`${e.repo}@${e.revision}`}
                entry={e}
                starting={
                  startingRepo === e.repo ||
                  tracks.some((t) => t.repo === e.repo && t.state === 'downloading')
                }
                onStart={startDownload}
              />
            )),
          )}
        </div>
      )}

    </section>
  );
}

export function ModelsView({
  onReady,
  startInSetup,
  onStatusChanged,
}: {
  startInSetup?: string | null;
  onReady: (id: string, binding?: string, vision?: boolean) => void;
  onStatusChanged?: () => void;
}): React.JSX.Element {
  type ModelSection =
    | 'Quick install'
    | 'Catalog'
    | 'Set up a task'
    | 'Installed models'
    | 'Runtimes & Setup'
    | 'Verify offline library';
  const sections: ModelSection[] = ['Quick install', 'Catalog', 'Set up a task', 'Installed models', 'Runtimes & Setup', 'Verify offline library'];
  const preset = startInSetup === 'everything' || startInSetup === 'essentials' || startInSetup === 'recommended' || startInSetup === 'custom' ? startInSetup : null;
  const [section, setSection] = useState<ModelSection>(startInSetup != null && !preset ? 'Set up a task' : 'Quick install');
  const [setupChoice,setSetupChoice]=useState(preset ? '' : startInSetup ?? '');
  function showSetup(id: string) {
    setSetupChoice(id);
    setSection('Set up a task');
    document.getElementById('wb-main')?.scrollTo(0, 0);
  }
  const [models, setModels] = useState<Model[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | 'available' | 'loaded' | 'unavailable'>('all');
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      setModels(await api<Model[]>('/models'));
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
      toast.push('Model inventory refreshed', 'ok');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const list = models ?? [];
  const availableCount = list.filter((m) => m.available).length;
  const loadedInstances = list.reduce((sum, m) => sum + m.instances.length, 0);
  const totalBytes = list.reduce((sum, m) => sum + (Number.isFinite(m.bytes) ? m.bytes : 0), 0);

  const needle = query.trim().toLowerCase();
  const filtered = list.filter((m) => {
    if (stateFilter === 'available' && !m.available) return false;
    if (stateFilter === 'loaded' && m.instances.length === 0) return false;
    if (stateFilter === 'unavailable' && m.available) return false;
    if (!needle) return true;
    return [m.name, m.family, m.runtime, m.format, m.id, ...m.operations]
      .join(' ')
      .toLowerCase()
      .includes(needle);
  });

  return (
    <section className="wb-stack-lg" aria-label="Models">
      <nav className="wb-segmented" aria-label="Model sections" style={{ alignSelf: 'flex-start' }}>
        {sections.map((label) => (
          <button
            key={label}
            type="button"
            aria-pressed={section === label}
            className={`wb-seg-btn${section === label ? ' active' : ''}`}
            onClick={() => setSection(label)}
          >
            {label}
          </button>
        ))}
      </nav>
      {section === 'Quick install' && <QuickInstall initial={preset ?? 'recommended'} onReady={onReady}
        onChanged={() => { void load(); onStatusChanged?.(); }}
        onVerify={id => { setSetupChoice(id); setSection('Verify offline library'); document.getElementById('wb-main')?.scrollTo(0, 0); }} />}
      {section === 'Runtimes & Setup' && (
        <ConnectionsView
          onTask={showSetup}
          onChanged={() => {
            void load();
            onStatusChanged?.();
          }}
        />
      )}
      {section === 'Catalog' && <CatalogSection refreshInventory={() => void inspect()} onTask={showSetup} />}
      {(section === 'Set up a task' || section === 'Verify offline library') &&
        <TaskSetup key={setupChoice} initialChoice={setupChoice} verifyOnly={section === 'Verify offline library'} onReady={onReady} />}
      {section === 'Installed models' && <>
      <div className="wb-kpi-grid">
        <div className="wb-kpi">
          <div className="wb-kpi-label">Discovered models</div>
          <div className="wb-kpi-value">{models ? list.length : '—'}</div>
        </div>
        <div className="wb-kpi">
          <div className="wb-kpi-label">Available locally</div>
          <div className="wb-kpi-value" style={{ color: 'var(--ok)' }}>
            {models ? availableCount : '—'}
          </div>
        </div>
        <div className="wb-kpi">
          <div className="wb-kpi-label">Loaded instances</div>
          <div className="wb-kpi-value" style={{ color: loadedInstances > 0 ? 'var(--accent)' : undefined }}>
            {models ? loadedInstances : '—'}
          </div>
        </div>
        <div className="wb-kpi">
          <div className="wb-kpi-label">Indexed weight footprint</div>
          <div className="wb-kpi-value">{models ? fmtBytes(totalBytes) : '—'}</div>
        </div>
      </div>

      <div className="wb-stack">
        <div className="wb-toolbar" style={{ marginBottom: 0 }}>
          <div className="wb-segmented" role="group" aria-label="Filter models by state">
            {(
              [
                ['all', 'All', list.length],
                ['available', 'Available', availableCount],
                ['loaded', 'Loaded', list.filter((m) => m.instances.length > 0).length],
                ['unavailable', 'Unavailable', list.length - availableCount],
              ] as const
            ).map(([k, label, count]) => (
              <button
                key={k}
                type="button"
                className="wb-seg-btn"
                aria-pressed={stateFilter === k}
                onClick={() => setStateFilter(k)}
              >
                <span>{label}</span>
                {models && <span className="wb-seg-count">{count}</span>}
              </button>
            ))}
          </div>

          <div className="wb-row" style={{ flex: 1, justifyContent: 'flex-end', minWidth: 220 }}>
            <div className="wb-search-wrap" style={{ maxWidth: 290 }}>
              <MagnifyingGlass size={14} className="wb-search-icon" aria-hidden="true" />
              <input
                className="wb-input"
                type="search"
                aria-label="Filter models"
                placeholder="Search models…"
                title="Search by model, runtime, or operation"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  className="wb-search-clear"
                  aria-label="Clear model search"
                  onClick={() => setQuery('')}
                >
                  <X size={12} weight="bold" />
                </button>
              )}
            </div>
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-sm"
              disabled={busy}
              onClick={() => void inspect()}
            >
              <ArrowsClockwise size={14} />
              <span>{busy ? 'Inspecting…' : 'Refresh inventory'}</span>
            </button>
          </div>
        </div>

        <ErrorNote error={error} />

        {!models ? (
          <SkeletonList count={4} />
        ) : models.length === 0 ? (
          <Empty
            icon={<Cube size={20} />}
            title="No local models discovered"
            text="Start LM Studio, connect a local runtime binding, or add a model directory in Settings, then refresh inventory."
          />
        ) : filtered.length === 0 ? (
          <Empty
            compact
            icon={<MagnifyingGlass size={18} />}
            text="No models match the current search and status filter."
          />
        ) : (
          <div
            className="wb-table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Local model inventory"
          >
            <table className="wb-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Runtime</th>
                  <th scope="col">Format</th>
                  <th scope="col">Size</th>
                  <th scope="col">State</th>
                  <th scope="col">Operations</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((m) => {
                  const isOpen = open === m.id;
                  return (
                    <React.Fragment key={m.id}>
                      <tr className="wb-table-row">
                        <td data-label="Name">
                          <button
                            type="button"
                            className="wb-model-trigger"
                            aria-expanded={isOpen}
                            onClick={() => setOpen((v) => (v === m.id ? null : m.id))}
                          >
                            {isOpen ? (
                              <CaretDown size={13} weight="bold" />
                            ) : (
                              <CaretRight size={13} weight="bold" />
                            )}
                            <span>{m.name}</span>
                          </button>
                          {m.family && m.family !== m.name && (
                            <div className="wb-muted" style={{ fontSize: 'var(--text-meta)', paddingLeft: 19 }}>
                              {m.family}
                            </div>
                          )}
                        </td>
                        <td data-label="Runtime">
                          <span className="wb-badge">{m.runtime}</span>
                        </td>
                        <td data-label="Format" className="wb-mono" style={{ fontSize: 'var(--text-meta)' }}>
                          {m.format}
                        </td>
                        <td data-label="Size" className="wb-mono wb-tabular" style={{ fontSize: 'var(--text-small)' }}>
                          {fmtBytes(m.bytes)}
                        </td>
                        <td data-label="State">
                          {m.available ? (
                            <span className={`wb-badge ${m.instances.length > 0 ? 'accent' : 'ok'}`}>
                              <CheckCircle size={12} weight="fill" />
                              <span>
                                Available ({m.instances.length} loaded)
                              </span>
                            </span>
                          ) : (
                            <span className="wb-badge bad" title={m.reason}>
                              <WarningCircle size={12} weight="fill" />
                              <span>Unavailable{m.reason ? ` — ${m.reason}` : ''}</span>
                            </span>
                          )}
                        </td>
                        <td data-label="Operations">
                          <div className="wb-row" style={{ gap: 4 }}>
                            {m.operations.length ? (
                              m.operations.map((op) => (
                                <span key={op} className="wb-badge wb-mono" style={{ fontSize: 'var(--text-meta)' }}>
                                  {op}
                                </span>
                              ))
                            ) : (
                              <span className="wb-muted wb-text-meta">
                                Not yet evaluated
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="wb-table-expand">
                          <td colSpan={6}>
                            <dl className="wb-detail-grid">
                              <div className="wb-detail-item">
                                <dt>Model ID</dt>
                                <dd className="wb-row" style={{ gap: 6 }}>
                                  <span>{m.id}</span>
                                  <CopyButton text={m.id} label="Copy ID" size="xs" />
                                </dd>
                              </div>
                              <div className="wb-detail-item">
                                <dt>Context length</dt>
                                <dd>{m.context ? m.context.toLocaleString() + ' tokens' : 'Unknown'}</dd>
                              </div>
                              <div className="wb-detail-item">
                                <dt>Path</dt>
                                <dd>{m.path}</dd>
                              </div>
                              <div className="wb-detail-item">
                                <dt>Fingerprint</dt>
                                <dd>{m.fingerprint}</dd>
                              </div>
                              <div className="wb-detail-item">
                                <dt>Instances</dt>
                                <dd>
                                  {m.instances.length
                                    ? m.instances
                                        .map((i) => `${i.id} (ctx ${i.context ?? '?'}, ${i.owner})`)
                                        .join('; ')
                                    : 'None loaded'}
                                </dd>
                              </div>
                            </dl>
                            {m.projectorCandidate && (m.projector?<p>Verified image projector · {m.projector.split('/').pop()}</p>:
                              <button className="wb-btn wb-btn-secondary" disabled={busy} onClick={async()=>{setBusy(true);try{await api('/models/'+encodeURIComponent(m.id)+'/verify-projector',{});await load()}catch(e){setError(errMsg(e))}finally{setBusy(false)}}}>Verify local vision projector</button>)}
                            <Probe id={m.id} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      </>}
    </section>
  );
}
