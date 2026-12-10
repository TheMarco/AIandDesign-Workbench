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
import { api, chooseDirectory } from '../api';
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
  TERMINAL,
  usePollJob,
  type CatalogDownload,
  type CatalogEntry,
  type DownloadTrack,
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

function CatalogSection(): React.JSX.Element {
  const [entries, setEntries] = useState<CatalogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tracks, setTracks] = useState<DownloadTrack[]>([]);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      setEntries(await api<CatalogEntry[]>('/catalog'));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!tracks.some((t) => !TERMINAL.has(t.state))) return;
    const timer = setInterval(async () => {
      const next = await Promise.all(
        tracks.map(async (t) => {
          if (TERMINAL.has(t.state)) return t;
          try {
            const d = await api<CatalogDownload>(`/catalog/download/${t.id}`);
            return {
              ...t,
              state: d.state,
              bytes: d.bytes ?? t.bytes,
              file: d.file ?? t.file,
              error: d.error ?? null,
            };
          } catch {
            return t;
          }
        }),
      );
      setTracks(next);
    }, 2000);
    return () => clearInterval(timer);
  }, [tracks]);

  async function download(repo: string): Promise<void> {
    setError(null);
    try {
      const directory = await chooseDirectory();
      if (!directory) return;
      setBusy(true);
      const d = await api<{ id: string; state: string }>('/catalog/download', {
        repo,
        directory,
        idempotencyKey: crypto.randomUUID(),
      });
      setTracks((prev) => [...prev, { repo, id: d.id, state: d.state }]);
      toast.push(`Download started for ${repo}`, 'ok');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string): Promise<void> {
    setError(null);
    try {
      await api(`/catalog/download/${id}/cancel`, {});
      toast.push('Download cancellation requested');
    } catch (e) {
      setError(errMsg(e));
    }
  }

  return (
    <section className="wb-surface wb-stack" aria-label="Model catalog">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <Package size={16} />
            <span>Catalog</span>
          </h2>
          <p className="wb-section-desc">
            Pinned publisher revisions verified by component checksums. Downloading and inference are separate actions.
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

      {!entries ? (
        <SkeletonList count={2} />
      ) : entries.length === 0 ? (
        <Empty compact icon={<Package size={18} />} text="Catalog is empty." />
      ) : (
        <div className="wb-grid-2">
          {entries.map((e) => (
            <div key={`${e.repo}@${e.revision}`} className="wb-card wb-stack-sm">
              <div className="wb-row-between" style={{ alignItems: 'flex-start' }}>
                <strong className="wb-mono" style={{ fontSize: 12.75, wordBreak: 'break-word' }}>
                  {e.repo}
                </strong>
                {e.gated && (
                  <span className="wb-badge warn">
                    <LockSimple size={11} /> Gated
                  </span>
                )}
              </div>
              <div className="wb-row wb-tabular" style={{ gap: 6, fontSize: 12 }}>
                <span className="wb-badge wb-mono">rev {String(e.revision).slice(0, 10)}</span>
                <span className="wb-badge">{fmtBytes(e.bytes)}</span>
                <span className="wb-badge">{e.license}</span>
                {typeof e.components === 'number' && (
                  <span className="wb-badge">{e.components} files</span>
                )}
              </div>
              <div style={{ marginTop: 'auto', paddingTop: 6 }}>
                <button
                  type="button"
                  className="wb-btn wb-btn-secondary wb-btn-xs"
                  disabled={busy}
                  onClick={() => void download(e.repo)}
                >
                  <CloudArrowDown size={14} />
                  <span>Download…</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {tracks.length > 0 && (
        <div className="wb-stack-sm" style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <h3 className="wb-section-title" style={{ fontSize: 13 }}>Downloads</h3>
          <ul className="wb-list">
            {tracks.map((t) => (
              <li key={t.id} className="wb-card wb-row-between">
                <div style={{ minWidth: 0 }}>
                  <div className="wb-row" style={{ gap: 8 }}>
                    <strong className="wb-mono" style={{ fontSize: 12.5 }}>{t.repo}</strong>
                    <span className={`wb-badge ${t.state === 'complete' ? 'ok' : t.state === 'failed' ? 'bad' : 'accent'}`}>
                      {t.state}
                    </span>
                    {t.bytes != null && (
                      <span className="wb-muted wb-tabular" style={{ fontSize: 12 }}>
                        {fmtBytes(t.bytes)}
                      </span>
                    )}
                  </div>
                  {t.file && (
                    <div className="wb-mono wb-muted" style={{ fontSize: 11.5, marginTop: 4, wordBreak: 'break-all' }}>
                      {t.file}
                    </div>
                  )}
                  {t.error && <ErrorNote error={t.error} />}
                </div>
                {!TERMINAL.has(t.state) && (
                  <button
                    type="button"
                    className="wb-btn wb-btn-danger wb-btn-xs"
                    onClick={() => void cancel(t.id)}
                  >
                    <Stop size={12} weight="fill" />
                    <span>Cancel</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function ModelsView(): React.JSX.Element {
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
                placeholder="Search model, runtime, operation…"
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
                            <div className="wb-muted" style={{ fontSize: 11.5, paddingLeft: 19 }}>
                              {m.family}
                            </div>
                          )}
                        </td>
                        <td data-label="Runtime">
                          <span className="wb-badge">{m.runtime}</span>
                        </td>
                        <td data-label="Format" className="wb-mono" style={{ fontSize: 12 }}>
                          {m.format}
                        </td>
                        <td data-label="Size" className="wb-mono wb-tabular" style={{ fontSize: 12.25 }}>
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
                                <span key={op} className="wb-badge wb-mono" style={{ fontSize: 11 }}>
                                  {op}
                                </span>
                              ))
                            ) : (
                              <span className="wb-muted" style={{ fontSize: 12 }}>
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

      <CatalogSection />
    </section>
  );
}
