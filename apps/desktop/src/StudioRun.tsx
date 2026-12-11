import React, { useEffect, useMemo, useState } from 'react';
import { api, request, upload } from './api';
import { MediaOutput } from './MediaOutput';
import { Empty, ErrorNote, JobFeedback, StatusNotice, useToast } from './ui';
import {
  STUDIO_TOOL_IDS,
  errMsg,
  isActive,
  studioOutputs,
  task,
  usePollJob,
  type AssetRec,
  type Job,
  type KnowledgeSource,
  type StudioToolStatus,
} from './types';

interface RawStatus {
  id?: string;
  tool?: string;
  name?: string;
  label?: string;
  input?: string;
  kind?: string;
  ready?: boolean | string;
  status?: string;
  reason?: string;
  detail?: string;
  gates?: string[];
  missing?: string[];
}

const TOOL_META: Record<string, { name: string; input: string }> = {
  'studio:mask': { name: 'Select a subject (SAM 2.1)', input: 'point-image' },
  'studio:depth': { name: 'Depth map', input: 'image' },
  'studio:document': { name: 'PDF/page to Markdown', input: 'document' },
  'studio:search': { name: 'Search project files', input: 'source' },
  'studio:transcribe': { name: 'Transcribe (Parakeet)', input: 'audio' },
  'studio:diarize': { name: 'Speakers + timestamps', input: 'audio' },
  'studio:stems': { name: 'Split stems', input: 'audio' },
  'studio:midi': { name: 'Audio to MIDI', input: 'audio' },
  'studio:mesh': { name: 'Image to mesh', input: 'image' },
  'studio:krea': { name: 'Create image (Krea)', input: 'prompt' },
  'studio:wan': { name: 'Short video (Wan)', input: 'prompt-image' },
  'studio:ltx': { name: 'Video with sound (LTX-2.3)', input: 'prompt-image' },
  'studio:upscale': { name: 'Upscale 4× (Real-ESRGAN)', input: 'image' },
  'studio:denoise': { name: 'Clean up speech (DeepFilterNet3)', input: 'audio' },
  'studio:h3': { name: 'Video with sound (MiniMax H3 FL2VA)', input: 'prompt-image' },
  'studio:ideogram': { name: 'Create/edit image (Ideogram 4.6 Dev)', input: 'prompt-image' },
};

const VIDEO_FRAME_TOOLS: ReadonlySet<string> = new Set(['studio:wan', 'studio:ltx', 'studio:h3']);

const GENERIC_DIMS = { width: '512', height: '512', steps: '', frames: '17' };
const TOOL_DEFAULTS: Record<string, { width: string; height: string; steps: string; frames: string }> = {
  'studio:h3': { width: '1344', height: '768', steps: '50', frames: '124' },
  'studio:ideogram': { width: '', height: '', steps: '', frames: '' },
};

function normalizeSetup(raw: unknown): StudioToolStatus[] {
  const list = (raw as {tasks?: unknown})?.tasks;
  if (!Array.isArray(list)) return [];
  const out: StudioToolStatus[] = [];
  for (const item of list) {
    const r = item as RawStatus;
    const tail = String(r.id ?? r.tool ?? '');
    const id = tail.startsWith('studio:') ? tail : tail ? `studio:${tail}` : '';
    if (!Object.hasOwn(TOOL_META,id)) continue;
    const meta = TOOL_META[id];
    const ready =
      (r as {installed?:boolean}).installed === true || r.ready === true || r.status === 'ready' || r.status === 'verified';
    out.push({
      id,
      name: String(r.name ?? r.label ?? meta?.name ?? id),
      input: String(r.input ?? r.kind ?? meta?.input ?? 'prompt'),
      ready,
      reason: ready
        ? undefined
        : String(r.reason ?? r.detail ?? r.status ?? `Open Models → Set up a task and choose “${r.name ?? meta.name}”.`),
      gates: Array.isArray(r.gates) ? r.gates : undefined,
      missing: Array.isArray(r.missing) ? r.missing : undefined,
    });
  }
  // Never fake readiness: only report tools the endpoint names. Fill gaps as not-ready.
  for (const id of STUDIO_TOOL_IDS) {
    if (!out.some((t) => t.id === id)) {
      out.push({ id, name: TOOL_META[id].name, input: TOOL_META[id].input, ready: false, reason: 'No setup report for this tool.' });
    }
  }
  return out.sort((a, b) => Number(b.ready) - Number(a.ready) || a.name.localeCompare(b.name));
}

