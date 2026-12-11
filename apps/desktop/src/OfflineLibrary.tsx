import { useCallback, useEffect, useState } from 'react';
import { api, chooseDirectory, upload } from './api';
import { errMsg } from './types';
import { ErrorNote } from './ui';

interface SmokeOutcome {
  state: 'passed' | 'failed' | 'skipped';
  jobId?: string;
  modelId?: string;
  detail: string;
  needsInput?: boolean;
}

interface TaskReport {
  id: string;
  name: string;
  ok: boolean;
  issues: string[];
  missing: string[];
  smoke: SmokeOutcome;
}

interface ScanRecord {
  id: string;
  directory: string;
  tasks: string[];
  state: 'scanning' | 'ready' | 'failed' | 'cancelled' | 'interrupted';
  phase: string;
  completed: number;
  total: number;
  error: string;
  reports: TaskReport[];
}

interface Snapshot {
  directory: string;
  scan: ScanRecord | null;
  results: Record<string, TaskReport>;
}

interface SetupTask {
  id: string;
  name: string;
}

const MAX_TASKS = 8;

export function OfflineLibrary({ initialTask, tasks }: { initialTask?: string; tasks: SetupTask[] }): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [selected, setSelected] = useState<string[]>(() => (initialTask ? [initialTask] : []));
  const [directory, setDirectory] = useState('');
  const [assetId, setAssetId] = useState('');
  const [sources,setSources]=useState<{id:string;path:string}[]>([]);
  const [sourceId,setSourceId]=useState('');
  useEffect(()=>{if(selected.includes('studio:search'))void api<{id:string;path:string}[]>('/knowledge').then(setSources).catch(e=>setError(errMsg(e)))},[selected]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const scan = snapshot?.scan ?? null;
  const scanning = scan?.state === 'scanning';

  const load = useCallback(async () => {
    const next = await api<Snapshot>('/offline-library');
    setSnapshot(next);
    if (!directory) setDirectory(next.scan?.directory || next.directory);
  }, [directory]);

  useEffect(() => {
    void load().catch((e) => setError(errMsg(e)));
  }, [load]);

  useEffect(() => {
    if (initialTask) setSelected((prev) => (prev.includes(initialTask) ? prev : [...prev, initialTask].slice(0, MAX_TASKS)));
  }, [initialTask]);

  useEffect(() => {
    if (!scanning) return;
    let closed = false;
    let timer: number;
    async function poll() {
      try {
        const next = await api<Snapshot>('/offline-library');
        if (closed) return;
        setSnapshot(next);
        if (next.scan?.state !== 'scanning') return;
      } catch (e) {
        if (!closed) setError(errMsg(e));
      }
      if (!closed) timer = window.setTimeout(poll, 1200);
    }
    timer = window.setTimeout(poll, 600);
    return () => {
      closed = true;
      window.clearTimeout(timer);
    };
  }, [scanning]);

  async function act(action: () => Promise<void>) {
    setWorking(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setWorking(false);
    }
  }

  function toggle(id: string) {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((t) => t !== id);
      return [...prev, id].slice(0, MAX_TASKS);
    });
  }

  async function pickDrive() {
    const chosen = await chooseDirectory();
    if (chosen) setDirectory(chosen);
  }

  async function start() {
    if (!selected.length || !directory) return;
    const next = await api<ScanRecord>('/offline-library/start', { tasks: selected, directory,assetId:assetId||undefined,sourceId:sourceId||undefined });
    setSnapshot((prev) => (prev ? { ...prev, scan: next } : prev));
  }

  async function cancel() {
    if (!scan) return;
    await api('/offline-library/cancel', { id: scan.id });
    const next = await api<Snapshot>('/offline-library');
    setSnapshot(next);
  }

  async function recheck() {
    await load();
    await start();
  }

  async function uploadInput(file: File) {
    const saved = await upload(file);
    setAssetId(saved.id);
  }

  const reports = scan?.reports ?? [];
  const showResults = reports.length > 0 || scan?.state === 'ready';

  return (
    <section className="wb-surface wb-stack" aria-labelledby="offline-verify-title">
      <h2 id="offline-verify-title" style={{ margin: 0 }}>
        Verify offline library
      </h2>
      <p className="wb-hint" style={{ margin: 0 }}>
        Check selected tasks on the chosen drive without downloading, changing settings, or accepting licenses. Verification reads pinned file sizes and hashes, then runs a
        small local smoke job only after files pass.
      </p>
      <ErrorNote error={error || null} />
      <div className="wb-row">
        <span>
          <strong>Library drive</strong>
          <br />
          <span className="wb-mono wb-hint">{directory || 'Choose a connected drive folder…'}</span>
        </span>
        <button type="button" className="wb-btn wb-btn-secondary" disabled={working || scanning} onClick={() => void act(pickDrive)}>
          Choose drive or folder…
        </button>
      </div>
      <fieldset className="wb-stack" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="wb-hint">Tasks to verify (up to {MAX_TASKS})</legend>
        {tasks.map((t) => (
          <label key={t.id} style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
            <input type="checkbox" checked={selected.includes(t.id)} disabled={working || scanning} onChange={() => toggle(t.id)} />
            <span>
              {t.name} <span className="wb-mono wb-hint">{t.id}</span>
            </span>
          </label>
        ))}
        {!tasks.length && <span className="wb-hint">Loading tasks…</span>}
      </fieldset>
      <label className="wb-field">
        Optional input for tasks that need a file (image, audio, or document)
        <span className="wb-row">
          <input
            className="wb-input wb-mono"
            value={assetId}
            onChange={(e) => setAssetId(e.target.value)}
            placeholder="asset id from Media, or upload a small file"
          />
          <label className="wb-btn wb-btn-secondary">
            Upload small file…
            <input
              type="file"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void act(() => uploadInput(file));
              }}
            />
          </label>
        </span>
      </label>
      {selected.includes('studio:search')&&<label className="wb-field">Knowledge folder for search<select value={sourceId} onChange={e=>setSourceId(e.target.value)}><option value="">Select an indexed folder</option>{sources.map(s=><option key={s.id} value={s.id}>{s.path||s.id}</option>)}</select></label>}
      {scan && (
        <div role="status" aria-live="polite">
          <strong>
            {scan.phase} · {scan.completed} of {scan.total}
          </strong>
          {scanning && <progress aria-label={scan.phase} />}
          {scan.error && <p>{scan.error}</p>}
        </div>
      )}
      <div className="wb-row">
        {scanning ? (
          <button type="button" className="wb-btn" disabled={working} onClick={() => void act(cancel)}>
            Cancel verification
          </button>
        ) : (
          <>
            <button
              type="button"
              className="wb-btn wb-btn-primary"
              disabled={working || scanning || !selected.length || !directory}
              onClick={() => void act(start)}
            >
              {working ? 'Starting…' : 'Verify offline library'}
            </button>
            {scan && scan.state !== 'scanning' && (
              <button type="button" className="wb-btn wb-btn-secondary" disabled={working || !selected.length || !directory} onClick={() => void act(recheck)}>
                Recheck
              </button>
            )}
          </>
        )}
      </div>
      {showResults && (
        <ul className="wb-list">
          {reports.map((r) => (
            <li key={r.id} className="wb-card">
              <div className="wb-row-between">
                <strong>{r.name}</strong>
                <span className={'wb-badge ' + (r.ok ? 'ok' : r.smoke.state === 'skipped' ? '' : 'warn')}>{r.ok ? 'Verified' : 'Needs attention'}</span>
              </div>
              <div className="wb-mono wb-hint">{r.id}</div>
              {r.missing.length > 0 && (
                <div>
                  <strong>Missing or wrong-sized files</strong>
                  <ul>
                    {r.missing.map((m) => (
                      <li key={m} className="wb-mono">
                        {m}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {r.issues.length > 0 && (
                <ul>
                  {r.issues.map((issue, i) => (
                    <li key={i}>{issue}</li>
                  ))}
                </ul>
              )}
              <p>
                Smoke: <strong>{r.smoke.state}</strong> · {r.smoke.detail}
                {r.smoke.modelId && <span className="wb-mono wb-hint"> · {r.smoke.modelId}</span>}
              </p>
              {r.smoke.needsInput && <p className="wb-hint">Add a small file above and run Verify again, or use Verify on a task that runs inline.</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
