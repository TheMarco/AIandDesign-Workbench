import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CaretDown,
  DiceFive,
  Ear,
  Image as ImageIcon,
  Images,
  MagicWand,
  Microphone,
  MusicNotes,
  SlidersHorizontal,
  Sparkle,
  SpeakerHigh,
  Trash,
  UploadSimple,
  Waveform,
} from '@phosphor-icons/react';
import { imageSize } from '../../../../packages/contracts/image-size';
import { api, hasNativeRecorder, request } from '../api';
import { useWorkspaceMode } from '../theme';
import { NativeVoice } from '../NativeVoice';
import { MediaOutput } from '../MediaOutput';
import { Capabilities } from '../Capabilities';
import { StudioTools } from '../StudioRun';
import {
  CopyButton,
  Empty,
  ErrorNote,
  JobFeedback,
  navigateChoices,
  ResultMeta,
  SkeletonList,
  StatusNotice,
  useToast,
} from '../ui';
import {
  errMsg,
  fmtBytes,
  isActive,
  pickAndUpload,
  task,
  useMediaJob,
  usePollJob,
  type AssetRec,
  type Job,
  type Recipe,
  type RoutePreview,
} from '../types';

type MediaTab =
  | 'choose'
  | 'image-gen'
  | 'image-edit'
  | 'transcribe'
  | 'speak'
  | 'audio-understand'
  | 'audio-gen'
  | 'studio';

const ASPECT_PRESETS: { name: string; dim: string; w: string; h: string }[] = [
  { name: 'Square', dim: '1:1 · 1024', w: '1024', h: '1024' },
  { name: 'Landscape', dim: '4:3 · 1024', w: '1024', h: '768' },
  { name: 'Portrait', dim: '3:4 · 1024', w: '768', h: '1024' },
  { name: 'Widescreen', dim: '16:9 · HD', w: '1280', h: '720' },
  { name: 'Quick draft', dim: '1:1 · 512', w: '512', h: '512' },
];