function ClickPoint({ assetId, onPoint }: { assetId: string; onPoint: (x: number, y: number) => void }): React.JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let obj: string | null = null;
    request('/artifacts/' + encodeURIComponent(assetId) + '/content')
      .then((r) => r.blob())
      .then((b) => {
        if (!live) return;
        obj = URL.createObjectURL(b);
        setUrl(obj);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (obj) URL.revokeObjectURL(obj);
    };
  }, [assetId]);
  if (!url) return <span className="wb-muted">Loading preview…</span>;
  return (
    <button
      type="button"
      className="mo-thumbbutton"
      style={{ display: 'block', maxWidth: 360 }}
      onClick={(e) => {
        const img = (e.target as HTMLElement).closest('button')?.querySelector('img');
        const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
        const w = img?.naturalWidth ?? rect.width;
        const h = img?.naturalHeight ?? rect.height;
        onPoint(
          Math.max(0, Math.round(((e.clientX - rect.left) / rect.width) * w)),
          Math.max(0, Math.round(((e.clientY - rect.top) / rect.height) * h)),
        );
      }}
      aria-label="Click the subject to place the point (input pixels)"
    >
      <img className="mo-image" src={url} alt="Source for point selection" style={{ maxWidth: 360 }} />
    </button>
  );
}

