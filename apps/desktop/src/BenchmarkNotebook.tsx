import { useCallback, useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Notebook } from '@phosphor-icons/react';
import { api } from './api';
import { errMsg, fmtDate } from './types';
import { Empty, ErrorNote, SkeletonList } from './ui';

export interface BenchmarkRow {
  stageId: string;
  jobId?: string | null;
  operation?: string | null;
  prompt?: string | null;
  at?: string | null;
  model?: string | null;
  runtime?: string | null;
  fingerprint?: string | null;
  runtimeBuild?: string | null;
  profile?: string | null;
  elapsedMs?: number | null;
  firstTokenMs?: number | null;
  promptTokens?: number | null;
  generationTokens?: number | null;
  promptTokensPerSecond?: number | null;
  generationTokensPerSecond?: number | null;
  peakSystemUsedBytes?: number | null;
  warm?: boolean | null;
  matched?: boolean | null;
  finish?: string | null;
  [extra: string]: unknown;
}

interface BenchmarksResponse {
  rows?: BenchmarkRow[] | null;
}

const UNAVAILABLE = 'Unavailable';

function ms(n: unknown): string {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return UNAVAILABLE;
  if (n < 1000) return `${Math.round(n)} ms`;
  return `${(n / 1000).toFixed(2)} s`;
}

function tps(n: unknown): string {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return UNAVAILABLE;
  return `${(Math.round(n * 10) / 10).toFixed(1)} tok/s`;
}