export function MediaView({ initialTool,initialBinding,onSetup,onChat }: {
  initialTool?:string; initialBinding?:string; onSetup:(id:string)=>void; onChat:()=>void;
}): React.JSX.Element {
  const {isPower}=useWorkspaceMode();
  const firstTab: MediaTab = initialTool?.startsWith('studio:') ? 'studio'
    : initialTool?.includes('stable-audio-') || initialTool === 'audio.acestep-1.5' || initialTool === 'audio.minimax-music3' ? 'audio-gen'
    : initialTool?.includes('whisper') ? 'transcribe'
    : initialTool?.includes('qwen2-audio') ? 'audio-understand'
    : initialTool?.startsWith('audio.') ? 'speak' : 'image-gen';
  const [tab, setTab] = useState<MediaTab>(initialTool || isPower ? firstTab : 'choose');
  const [chosen,setChosen]=useState<{tab:MediaTab;tool?:string;binding?:string}>();
  const [finishAsset, setFinishAsset] = useState<{ tool: string; asset: string } | null>(null);
  const binding = chosen ? chosen.tab === tab ? chosen.binding : undefined : tab === firstTab ? initialBinding : undefined;
  const [assets, setAssets] = useState<AssetRec[] | null>(null);
  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'image' | 'audio'>('all');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setAssets(await api<AssetRec[]>('/assets'));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
    try {
      setRecipes(await api<Recipe[]>('/recipes'));
    } catch {
      /* recipes optional */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredAssets = (assets ?? []).filter((a) => {
    if (historyFilter === 'image') return a.mime.startsWith('image/');
    if (historyFilter === 'audio') return a.mime.startsWith('audio/');
    return true;
  });

  const tabs: [MediaTab, string, React.ReactNode][] = [
    ['choose', 'All tasks', <Images size={14} key="all" />],
    ['image-gen', 'Create image', <Sparkle size={14} key="ig" />],
    ['image-edit', 'Edit image', <MagicWand size={14} key="ie" />],
    ['transcribe', 'Transcribe', <Microphone size={14} key="tr" />],
    ['speak', 'Speak', <SpeakerHigh size={14} key="sp" />],
    ['audio-understand', 'Understand audio', <Ear size={14} key="au" />],
    ['audio-gen', 'Generate audio', <MusicNotes size={14} key="ag" />],
    ['studio', 'Studio tools', <MagicWand size={14} key="st" />],
  ];

  if(tab==='choose')return <Capabilities setup={onSetup}
    more={()=>{setFinishAsset(null);setChosen({tab:'studio'});setTab('studio')}}
    open={(index,task)=>{
      if(index===0){onChat();return}
      const target:MediaTab=task?.id.startsWith('studio:')?'studio':
        index===1?'image-gen':index===2?'image-edit':index===4?'audio-gen':index===5?'speak':index===6?'transcribe':'studio';
      setFinishAsset(null);setChosen({tab:target,tool:task?.id,binding:task?.binding});setTab(target);
    }}/>;
  return (
    <div className="wb-stack">
      <div
        className="wb-segmented wb-media-tabs"
        role="tablist"
        onKeyDown={navigateChoices}
        aria-label="Media tasks"
        style={{ alignSelf: 'flex-start', maxWidth: '100%' }}
      >
        {tabs.map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            className={`wb-seg-btn${tab === id ? ' active' : ''}`}
            onClick={() => setTab(id)}
          >
            {icon}
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="wb-split">
        <section className="wb-stack" aria-label="Media tasks">
          <div className="wb-surface">
            {tab === 'image-gen' && <ImageGen initialBinding={binding} onDone={load} recipes={recipes} />}
            {tab === 'image-edit' && (
              <ImageEdit onDone={load} recipes={recipes} assets={assets} onUploaded={load} />
            )}
            {tab === 'transcribe' && <Transcribe initialBinding={binding} onDone={load} assets={assets} onUploaded={load} />}
            {tab === 'speak' && <Speak initialBinding={binding} onDone={load} />}
            {tab === 'audio-understand' && (
              <AudioUnderstand initialBinding={binding} onDone={load} assets={assets} onUploaded={load} />
            )}
            {tab === 'audio-gen' && <AudioGen initialBinding={binding} onDone={load} recipes={recipes} />}
            {tab === 'studio' && (
              <StudioTools key={finishAsset?.asset} onDone={load} assets={assets} onUploaded={load}
                initialTool={finishAsset?.tool ?? (chosen?.tool?.startsWith('studio:') ? chosen.tool : initialTool?.startsWith('studio:') ? initialTool : undefined)} initialAsset={finishAsset?.asset} />
            )}
            <ErrorNote error={error} />
          </div>
        </section>

        <aside className="wb-media-gallery" aria-label="Generation history">
          <div className="wb-media-gallery-head">
            <div className="wb-row-between">
              <h2 className="wb-section-title">
                <Images size={15} />
                <span>History</span>
              </h2>
              {assets && <span className="wb-badge wb-tabular">{filteredAssets.length} items</span>}
            </div>
            <div className="wb-segmented" style={{ width: '100%' }}>
              {(
                [
                  ['all', 'All'],
                  ['image', 'Images'],
                  ['audio', 'Audio'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={`wb-seg-btn${historyFilter === k ? ' active' : ''}`}
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={() => setHistoryFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="wb-media-gallery-body">
            {!assets ? (
              <SkeletonList count={3} />
            ) : filteredAssets.length === 0 ? (
              <Empty
                compact
                icon={<ImageIcon size={18} />}
                text={
                  assets.length === 0
                    ? 'Generated images, edits, speech, and uploaded assets appear here.'
                    : 'No assets match this filter.'
                }
              />
            ) : (
              <ul className="wb-list">
                {filteredAssets.map((a) => (
                  <li key={a.id}>
                    <MediaThumb asset={a} onFinish={tool => { setFinishAsset({ tool, asset: a.id }); setTab('studio'); }} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function MediaThumb({ asset, onFinish }: { asset: AssetRec; onFinish: (tool: string) => void }): React.JSX.Element {
  const { isPower } = useWorkspaceMode();
  return (
    <div className="wb-card wb-stack-sm" style={{ padding: 11 }}>
      <div className="wb-row-between" style={{ gap: 6 }}>
        <strong
          style={{
            fontSize: 'var(--text-small)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={asset.name}
        >
          {asset.name}
        </strong>
        <span className="wb-muted wb-tabular" style={{ fontSize: 'var(--text-meta)', flex: 'none' }}>
          {fmtBytes(asset.bytes)}
        </span>
      </div>
      <MediaOutput assetId={asset.id} name={asset.name} mime={asset.mime} compact />
      {['image/png','image/jpeg'].includes(asset.mime) && (
        <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs" onClick={() => onFinish('studio:upscale')}>Upscale 4×</button>
      )}
      {asset.mime.startsWith('audio/') && (
        <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs" onClick={() => onFinish('studio:denoise')}>Clean up speech</button>
      )}
      {isPower && <ResultMeta result={asset.manifest} />}
    </div>
  );
}

function RecipeCheck({
  recipes,
  operation,
}: {
  recipes: Recipe[] | null;
  operation: string;
}): React.JSX.Element | null {
  if (!recipes) return null;
  const ok = recipes.some(
    (r) => r.operation === operation && ['ready', 'verified', 'registered'].includes(r.status),
  );
  if (ok) return null;
  const registered = recipes.some((r) => r.operation === operation && r.status === 'registered');
  return (
    <StatusNotice
      tone="warn"
      text={
        registered
          ? `Only registered (untested) recipes are configured for ${operation}.`
          : `No verified local recipe for ${operation}. Connect Draw Things or install a recipe in Connections.`
      }
    />
  );
}

function ImageGen({
  initialBinding,
  onDone,
  recipes,
}: {
  initialBinding?:string;
  onDone: () => void;
  recipes: Recipe[] | null;
}): React.JSX.Element {
  const { isPower } = useWorkspaceMode();
  const [prompt, setPrompt] = useState('');
  const [recipe, setRecipe] = useState(initialBinding??'');
  const [seed, setSeed] = useState('');
  const [width, setWidth] = useState('1024');
  const [height, setHeight] = useState('1024');
  const [steps, setSteps] = useState('');
  const [expand, setExpand] = useState(false);
  const [route, setRoute] = useState<{ recipe: string; runtime: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { job, track: setJobId } = useMediaJob('create-image', onDone);

  useEffect(() => {
    let current = true;
    api<RoutePreview>(
      '/route/preview',
      task('image.generate', 'Preview image size', { model: recipe || undefined }),
    )
      .then(({ chosen }) => {
        if (current) setRoute(chosen ? { recipe, runtime: chosen.runtime } : null);
      })
      .catch(() => {
        if (current) setRoute(null);
      });
    return () => {
      current = false;
    };
  }, [recipe, recipes]);

  const validSize =
    width.trim() !== '' &&
    height.trim() !== '' &&
    Number.isFinite(Number(width)) &&
    Number.isFinite(Number(height));
  const size =
    validSize && route?.recipe === recipe
      ? imageSize(route.runtime, Number(width), Number(height))
      : null;

  async function submit(): Promise<void> {
    if (!prompt.trim()) {
      setError('Enter a prompt describing the image.');
      return;
    }
    if (!validSize) {
      setError('Enter numeric values for both width and height.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const j = await api<Job>(
        '/jobs',
        task('image.generate', prompt.trim(), {
          model: recipe.trim() || undefined,
          options: {
            ...(seed ? { seed: Number(seed) } : {}),
            width: Number(width),
            height: Number(height),
            ...(steps ? { steps: Number(steps) } : {}),
            expandPrompt: expand,
          },
        }),
      );
      setJobId(j.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="wb-stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      aria-label="Create image"
    >
      <RecipeCheck recipes={recipes} operation="image.generate" />

      <div className="wb-field">
        <label className="wb-label" htmlFor="wb-img-prompt">
          <span>Prompt</span>
          {route && <span className="wb-badge ok">Engine: {route.runtime}</span>}
        </label>
        <textarea
          id="wb-img-prompt"
          className="wb-textarea"
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe subject, materials, framing, lighting, and backdrop…"
          required
        />
      </div>

      <div className="wb-field">
        <span className="wb-label">Shape &amp; size</span>
        <div className="wb-aspect-grid">
          {ASPECT_PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              aria-pressed={width === p.w && height === p.h}
              className={`wb-aspect-btn${width === p.w && height === p.h ? ' active' : ''}`}
              onClick={() => {
                setWidth(p.w);
                setHeight(p.h);
              }}
            >
              <span className="wb-aspect-preview" aria-hidden="true">
                <span style={{ aspectRatio: `${p.w} / ${p.h}` }} />
              </span>
              <span>{p.name}</span>
              <span className="wb-aspect-dim">{p.dim}</span>
            </button>
          ))}
        </div>
      </div>

      {size && (size.width !== Number(width) || size.height !== Number(height)) && (
        <StatusNotice
          tone="info"
          text={`${route?.runtime} will render at ${size.width} × ${size.height}, the closest supported size on its grid.`}
        />
      )}

      <details className="wb-disclosure" open={isPower || Boolean(initialBinding)}>
        <summary>
          <span className="wb-row" style={{ gap: 7 }}>
            <SlidersHorizontal size={14} />
            <span>Advanced image settings</span>
          </span>
          <span className="wb-row wb-muted wb-mono" style={{ fontSize: 'var(--text-meta)', gap: 6 }}>
            <span>{width}×{height}</span>
            {seed && <span>· seed {seed}</span>}
            <CaretDown size={12} />
          </span>
        </summary>
        <div className="wb-disclosure-body">
          <div className="wb-grid-2">
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-img-recipe">Recipe</label>
              <select
                id="wb-img-recipe"
                className="wb-select"
                value={recipe}
                onChange={(e) => setRecipe(e.target.value)}
                aria-label="Image recipe"
              >
                <option value="">Auto (best installed binding)</option>
                {(recipes ?? [])
                  .filter(
                    (r) =>
                      r.operation === 'image.generate' &&
                      ['ready', 'verified', 'registered'].includes(r.status),
                  )
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-img-seed">Seed</label>
              <div className="wb-row" style={{ flexWrap: 'nowrap' }}>
                <input
                  id="wb-img-seed"
                  className="wb-input wb-mono wb-tabular"
                  value={seed}
                  onChange={(e) => setSeed(e.target.value)}
                  inputMode="numeric"
                  placeholder="Random"
                />
                <button
                  type="button"
                  className="wb-btn wb-btn-secondary wb-btn-icon"
                  title="Generate random seed"
                  aria-label="Roll random seed"
                  onClick={() => setSeed(String(Math.floor(Math.random() * 2147483647)))}
                >
                  <DiceFive size={16} />
                </button>
              </div>
            </div>
          </div>

          <div className="wb-grid-3">
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-img-w">Width</label>
              <input
                id="wb-img-w"
                className="wb-input wb-mono wb-tabular"
                value={width}
                onChange={(e) => setWidth(e.target.value)}
                inputMode="numeric"
              />
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-img-h">Height</label>
              <input
                id="wb-img-h"
                className="wb-input wb-mono wb-tabular"
                value={height}
                onChange={(e) => setHeight(e.target.value)}
                inputMode="numeric"
              />
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-img-steps">Steps</label>
              <input
                id="wb-img-steps"
                className="wb-input wb-mono wb-tabular"
                placeholder="Recipe default"
                value={steps}
                onChange={(e) => setSteps(e.target.value)}
                inputMode="numeric"
              />
            </div>
          </div>

          <label className="wb-check-card">
            <input type="checkbox" checked={expand} onChange={(e) => setExpand(e.target.checked)} />
            <span>
              <span className="wb-check-card-title">
                Use a local language model to rewrite the prompt before FLUX renders
              </span>
              <span className="wb-check-card-sub">
                Leave off to send your exact caption verbatim.
              </span>
            </span>
          </label>
        </div>
      </details>

      <div className="wb-row">
        <button type="submit" className="wb-btn wb-btn-primary" disabled={busy}>
          <Sparkle size={15} weight="fill" />
          <span>{busy ? 'Submitting…' : 'Generate'}</span>
        </button>
      </div>

      <ErrorNote error={error} />
      {job && <JobFeedback job={job} />}
    </form>
  );
}

function AssetPreviewTile({
  asset,
  index,
  onToggle,
}: {
  asset: AssetRec;
  index: number;
  onToggle: (id: string) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objUrl: string | null = null;
    request('/artifacts/' + encodeURIComponent(asset.id) + '/content')
      .then((r) => r.blob())
      .then((b) => {
        if (!active) return;
        objUrl = URL.createObjectURL(b);
        setUrl(objUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [asset.id]);

  return (
    <button
      type="button"
      className={`wb-asset-tile${index >= 0 ? ' selected' : ''}`}
      aria-pressed={index >= 0}
      onClick={() => onToggle(asset.id)}
      title={asset.name}
    >
      {url ? (
        <img className="wb-asset-tile-img" src={url} alt={asset.name} loading="lazy" />
      ) : (
        <div className="wb-asset-tile-img" />
      )}
      <span className="wb-asset-tile-name">{asset.name}</span>
      {index >= 0 && <span className="wb-asset-tile-num">{index + 1}</span>}
    </button>
  );
}

function ImageEdit({
  onDone,
  recipes,
  assets,
  onUploaded,
}: {
  onDone: () => void;
  recipes: Recipe[] | null;
  assets: AssetRec[] | null;
  onUploaded: () => void;
}): React.JSX.Element {
  const { isPower } = useWorkspaceMode();
  const [prompt, setPrompt] = useState('');
  const [recipe, setRecipe] = useState('');
  const [refs, setRefs] = useState<string[]>([]);
  const [expand, setExpand] = useState(false);
  const { job, track: setJobId } = useMediaJob('edit-image', onDone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  function toggleRef(id: string) {
    setRefs((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(-10),
    );
  }

  async function submit(): Promise<void> {
    if (!prompt.trim() || !refs.length) {
      setError('Enter an edit instruction and select at least one source image.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api<Job>(
        '/jobs',
        task('image.edit', prompt.trim(), {
          model: recipe.trim() || undefined,
          assets: refs,
          options: { expandPrompt: expand },
        }),
      );
      setJobId(result.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const images = (assets ?? []).filter((a) => a.mime.startsWith('image/'));

  return (
    <div className="wb-stack">
      <RecipeCheck recipes={recipes} operation="image.edit" />

      <div className="wb-field">
        <div className="wb-label">
          <span>Source image asset ({refs.length} selected)</span>
          <div className="wb-row">
            {refs.length > 0 && (
              <button
                type="button"
                className="wb-btn wb-btn-ghost wb-btn-xs"
                onClick={() => setRefs([])}
              >
                Clear selection
              </button>
            )}
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-xs"
              onClick={() =>
                void pickAndUpload(
                  'image',
                  (id) => setRefs((v) => [...v, id].slice(-10)),
                  setError,
                  () => {
                    onUploaded();
                    toast.push('Reference image uploaded', 'ok');
                  },
                )
              }
            >
              <UploadSimple size={13} />
              <span>Upload image</span>
            </button>
          </div>
        </div>
        {images.length === 0 ? (
          <Empty
            compact
            icon={<ImageIcon size={18} />}
            text="No source images yet. Generate an image or upload a PNG/JPEG to begin editing."
          />
        ) : (
          <div className="wb-asset-picker-grid" role="group" aria-label="Source image assets">
            {images.map((a) => (
              <AssetPreviewTile
                key={a.id}
                asset={a}
                index={refs.indexOf(a.id)}
                onToggle={toggleRef}
              />
            ))}
          </div>
        )}
      </div>

      <div className="wb-field">
        <label className="wb-label" htmlFor="wb-edit-prompt">Edit instruction</label>
        <textarea
          id="wb-edit-prompt"
          className="wb-textarea"
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Change the green glaze to cobalt blue. Keep the handle, framing, and lighting identical…"
        />
      </div>

      <details className="wb-disclosure" open={isPower}>
        <summary>
          <span className="wb-row" style={{ gap: 7 }}>
            <SlidersHorizontal size={14} />
            <span>Advanced edit settings</span>
          </span>
          <CaretDown size={12} />
        </summary>
        <div className="wb-disclosure-body">
          <div className="wb-field" style={{ maxWidth: 360 }}>
            <label className="wb-label" htmlFor="wb-edit-recipe">Recipe</label>
            <select
              id="wb-edit-recipe"
              className="wb-select"
              value={recipe}
              onChange={(e) => setRecipe(e.target.value)}
              aria-label="Edit recipe"
            >
              <option value="">Auto</option>
              {(recipes ?? [])
                .filter(
                  (r) =>
                    r.operation === 'image.edit' &&
                    ['ready', 'verified', 'registered'].includes(r.status),
                )
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </select>
          </div>

          <label className="wb-check-card">
            <input type="checkbox" checked={expand} onChange={(e) => setExpand(e.target.checked)} />
            <span>
              <span className="wb-check-card-title">
                Use a local language model to rewrite the edit instruction before FLUX renders
              </span>
              <span className="wb-check-card-sub">
                Turn off to keep your exact wording unchanged.
              </span>
            </span>
          </label>
        </div>
      </details>

      <div className="wb-row">
        <button
          type="button"
          className="wb-btn wb-btn-primary"
          disabled={busy}
          onClick={() => void submit()}
        >
          <MagicWand size={15} weight="fill" />
          <span>{busy ? 'Submitting…' : 'Edit image'}</span>
        </button>
      </div>

      <ErrorNote error={error} />
      {job && <JobFeedback job={job} />}
    </div>
  );
}

// Push-to-talk (web fallback): hold to capture, release to transcribe.
const PTT_MAX_MS = 120000;
const PTT_MAX_BYTES = 10 * 1024 * 1024;

function PushToTalk({ onDraft }: { onDraft: (text: string) => void }): React.JSX.Element {
  const [state, setState] = useState<'idle' | 'recording' | 'sending'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const stopTimer = useRef<number | null>(null);
  const heldRef = useRef(false);
  const mountedRef = useRef(true);
  const stateRef = useRef(state);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = usePollJob(jobId);
  const draftedFor = useRef<string | null>(null);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const cleanup = useCallback(() => {
    if (stopTimer.current != null) {
      clearTimeout(stopTimer.current);
      stopTimer.current = null;
    }
    const rec = recRef.current;
    recRef.current = null;
    if (rec && rec.state !== 'inactive') {
      rec.onstop = null;
      try {
        rec.stop();
      } catch {
        /* discarding */
      }
    }
    const s = streamRef.current;
    streamRef.current = null;
    s?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        /* already stopped */
      }
    });
    chunksRef.current = [];
  }, []);

  useEffect(() => {
    const onHide = (): void => {
      if (recRef.current) {
        cleanup();
        setState('idle');
        setError('Capture stopped (page hidden). Audio discarded.');
      }
    };
    const onVis = (): void => {
      if (document.hidden && recRef.current) {
        cleanup();
        setState('idle');
        setError('Capture stopped (tab hidden). Audio discarded.');
      }
    };
    const onDev = (): void => {
      if (recRef.current) {
        cleanup();
        setState('idle');
        setError('Capture stopped (audio device changed). Audio discarded.');
      }
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVis);
    navigator.mediaDevices?.addEventListener('devicechange', onDev);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVis);
      navigator.mediaDevices?.removeEventListener('devicechange', onDev);
      cleanup();
    };
  }, [cleanup]);

  useEffect(() => {
    if (job && !isActive(job) && draftedFor.current !== job.id) {
      draftedFor.current = job.id;
      setState('idle');
      if (job.output) onDraft(job.output);
      else if (job.error) setError(job.error);
    }
  }, [job, onDraft]);

  async function cancelCapture(msg: string): Promise<void> {
    cleanup();
    setState('idle');
    setError(msg);
  }

  function hold(on: boolean): void {
    heldRef.current = on;
    if (on) void start();
    else void finish(false);
  }

  async function start(): Promise<void> {
    if (stateRef.current !== 'idle') return;
    setError(null);
    setNote(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Microphone capture is unavailable here (needs localhost/HTTPS with permission).');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current || !heldRef.current) {
        stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            /* already stopped */
          }
        });
        return;
      }
      streamRef.current = stream;
      chunksRef.current = [];
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recRef.current = rec;
      rec.ondataavailable = (e) => {
        if (e.data.size) chunksRef.current.push(e.data);
      };
      rec.onerror = () => void cancelCapture('Recording failed. Audio discarded.');
      stream
        .getAudioTracks()[0]
        ?.addEventListener('ended', () =>
          void cancelCapture('Input device disconnected. Audio discarded.'),
        );
      rec.start(250);
      setState('recording');
      stopTimer.current = window.setTimeout(() => void finish(true), PTT_MAX_MS);
    } catch (e) {
      if (!mountedRef.current) return;
      setError(
        e instanceof DOMException && e.name === 'NotAllowedError'
          ? 'Microphone access was denied. Grant it to use push-to-talk.'
          : `Microphone unavailable: ${errMsg(e)}`,
      );
    }
  }

  async function finish(timedOut: boolean): Promise<void> {
    const rec = recRef.current;
    if (!rec || rec.state === 'inactive' || stateRef.current !== 'recording') return;
    if (stopTimer.current != null) {
      clearTimeout(stopTimer.current);
      stopTimer.current = null;
    }
    setState('sending');
    const chunks: Blob[] = await new Promise((resolve) => {
      const got = chunksRef.current;
      rec.onstop = () => resolve(got);
      try {
        rec.stop();
      } catch {
        resolve(got);
      }
    });
    cleanup();
    const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
    chunksRef.current = [];
    if (!mountedRef.current) return;
    if (blob.size === 0) {
      setError('No audio captured.');
      setState('idle');
      return;
    }
    if (blob.size > PTT_MAX_BYTES) {
      setError(
        `Capture too large (${fmtBytes(blob.size)}); keep it shorter. Raw audio was discarded.`,
      );
      setState('idle');
      return;
    }
    try {
      const res = await request('/voice/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: blob,
      });
      if (!res.ok) throw new Error(`Transcription refused: ${res.status}`);
      const j = (await res.json()) as Job;
      if (!mountedRef.current) return;
      setJobId(j.id);
      if (timedOut) setNote('Stopped at the 2-minute cap.');
    } catch (e) {
      if (mountedRef.current) {
        setError(errMsg(e));
        setState('idle');
      }
    }
  }

  return (
    <div className="wb-ptt-stage">
      <button
        type="button"
        className="wb-ptt-btn"
        disabled={state === 'sending'}
        aria-pressed={state === 'recording'}
        aria-label={state === 'recording' ? 'Release to send utterance' : 'Hold to talk'}
        onPointerDown={(e) => {
          e.preventDefault();
          hold(true);
        }}
        onPointerUp={() => hold(false)}
        onPointerCancel={() => {
          heldRef.current = false;
          void cancelCapture('Capture cancelled. Audio discarded.');
        }}
        onPointerLeave={() => {
          if (stateRef.current === 'recording') hold(false);
        }}
        onKeyDown={(e) => {
          if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) hold(true);
        }}
        onKeyUp={(e) => {
          if (e.key === ' ' || e.key === 'Enter') hold(false);
        }}
      >
        {state === 'recording' ? (
          <Waveform size={18} weight="bold" />
        ) : (
          <Microphone size={18} weight="fill" />
        )}
        <span>
          {state === 'recording'
            ? 'Recording… release to send'
            : state === 'sending'
              ? 'Transcribing…'
              : 'Hold to talk'}
        </span>
      </button>
      <p className="wb-hint">
        Hold button or Space/Enter to dictate locally. Raw microphone audio is never persisted.
      </p>
      {note && <StatusNotice text={note} tone="info" />}
      <ErrorNote error={error} />
    </div>
  );
}

function Transcribe({
  initialBinding,
  onDone,
  assets,
  onUploaded,
}: {
  initialBinding?:string;
  onDone: () => void;
  assets: AssetRec[] | null;
  onUploaded: () => void;
}): React.JSX.Element {
  const [assetId, setAssetId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const job = usePollJob(jobId);
  const toast = useToast();

  const insertDraft = useCallback((text: string) => {
    setDraft((prev) => (prev ? `${prev}\n${text}` : text));
  }, []);

  const doneKey = job && !isActive(job) ? job.id : null;
  useEffect(() => {
    if (doneKey) onDone();
  }, [doneKey, onDone]);

  const audios = (assets ?? []).filter((a) => a.mime.startsWith('audio/'));

  async function submit(): Promise<void> {
    if (!assetId) {
      setError('Pick or upload an audio asset first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const j = await api<Job>(
        '/jobs',
        task('audio.transcribe', `Transcribe audio asset ${assetId}`, {
          model:initialBinding,
          assets: [assetId],
          options: {},
        }),
      );
      setJobId(j.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wb-stack-lg">
      <div className="wb-stack">
        <h3 className="wb-section-title">Push-to-talk</h3>
        {hasNativeRecorder() ? (
          <NativeVoice onDraft={insertDraft} />
        ) : (
          <PushToTalk onDraft={insertDraft} />
        )}
        <div className="wb-field">
          <div className="wb-label">
            <label htmlFor="wb-transcript-draft">
              Transcript draft (editable; voice inserts only)
            </label>
            <div className="wb-row">
              {draft && <CopyButton text={draft} label="Copy draft" size="xs" />}
              {draft && (
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost wb-btn-xs"
                  onClick={() => setDraft('')}
                >
                  <Trash size={12} />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </div>
          <textarea
            id="wb-transcript-draft"
            className="wb-textarea"
            rows={4}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Hold to talk above to dictate directly into this draft…"
          />
        </div>
      </div>

      <div className="wb-stack" style={{ paddingTop: 14, borderTop: '1px solid var(--border)' }}>
        <h3 className="wb-section-title">Transcribe an audio file</h3>
        <div className="wb-row">
          <select
            className="wb-select"
            style={{ flex: 1, minWidth: 200 }}
            value={assetId}
            onChange={(e) => setAssetId(e.target.value)}
            aria-label="Audio asset"
          >
            <option value="">Choose an audio asset…</option>
            {audios.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="wb-btn wb-btn-secondary wb-btn-sm"
            onClick={() =>
              void pickAndUpload('audio', setAssetId, setError, () => {
                onUploaded();
                toast.push('Audio file uploaded', 'ok');
              })
            }
          >
            <UploadSimple size={14} />
            <span>Upload audio</span>
          </button>
          <button
            type="button"
            className="wb-btn wb-btn-primary wb-btn-sm"
            disabled={busy || !assetId}
            onClick={() => void submit()}
          >
            {busy ? 'Submitting…' : 'Transcribe'}
          </button>
        </div>
        <ErrorNote error={error} />
        {job && <JobFeedback job={job} />}
      </div>
    </div>
  );
}

function Speak({ onDone,initialBinding }: { initialBinding?:string; onDone: () => void }): React.JSX.Element {
  const [text, setText] = useState('');
  const [voice, setVoice] = useState('');
  const { job, track } = useMediaJob('speak', onDone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(): Promise<void> {
    if (!text.trim()) {
      setError('Enter the exact text to speak.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api<Job>(
        '/jobs',
        task('audio.synthesize', text.trim(), {
          model:initialBinding,
          options: voice.trim() ? { voice: voice.trim() } : {},
        }),
      );
      track(created.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wb-stack">
      <div className="wb-field">
        <label className="wb-label" htmlFor="wb-speak-text">
          <span>Text to speak</span>
          <span className="wb-muted wb-tabular">{text.length} chars</span>
        </label>
        <textarea
          id="wb-speak-text"
          className="wb-textarea"
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Enter committed text to synthesize using installed macOS voices…"
        />
      </div>
      <div className="wb-field" style={{ maxWidth: 320 }}>
        <label className="wb-label" htmlFor="wb-speak-voice">Voice</label>
        <input
          id="wb-speak-voice"
          className="wb-input"
          value={voice}
          onChange={(e) => setVoice(e.target.value)}
          placeholder="System default voice (e.g. Samantha)"
        />
      </div>
      <div className="wb-row">
        <button
          type="button"
          className="wb-btn wb-btn-primary"
          disabled={busy}
          onClick={() => void submit()}
        >
          <SpeakerHigh size={15} weight="fill" />
          <span>{busy ? 'Synthesizing…' : 'Synthesize'}</span>
        </button>
      </div>
      <ErrorNote error={error} />
      {job && <JobFeedback job={job} />}
    </div>
  );
}

function AudioUnderstand({
  initialBinding,
  onDone,
  assets,
  onUploaded,
}: {
  initialBinding?:string;
  onDone: () => void;
  assets: AssetRec[] | null;
  onUploaded: () => void;
}): React.JSX.Element {
  const [assetId, setAssetId] = useState('');
  const [question, setQuestion] = useState('');
  const { job, track } = useMediaJob('understand-audio', onDone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  async function submit(): Promise<void> {
    if (!assetId || !question.trim()) {
      setError('Pick an audio asset and enter a question.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api<Job>(
        '/jobs',
        task('audio.understand', question.trim(), { model:initialBinding, assets: [assetId], options: {} }),
      );
      track(created.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const audios = (assets ?? []).filter((a) => a.mime.startsWith('audio/'));

  return (
    <div className="wb-stack">
      <div className="wb-field">
        <label className="wb-label" htmlFor="wb-au-asset">Audio asset</label>
        <div className="wb-row">
          <select
            id="wb-au-asset"
            className="wb-select"
            style={{ flex: 1, minWidth: 200 }}
            value={assetId}
            onChange={(e) => setAssetId(e.target.value)}
          >
            <option value="">Choose an audio asset…</option>
            {audios.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="wb-btn wb-btn-secondary wb-btn-sm"
            onClick={() =>
              void pickAndUpload('audio', setAssetId, setError, () => {
                onUploaded();
                toast.push('Audio file uploaded', 'ok');
              })
            }
          >
            <UploadSimple size={14} />
            <span>Upload audio</span>
          </button>
        </div>
      </div>

      <div className="wb-field">
        <label className="wb-label" htmlFor="wb-au-q">Question</label>
        <textarea
          id="wb-au-q"
          className="wb-textarea"
          rows={3}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about tone, speakers, instruments, background noise, or content…"
        />
      </div>

      <div className="wb-row">
        <button
          type="button"
          className="wb-btn wb-btn-primary"
          disabled={busy}
          onClick={() => void submit()}
        >
          <Ear size={15} weight="fill" />
          <span>{busy ? 'Analyzing…' : 'Analyze audio'}</span>
        </button>
      </div>
      <ErrorNote error={error} />
      {job && <JobFeedback job={job} markdown />}
    </div>
  );
}

function AudioGen({
  initialBinding,
  onDone,
  recipes,
}: {
  initialBinding?:string;
  onDone: () => void;
  recipes: Recipe[] | null;
}): React.JSX.Element {
  const [kind, setKind] = useState<'audio.music' | 'audio.sfx'>(initialBinding?.endsWith('sfx')?'audio.sfx':'audio.music');
  const [prompt, setPrompt] = useState('');
  const [duration, setDuration] = useState('30');
  const [recipe, setRecipe] = useState(initialBinding??'');
  const [lyrics, setLyrics] = useState('');
  const isAce = recipe === 'audio.acestep-1.5';
  const { job, track } = useMediaJob('generate-audio', onDone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(): Promise<void> {
    if (!prompt.trim()) {
      setError('Enter an audio prompt.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api<Job>(
        '/jobs',
        task(kind, prompt.trim(), {
          model: recipe || undefined,
          options: {
            duration: Number(duration),
            ...(isAce && lyrics.trim() ? { lyrics: lyrics.trim() } : {}),
          },
        }),
      );
      track(created.id);
      setRecipe('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wb-stack">
      <RecipeCheck recipes={recipes} operation={kind} />

      <div className="wb-segmented" role="radiogroup" aria-label="Audio kind">
        <button
          type="button"
          role="radio"
          aria-checked={kind === 'audio.music'}
          className={`wb-seg-btn${kind === 'audio.music' ? ' active' : ''}`}
          onClick={() => { if (kind !== 'audio.music') setRecipe(''); setKind('audio.music'); }}
        >
          <MusicNotes size={14} />
          <span>Music</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={kind === 'audio.sfx'}
          className={`wb-seg-btn${kind === 'audio.sfx' ? ' active' : ''}`}
          onClick={() => { if (kind !== 'audio.sfx') setRecipe(''); setKind('audio.sfx'); }}
        >
          <Waveform size={14} />
          <span>Sound effect</span>
        </button>
      </div>

      <div className="wb-field">
        <label className="wb-label" htmlFor="wb-ag-prompt">Prompt</label>
        <textarea
          id="wb-ag-prompt"
          className="wb-textarea"
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={
            kind === 'audio.music'
              ? 'Warm analog Rhodes chords over muted brushwork drums, 92 BPM…'
              : 'Heavy oak door latching shut in a quiet stone hallway…'
          }
        />
      </div>

      {isAce && kind === 'audio.music' && (
        <div className="wb-field">
          <label className="wb-label" htmlFor="wb-ag-lyrics">Lyrics (optional)</label>
          <textarea
            id="wb-ag-lyrics"
            maxLength={4096}
            className="wb-textarea"
            rows={3}
            value={lyrics}
            onChange={(e) => setLyrics(e.target.value)}
            placeholder="Leave empty for instrumental, or type custom vocals…"
          />
        </div>
      )}

      <div className="wb-grid-2">
        <div className="wb-field">
          <label className="wb-label" htmlFor="wb-ag-recipe">Recipe</label>
          <select
            id="wb-ag-recipe"
            className="wb-select"
            value={recipe}
            onChange={(e) => setRecipe(e.target.value)}
            aria-label="Audio recipe"
          >
            <option value="">Auto</option>
            {(recipes ?? [])
              .filter(
                (r) =>
                  r.operation === kind && ['ready', 'verified', 'registered'].includes(r.status),
              )
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
          </select>
        </div>

        <div className="wb-field">
          <label className="wb-label" htmlFor="wb-ag-dur">Duration (seconds)</label>
          <div className="wb-row">
            <input
              id="wb-ag-dur"
              className="wb-input wb-mono wb-tabular"
              style={{ width: 92 }}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              inputMode="numeric"
            />
            {['5', '15', '30', '60'].map((s) => (
              <button
                key={s}
                type="button"
                className={`wb-chip${duration === s ? ' active' : ''}`}
                onClick={() => setDuration(s)}
              >
                {s}s
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="wb-row">
        <button
          type="button"
          className="wb-btn wb-btn-primary"
          disabled={busy}
          onClick={() => void submit()}
        >
          <MusicNotes size={15} weight="fill" />
          <span>{busy ? 'Generating…' : 'Generate audio'}</span>
        </button>
      </div>
      <ErrorNote error={error} />
      {job && <JobFeedback job={job} />}
    </div>
  );
}