export function StudioTools({ onDone, assets, onUploaded, initialTool, initialAsset }: {
  onDone: () => void;
  assets: AssetRec[] | null;
  onUploaded: () => void;
  initialTool?: string;
  initialAsset?: string;
}): React.JSX.Element {
  const [tools, setTools] = useState<StudioToolStatus[] | null>(null);
  const [toolId, setToolId] = useState(initialTool ?? '');
  const [prompt, setPrompt] = useState('');
  const [assetId, setAssetId] = useState(initialAsset ?? '');
  const [sourceId, setSourceId] = useState('');
  const [sources, setSources] = useState<KnowledgeSource[] | null>(null);
  const [x, setX] = useState('');
  const [y, setY] = useState('');
  const [width, setWidth] = useState('512');
  const [height, setHeight] = useState('512');
  const [steps, setSteps] = useState('');
  const [seed, setSeed] = useState('');
  const [frames, setFrames] = useState('17');
  const [jobId, setJobId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const job = usePollJob(jobId);
  const toast = useToast();

  useEffect(() => {
    let live = true;
    api<unknown>('/task-setup')
      .then((r) => { if (live) { setTools(normalizeSetup(r)); setError(null); } })
      .catch((e) => { if (live) { setTools(normalizeSetup([])); setError(errMsg(e)); } });
    api<KnowledgeSource[]>('/knowledge').then((s) => { if (live) setSources(s); }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (initialTool) setToolId(initialTool);
  }, [initialTool]);

  useEffect(() => {
    if (!toolId) return;
    const d = TOOL_DEFAULTS[toolId] ?? GENERIC_DIMS;
    setWidth(d.width);
    setHeight(d.height);
    setSteps(d.steps);
    setFrames(d.frames);
  }, [toolId]);

  const doneKey = job && !isActive(job) ? job.id : null;
  useEffect(() => {
    if (doneKey) onDone();
  }, [doneKey, onDone]);

  const tool = useMemo(() => tools?.find((t) => t.id === toolId) ?? null, [tools, toolId]);
  const input = tool?.input ?? 'prompt';
  const outputs = job ? studioOutputs(job) : [];
  const showText = Boolean(job?.output && job.output !== 'Artifact created.');

  async function uploadFile(accept: string, kind: 'image' | 'audio' | 'doc'): Promise<void> {
    const el = document.createElement('input');
    el.type = 'file';
    el.accept = accept;
    el.onchange = async () => {
      const f = el.files?.[0];
      if (!f) return;
      setError(null);
      try {
        if (kind === 'doc' && f.type !== 'application/pdf' && !f.type.startsWith('image/')) {
          const head = new Uint8Array(await f.slice(0, 5).arrayBuffer());
          const magic = String.fromCharCode(...head);
          if (magic !== '%PDF-' && head[0] !== 137) throw new Error('Select a PNG/JPEG image or a PDF file.');
        }
        const r = await upload(f);
        setAssetId(r.id);
        onUploaded();
        toast.push('File uploaded', 'ok');
      } catch (e) {
        setError(errMsg(e));
      }
    };
    el.click();
  }

  async function submit(): Promise<void> {
    if (!tool) { setError('Choose a Studio tool.'); return; }
    if (!tool.ready) { setError(`${tool.name} is not set up yet.`); return; }
    if (['prompt', 'prompt-image', 'source'].includes(input) && !prompt.trim()) {
      setError('Enter a prompt or search query.'); return;
    }
    if (['image', 'point-image', 'document', 'prompt-image', 'audio'].includes(input) && input !== 'prompt-image' && !assetId) {
      setError('Pick or upload the required input file.'); return;
    }
    if (input === 'source' && !sourceId) { setError('Select a granted Knowledge project to search.'); return; }
    if (input === 'point-image' && (x.trim() === '' || y.trim() === '')) {
      setError('Click the subject (or enter X/Y pixels) to place the point.'); return;
    }
    setBusy(true);
    setError(null);
    try {
      const options: Record<string, unknown> = {};
      if (input === 'source') options.sourceId = sourceId;
      if (input === 'point-image') { options.x = Number(x); options.y = Number(y); }
      if (input === 'prompt' || input === 'prompt-image') {
        if (width.trim()) options.width = Number(width);
        if (height.trim()) options.height = Number(height);
        if (steps.trim()) options.steps = Number(steps);
        if (seed.trim()) options.seed = Number(seed);
        if (VIDEO_FRAME_TOOLS.has(toolId) && frames.trim()) options.frames = Number(frames);
      }
      const created = await api<Job>(
        '/jobs',
        task('studio.tool', prompt.trim() || tool.name, {
          model: toolId,
          assets: assetId && input !== 'source' && input !== 'prompt' ? [assetId] : [],
          options,
        }),
      );
      setJobId(created.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const files = (assets ?? []).filter((a) => {
    if (input === 'audio') return a.mime.startsWith('audio/');
    if (input === 'document') return a.mime.startsWith('image/') || a.mime === 'application/pdf';
    return a.mime.startsWith('image/');
  });

  return (
    <div className="wb-stack" aria-label="Studio tools">
      {!tools ? (
        <span className="wb-muted">Loading Studio tool setup…</span>
      ) : (
        <div className="wb-field">
          <label className="wb-label" htmlFor="wb-studio-tool">Tool</label>
          <select
            id="wb-studio-tool"
            className="wb-select"
            value={toolId}
            onChange={(e) => { setToolId(e.target.value); setAssetId(''); }}
          >
            <option value="">Choose a Studio tool…</option>
            {tools.map((t) => (
              <option key={t.id} value={t.id} disabled={!t.ready}>
                {t.ready ? t.name : `${t.name} (not set up)`}
              </option>
            ))}
          </select>
          {tool && !tool.ready && (
            <StatusNotice tone="warn" text={tool.reason ?? 'This tool is not set up yet.'} />
          )}
        </div>
      )}

      {tool?.ready && ['prompt', 'prompt-image', 'source'].includes(input) && (
        <div className="wb-field">
          <label className="wb-label" htmlFor="wb-studio-prompt">
            {input === 'source' ? 'Search query' : 'Prompt'}
          </label>
          <textarea
            id="wb-studio-prompt"
            className="wb-textarea"
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={input === 'source' ? 'What should the project search find?' : 'Describe the subject, style, and framing…'}
          />
        </div>
      )}

      {tool?.ready && input === 'source' && (
        <div className="wb-field">
          <label className="wb-label" htmlFor="wb-studio-source">Knowledge project (explicit grant)</label>
          <select id="wb-studio-source" className="wb-select" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
            <option value="">Choose a granted project…</option>
            {(sources ?? []).map((s) => (
              <option key={s.id} value={s.id}>{s.path}</option>
            ))}
          </select>
        </div>
      )}

      {tool?.ready && ['image', 'point-image', 'document', 'audio', 'prompt-image'].includes(input) && (
        <div className="wb-field">
          <div className="wb-label">
            <span>{input === 'audio' ? 'Audio file' : input === 'document' ? 'Image or PDF' : input === 'prompt-image' ? 'Source image (optional)' : 'Source image'}</span>
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-xs"
              onClick={() => void uploadFile(
                input === 'audio' ? 'audio/*' : input === 'document' ? 'image/*,.pdf,application/pdf' : 'image/png,image/jpeg',
                input === 'audio' ? 'audio' : input === 'document' ? 'doc' : 'image',
              )}
            >
              <span>Upload</span>
            </button>
          </div>
          {files.length === 0 ? (
            <Empty compact text="No matching assets yet. Upload one to begin." />
          ) : (
            <select className="wb-select" value={assetId} onChange={(e) => setAssetId(e.target.value)} aria-label="Input file">
              <option value="">{input === 'prompt-image' ? 'No image (text only)' : 'Choose a file…'}</option>
              {files.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          )}
        </div>
      )}

      {tool?.ready && input === 'point-image' && assetId && (
        <div className="wb-field">
          <span className="wb-label">Point (input pixels, top-left origin)</span>
          <ClickPoint assetId={assetId} onPoint={(px, py) => { setX(String(px)); setY(String(py)); }} />
          <div className="wb-row" style={{ marginTop: 6 }}>
            <input className="wb-input wb-mono" style={{ width: 110 }} value={x} onChange={(e) => setX(e.target.value)} inputMode="numeric" placeholder="X" aria-label="Point X pixels" />
            <input className="wb-input wb-mono" style={{ width: 110 }} value={y} onChange={(e) => setY(e.target.value)} inputMode="numeric" placeholder="Y" aria-label="Point Y pixels" />
          </div>
        </div>
      )}

      {tool?.ready && (input === 'prompt' || input === 'prompt-image') && (
        <div className="wb-grid-3">
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-st-w">Width</label>
            <input id="wb-st-w" className="wb-input wb-mono" value={width} onChange={(e) => setWidth(e.target.value)} inputMode="numeric" placeholder={toolId === 'studio:ideogram' ? (assetId ? 'Source width' : '1024') : undefined} />
          </div>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-st-h">Height</label>
            <input id="wb-st-h" className="wb-input wb-mono" value={height} onChange={(e) => setHeight(e.target.value)} inputMode="numeric" placeholder={toolId === 'studio:ideogram' ? (assetId ? 'Source height' : '1024') : undefined} />
          </div>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-st-steps">Steps</label>
            <input id="wb-st-steps" className="wb-input wb-mono" value={steps} onChange={(e) => setSteps(e.target.value)} inputMode="numeric" placeholder="Default" />
          </div>
        </div>
      )}
      {tool?.ready && VIDEO_FRAME_TOOLS.has(toolId) && (
        <div className="wb-field" style={{ maxWidth: 200 }}>
          <label className="wb-label" htmlFor="wb-st-frames">Frames</label>
          <input id="wb-st-frames" className="wb-input wb-mono" value={frames} onChange={(e) => setFrames(e.target.value)} inputMode="numeric" />
        </div>
      )}

      <div className="wb-row">
        <button type="button" className="wb-btn wb-btn-primary" disabled={busy || !tool?.ready} onClick={() => void submit()}>
          <span>{busy ? 'Submitting…' : 'Run Studio tool'}</span>
        </button>
      </div>
      <ErrorNote error={error} />
      {job && (
        <section className="wb-stack" aria-label="Studio outputs">
          <JobFeedback job={job} markdown />
          {showText && (job.result as { outputs?: unknown[] } | null)?.outputs ? null : null}
          {outputs.length > 1 && (
            <div className="wb-stack-sm">
              <span className="wb-label">{outputs.length} outputs</span>
              {outputs.map((o) => (
                <MediaOutput key={o.id} assetId={o.id} name={o.name} mime={o.mime} compact />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