function bytes(n: unknown): string {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return UNAVAILABLE;
  if (n < 1024) return `${Math.round(n)} B`;
  const u = ['KiB', 'MiB', 'GiB', 'TiB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${u[i]}`;
}

function tokens(n: unknown): string {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? String(Math.round(n)) : UNAVAILABLE;
}

function text(v: unknown): string {
  return typeof v === 'string' && v.trim() ? v.trim() : UNAVAILABLE;
}

function qualityOf(row: BenchmarkRow): string {
  if(typeof row.matched==='boolean')return row.matched?'Exact match':'Mismatch';
  return UNAVAILABLE;
}

function entryLabel(row: BenchmarkRow, index: number): string {
  const model = typeof row.name==='string' ? row.name : typeof row.model === 'string' && row.model.trim() ? row.model.trim() : 'Unknown model';
  const prompt = typeof row.prompt === 'string' && row.prompt.trim() ? row.prompt.trim().slice(0, 60) : null;
  return `#${index + 1} ${model}${prompt ? ` — ${prompt}` : ''}`;
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

const CSV_COLUMNS: { key: string; label: string; pick: (r: BenchmarkRow) => string }[] = [
  { key: 'at', label: 'at', pick: (r) => (typeof r.at === 'string' ? r.at : '') },
  { key: 'jobId', label: 'job_id', pick: (r) => (typeof r.jobId === 'string' ? r.jobId : '') },
  { key: 'operation', label: 'operation', pick: (r) => (typeof r.operation === 'string' ? r.operation : '') },
  { key: 'model', label: 'model', pick: (r) => (typeof r.model === 'string' ? r.model : '') },
  { key: 'runtime', label: 'runtime', pick: (r) => (typeof r.runtime === 'string' ? r.runtime : '') },
  { key: 'profile', label: 'profile', pick: (r) => (typeof r.profile === 'string' ? r.profile : '') },
  { key: 'runtimeBuild', label: 'runtime_build', pick: (r) => (typeof r.runtimeBuild === 'string' ? r.runtimeBuild : '') },
  { key: 'fingerprint', label: 'fingerprint', pick: (r) => (typeof r.fingerprint === 'string' ? r.fingerprint : '') },
  { key: 'elapsedMs', label: 'latency_ms', pick: (r) => (typeof r.elapsedMs === 'number' ? String(r.elapsedMs) : '') },
  { key: 'firstTokenMs', label: 'ttft_ms', pick: (r) => (typeof r.firstTokenMs === 'number' ? String(r.firstTokenMs) : '') },
  { key: 'promptTokens', label: 'prompt_tokens', pick: (r) => (typeof r.promptTokens === 'number' ? String(r.promptTokens) : '') },
  { key: 'generationTokens', label: 'generation_tokens', pick: (r) => (typeof r.generationTokens === 'number' ? String(r.generationTokens) : '') },
  { key: 'promptTps', label: 'prompt_tok_per_s', pick: (r) => (typeof r.promptTokensPerSecond === 'number' ? String(r.promptTokensPerSecond) : '') },
  { key: 'genTps', label: 'decode_tok_per_s', pick: (r) => (typeof r.generationTokensPerSecond === 'number' ? String(r.generationTokensPerSecond) : '') },
  { key: 'peakMem', label: 'peak_sampled_system_memory_bytes', pick: (r) => (typeof r.peakSystemUsedBytes === 'number' ? String(r.peakSystemUsedBytes) : '') },
  { key: 'warm', label: 'warm', pick: (r) => (typeof r.warm === 'boolean' ? String(r.warm) : '') },
  { key: 'matched', label: 'matched', pick: (r) => (typeof r.matched === 'boolean' ? String(r.matched) : '') },
  { key: 'finish', label: 'finish', pick: (r) => (typeof r.finish === 'string' ? r.finish : '') },
  { key: 'quality', label: 'quality', pick: (r) => { const q = qualityOf(r); return q === UNAVAILABLE ? '' : q; } },
  { key: 'prompt', label: 'prompt', pick: (r) => (typeof r.prompt === 'string' ? r.prompt : '') },
];

function toCSV(rows: BenchmarkRow[]): string {
  const head = CSV_COLUMNS.map((c) => c.label).join(',');
  const lines = rows.map((r) => CSV_COLUMNS.map((c) => csvCell(c.pick(r))).join(','));
  return [head, ...lines].join('\n') + '\n';
}

function mdCell(v: string): string {
  return v.replace(/\|/g, '\\|').replace(/\n+/g, ' ');
}

function toMarkdown(rows: BenchmarkRow[]): string {
  const head = ['Entry', 'Latency', 'TTFT', 'Prompt', 'Decode', 'Peak system mem', 'Quality', 'Cache', 'Profile', 'Runtime build', 'Fingerprint'];
  const sep = head.map(() => '---');
  const lines = rows.map((r, i) => [
    mdCell(entryLabel(r, i)),
    mdCell(ms(r.elapsedMs)),
    mdCell(ms(r.firstTokenMs)),
    mdCell(tps(r.promptTokensPerSecond)),
    mdCell(tps(r.generationTokensPerSecond)),
    mdCell(bytes(r.peakSystemUsedBytes)),
    mdCell(qualityOf(r)),
    mdCell(typeof r.warm === 'boolean' ? (r.warm ? 'Warm' : 'Cold') : UNAVAILABLE),
    mdCell(text(r.profile)),
    mdCell(text(r.runtimeBuild)),
    mdCell(text(r.fingerprint)),
  ].join(' | '));
  return ['# Benchmark notebook export', '', `Exported ${new Date().toISOString()}`, '', `| ${head.join(' | ')} |`, `| ${sep.join(' | ')} |`, ...lines.map((l) => `| ${l} |`), ''].join('\n');
}

async function saveReport(name: string, content: string): Promise<'native' | 'download' | 'cancelled'> {
  if (isTauri()) {
    const saved = await invoke<boolean>('save_output', new TextEncoder().encode(content), {
      headers: { 'x-output-name': encodeURIComponent(name) },
    });
    return saved ? 'native' : 'cancelled';
  }
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return 'download';
}

export function BenchmarkNotebook({ active }: { active: boolean }): React.JSX.Element {
  const [rows, setRows] = useState<BenchmarkRow[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    try {
      const raw = await api<BenchmarksResponse | BenchmarkRow[]>('/benchmarks');
      const list = Array.isArray(raw) ? raw : Array.isArray(raw.rows) ? raw.rows : [];
      setRows(list);
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Refresh while an evaluation run is active so new samples appear;
  // idle notebook makes no polling requests.
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(t);
  }, [active, load]);

  // Preserve selected samples when new results arrive.
  useEffect(() => {
    if (!rows) return;
    setSelected((prev) => prev.filter((id) => rows.some(r => r.stageId === id)));
  }, [rows]);

  function toggle(i: string): void {
    setSelected((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]));
  }

  async function exportAs(kind: 'json' | 'csv' | 'md'): Promise<void> {
    if (!rows || selected.length === 0 || exporting) return;
    const picked = rows.filter(r => selected.includes(r.stageId));
    const name = `benchmark-${stamp()}.${kind}`;
    const content = kind === 'json' ? JSON.stringify(picked, null, 2) + '\n' : kind === 'csv' ? toCSV(picked) : toMarkdown(picked);
    setExporting(true);
    setNotice(null);
    try {
      const how = await saveReport(name, content);
      setNotice(how === 'cancelled' ? null : how === 'native' ? `Saved ${name}.` : `Downloaded ${name}.`);
    } catch (e) {
      setNotice(null);
      setError(errMsg(e));
    } finally {
      setExporting(false);
    }
  }

  const list = rows ?? [];
  const picked = list.flatMap((r,i) => selected.includes(r.stageId) ? [i] : []);

  return (
    <section className="wb-surface wb-stack" id="wb-performance-notebook" tabIndex={-1} aria-label="Performance notebook">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <Notebook size={16} />
            <span>Performance notebook</span>
          </h2>
          <p className="wb-section-desc">
            Retained benchmark samples, most recent first. Select entries — including different examples
            from one run — to compare side by side and export.
          </p>
        </div>
        {rows && <span className="wb-badge wb-tabular">{rows.length} samples</span>}
      </div>

      <div className="wb-row">
        <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm" onClick={() => void load()}>
          <span>Refresh</span>
        </button>
        {list.length > 0 && (
          <>
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-btn-xs"
              onClick={() => setSelected(list.map(r => r.stageId))}
            >
              Select all
            </button>
            {selected.length > 0 && (
              <button type="button" className="wb-btn wb-btn-ghost wb-btn-xs" onClick={() => setSelected([])}>
                Clear
              </button>
            )}
          </>
        )}
      </div>

      <ErrorNote error={error} />
      {notice && <p className="wb-muted" role="status" style={{ margin: 0 }}>{notice}</p>}

      {!rows ? (
        <SkeletonList count={3} />
      ) : list.length === 0 ? (
        <Empty
          icon={<Notebook size={20} />}
          title="No benchmark samples yet"
          text="Run a comparison above; retained performance samples will appear here for comparison."
        />
      ) : (
        <div className="wb-stack-sm">
          <ol className="wb-list" style={{ maxHeight: 320, overflowY: 'auto' }}>
            {list.map((r, i) => {
              const checked = selected.includes(r.stageId);
              return (
                <li key={`${typeof r.jobId === 'string' ? r.jobId : 'job'}-${typeof r.at === 'string' ? r.at : i}-${i}`} className="wb-card" style={checked ? { borderColor: 'var(--accent)' } : undefined}>
                  <label className="wb-check-card" style={{ border: 0, padding: 0 }}>
                    <input type="checkbox" checked={checked} onChange={() => toggle(r.stageId)} aria-label={`Select ${entryLabel(r, i)}`} />
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span className="wb-check-card-title">{text(r.model)}{typeof r.runtime === 'string' && r.runtime.trim() ? ` · ${r.runtime.trim()}` : ''}</span>
                      <span className="wb-check-card-sub">
                        {typeof r.at === 'string' && r.at ? fmtDate(r.at) : 'Unknown time'}
                        {' · '}latency {ms(r.elapsedMs)}{' · '}TTFT {ms(r.firstTokenMs)}
                        {typeof r.jobId === 'string' && r.jobId ? ` · ${r.jobId.slice(0, 8)}` : ''}
                      </span>
                      {typeof r.prompt === 'string' && r.prompt.trim() ? (
                        <span className="wb-check-card-sub" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {r.prompt.trim().slice(0, 140)}
                        </span>
                      ) : null}
                    </span>
                  </label>
                </li>
              );
            })}
          </ol>

          {picked.length > 0 ? (
            <div style={{ overflowX: 'auto' }}>
              <table className="run-insights-table" style={{ minWidth: 560 }}>
                <caption>
                  Side-by-side comparison of {picked.length} selected {picked.length === 1 ? 'entry' : 'entries'}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Metric</th>
                    {picked.map((i) => (
                      <th key={i} scope="col">{entryLabel(list[i], i)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr><th scope="row">Latency</th>{picked.map((i) => <td key={i}>{ms(list[i].elapsedMs)}</td>)}</tr>
                  <tr><th scope="row">Time to first token</th>{picked.map((i) => <td key={i}>{ms(list[i].firstTokenMs)}</td>)}</tr>
                  <tr><th scope="row">Prompt throughput</th>{picked.map((i) => <td key={i}>{tps(list[i].promptTokensPerSecond)} ({tokens(list[i].promptTokens)} tokens)</td>)}</tr>
                  <tr><th scope="row">Decode throughput</th>{picked.map((i) => <td key={i}>{tps(list[i].generationTokensPerSecond)} ({tokens(list[i].generationTokens)} tokens)</td>)}</tr>
                  <tr><th scope="row">Peak sampled system memory</th>{picked.map((i) => <td key={i}>{bytes(list[i].peakSystemUsedBytes)}</td>)}</tr>
                  <tr><th scope="row">Quality</th>{picked.map((i) => <td key={i}>{qualityOf(list[i])}</td>)}</tr>
                  <tr><th scope="row">Cache</th>{picked.map((i) => <td key={i}>{typeof list[i].warm === 'boolean' ? (list[i].warm ? 'Warm' : 'Cold') : UNAVAILABLE}</td>)}</tr>
                  <tr><th scope="row">Matched</th>{picked.map((i) => <td key={i}>{typeof list[i].matched === 'boolean' ? (list[i].matched ? 'Yes' : 'No') : UNAVAILABLE}</td>)}</tr>
                  <tr><th scope="row">Finish</th>{picked.map((i) => <td key={i}>{text(list[i].finish)}</td>)}</tr>
                  <tr><th scope="row">Profile</th>{picked.map((i) => <td key={i}>{text(list[i].profile)}</td>)}</tr>
                  <tr><th scope="row">Runtime build</th>{picked.map((i) => <td key={i}>{text(list[i].runtimeBuild)}</td>)}</tr>
                  <tr><th scope="row">Fingerprint</th>{picked.map((i) => <td key={i}>{text(list[i].fingerprint)}</td>)}</tr>
                </tbody>
              </table>
            </div>
          ) : (
            <p className="wb-muted" style={{ margin: 0 }}>Select entries above to compare them here.</p>
          )}

          <div className="wb-row">
            <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm" disabled={selected.length === 0 || exporting} onClick={() => void exportAs('json')}>
              <span>{exporting ? 'Exporting…' : 'Export JSON'}</span>
            </button>
            <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm" disabled={selected.length === 0 || exporting} onClick={() => void exportAs('csv')}>
              <span>Export CSV</span>
            </button>
            <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm" disabled={selected.length === 0 || exporting} onClick={() => void exportAs('md')}>
              <span>Export Markdown</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
