import { useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  ArrowsInSimple,
  ArrowsOutSimple,
  Cube,
  DownloadSimple,
  FileText,
  MagnifyingGlassPlus,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { api, request } from './api';
import { useDialogLightDismiss } from './theme';
import './media-output.css';

export interface MediaOutputProps {
  assetId: string;
  name?: string;
  mime?: string;
  description?: string;
  compact?: boolean;
}

type Status = 'idle' | 'loading' | 'ready' | 'error';
type Kind = 'image' | 'audio' | 'video' | 'text' | 'other';

interface ArtifactMeta {
  name?: string;
  mime?: string;
}

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp'];
const AUDIO_EXTS = ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'flac', 'opus', 'weba'];
const VIDEO_EXTS = ['mp4', 'm4v', 'webm', 'mov'];
const TEXT_MIMES = ['text/markdown', 'text/plain', 'application/json'];

function sniffMagic(buf: Uint8Array): string | null {
  const ascii = (a: number, b: number): string =>
    String.fromCharCode(...buf.slice(a, b));
  if (
    buf.length >= 8 &&
    buf[0] === 137 &&
    buf[1] === 80 &&
    buf[2] === 78 &&
    buf[3] === 71
  )
    return 'image/png';
  if (buf.length >= 3 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255)
    return 'image/jpeg';
  if (buf.length >= 5 && ascii(0, 5) === '%PDF-') return 'application/pdf';
  if (buf.length >= 4 && ascii(0, 4) === 'MThd') return 'audio/midi';
  if (buf.length >= 4 && ascii(0, 4) === 'glTF') return 'model/gltf-binary';
  if (
    buf.length >= 12 &&
    ascii(4, 8) === 'ftyp' &&
    !/m4a|mp4a/i.test(ascii(8, 12))
  )
    return 'video/mp4';
  return null;
}

function kindOf(mime: string | undefined, name: string | undefined): Kind {
  if (mime) {
    if (mime.startsWith('image/')) return 'image';
    if (mime.startsWith('audio/') && mime !== 'audio/midi') return 'audio';
    if (mime.startsWith('video/')) return 'video';
    if (mime === 'audio/midi') return 'other';
    if (TEXT_MIMES.includes(mime) || mime.startsWith('text/')) return 'text';
    if (mime === 'application/pdf') return 'other';
    if (mime.startsWith('model/')) return 'other';
    return 'other';
  }
  const ext = (name ?? '').split('.').pop()?.toLowerCase() ?? '';
  if (IMAGE_EXTS.includes(ext)) return 'image';
  if (AUDIO_EXTS.includes(ext)) return 'audio';
  if (VIDEO_EXTS.includes(ext)) return 'video';
  if (['md', 'markdown', 'txt', 'json'].includes(ext)) return 'text';
  return 'other';
}

export function MediaOutput({ assetId, name, mime, description, compact }: MediaOutputProps) {
  const [visible, setVisible] = useState(false);
  const [status, setStatus] = useState<Status>('idle');
  const [url, setUrl] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [resolvedName, setResolvedName] = useState<string | undefined>(name);
  const [resolvedMime, setResolvedMime] = useState<string | undefined>(mime);
  const [imgBroken, setImgBroken] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [zoom, setZoom] = useState<'fit' | 'actual'>('fit');
  const frameRef = useRef<HTMLDivElement>(null);
  const seqRef = useRef(0);
  const urlRef = useRef<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const blobRef = useRef<Blob | null>(null);
  const [action, setAction] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useDialogLightDismiss(dialogRef, viewerOpen);

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [assetId]);

  useEffect(() => {
    if (!visible) return;
    const seq = ++seqRef.current;
    let cancelled = false;
    setStatus('loading');
    setMessage(null);
    setText(null);
    setImgBroken(false);
    blobRef.current = null;
    setResolvedName(name);
    setResolvedMime(mime);
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    setUrl(null);
    (async () => {
      try {
        const meta = await api<ArtifactMeta>('/artifacts/' + encodeURIComponent(assetId));
        if (cancelled || seq !== seqRef.current) return;
        if (!name && typeof meta?.name === 'string') setResolvedName(meta.name);
        if (!mime && typeof meta?.mime === 'string') setResolvedMime(meta.mime);
        const blob = await (
          await request('/artifacts/' + encodeURIComponent(assetId) + '/content')
        ).blob();
        if (cancelled || seq !== seqRef.current) return;
        // Sniff the header when the stored mime is generic: a PDF saved as
        // octet-stream must still export as a PDF, never as a broken preview.
        let sniffed: string | undefined;
        try {
          const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
          sniffed = sniffMagic(head) ?? undefined;
        } catch {
          /* sniffing is best-effort */
        }
        const effectiveMime = mime ?? meta?.mime ?? sniffed;
        if (!mime && sniffed && meta?.mime === 'application/octet-stream') {
          setResolvedMime(sniffed);
        }
        void effectiveMime;
        const objectUrl = URL.createObjectURL(blob);
        if (cancelled || seq !== seqRef.current) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        blobRef.current = blob;
        urlRef.current = objectUrl;
        setUrl(objectUrl);
        if (kindOf(mime ?? meta?.mime ?? sniffed, name ?? meta?.name) === 'text') {
          try {
            const raw = await blob.text();
            if (!cancelled && seq === seqRef.current)
              setText(raw.slice(0, 64000));
          } catch {
            /* fall through to download-only */
          }
        }
        setStatus('ready');
      } catch {
        if (cancelled || seq !== seqRef.current) return;
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [assetId, visible, attempt, name, mime]);

  useEffect(
    () => () => {
      seqRef.current += 1;
      if (urlRef.current) {
        URL.revokeObjectURL(urlRef.current);
        urlRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    if (viewerOpen && dialogRef.current && !dialogRef.current.open) {
      dialogRef.current.showModal();
    }
  }, [viewerOpen]);

  async function perform(kind: 'save' | 'blender') {
    const blob = blobRef.current;
    if (!blob) return;
    setAction(kind);
    setMessage(null);
    try {
      const data = new Uint8Array(await blob.arrayBuffer());
      if (kind === 'blender') {
        await invoke('open_blender_reference', data);
        setMessage({ text: 'Reference image opened in Blender.' });
      } else {
        const saved = await invoke<boolean>('save_output', data, {
          headers: { 'x-output-name': encodeURIComponent(filename) },
        });
        if (saved) setMessage({ text: 'File saved.' });
      }
    } catch (e) {
      setMessage({ text: String(e instanceof Error ? e.message : e), error: true });
    } finally {
      setAction(null);
    }
  }

  const retry = () => setAttempt((n) => n + 1);
  const filename = resolvedName || assetId;
  const kind = kindOf(resolvedMime, resolvedName ?? name);
  const showError = status === 'error' || imgBroken;

  const save = isTauri() ? (
    <button
      type="button"
      className="wb-btn wb-btn-secondary wb-btn-xs"
      disabled={!!action}
      onClick={() => void perform('save')}
    >
      <DownloadSimple size={13} />
      <span>Export</span>
    </button>
  ) : (
    <a className="wb-btn wb-btn-secondary wb-btn-xs" href={url || undefined} download={filename}>
      <DownloadSimple size={13} />
      <span>Export</span>
    </a>
  );

  const blender = isTauri() && ['image/png', 'image/jpeg'].includes(resolvedMime || '') && (
    <button
      type="button"
      className="wb-btn wb-btn-secondary wb-btn-xs"
      disabled={!!action}
      onClick={() => void perform('blender')}
    >
      <Cube size={13} />
      <span>{action === 'blender' ? 'Opening Blender…' : 'Open in Blender'}</span>
    </button>
  );

  return (
    <div
      ref={frameRef}
      className={'mo-frame' + (compact ? ' mo-compact' : '')}
      data-asset-id={assetId}
    >
      {status !== 'ready' || !url || showError ? (
        <div className="mo-placeholder" role="status">
          {showError ? (
            <>
              <WarningCircle size={15} style={{ color: 'var(--danger)' }} />
              <span style={{ color: 'var(--danger)' }}>
                {imgBroken ? 'This file is not a valid image.' : 'Could not load this output.'}
              </span>
              <button type="button" className="wb-btn wb-btn-ghost wb-btn-xs" onClick={() => { setImgBroken(false); retry(); }}>
                Retry
              </button>
            </>
          ) : (
            <span className="wb-muted">Loading {filename}…</span>
          )}
        </div>
      ) : kind === 'image' ? (
        <>
          <button
            type="button"
            className="mo-thumbbutton"
            onClick={() => {
              setZoom('fit');
              setViewerOpen(true);
            }}
            aria-haspopup="dialog"
            aria-label={'Open image viewer for ' + filename}
          >
            <img className="mo-image" src={url} alt={description || filename} loading="lazy" onError={() => setImgBroken(true)} />
          </button>
          <div className="mo-actions">
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-btn-xs"
              onClick={() => {
                setZoom('fit');
                setViewerOpen(true);
              }}
            >
              <MagnifyingGlassPlus size={13} />
              <span>View image</span>
            </button>
            {save}
            {blender}
          </div>
        </>
      ) : kind === 'audio' ? (
        <div className="mo-audio">
          <audio controls preload="metadata" src={url}>
            Your browser cannot play this audio.
          </audio>
          {save}
        </div>
      ) : kind === 'video' ? (
        <div className="mo-video">
          <video controls preload="metadata" src={url} style={{ maxWidth: '100%' }}>
            Your browser cannot play this video.
          </video>
          <div className="mo-actions">{save}</div>
        </div>
      ) : kind === 'text' ? (
        <div className="mo-text">
          <div className="wb-row" style={{ marginBottom: 6 }}>
            <span className="wb-badge">{resolvedMime ?? 'text'}</span>
            {save}
          </div>
          <pre className="wb-output" style={{ maxHeight: 320, overflow: 'auto' }}>
            {text ?? 'Loading text…'}
          </pre>
        </div>
      ) : (
        <div className="mo-fallback">
          <span className="wb-muted">
            <FileText size={13} style={{ verticalAlign: -2 }} /> {filename}
            {resolvedMime ? ' (' + resolvedMime + ')' : ''}
            {resolvedMime === 'audio/midi'
              ? ' — MIDI exports for a DAW or synth; browsers cannot play it.'
              : resolvedMime?.startsWith('model/')
                ? ' — 3D mesh exports for Blender; preview unavailable.'
                : resolvedMime === 'application/pdf'
                  ? ' — PDF document.'
                  : ' — preview unavailable.'}
          </span>
          {save}
        </div>
      )}
      {description ? <p className="mo-description">{description}</p> : null}

      {viewerOpen && url && kind === 'image' && !imgBroken ? (
        <dialog
          ref={dialogRef}
          className="mo-native-dialog"
          aria-label={filename}
          onClose={() => setViewerOpen(false)}
          {...({ closedby: 'any' } as Record<string, string>)}
        >
          <div
            className={'mo-dialog' + (zoom === 'actual' ? ' mo-actual' : '')}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mo-dialogbar">
              <span className="mo-dialogname">{filename}</span>
              <div className="mo-dialogactions">
                <button
                  type="button"
                  className="wb-btn wb-btn-secondary wb-btn-xs"
                  onClick={() => setZoom((z) => (z === 'fit' ? 'actual' : 'fit'))}
                  aria-pressed={zoom === 'actual'}
                >
                  {zoom === 'fit' ? <ArrowsOutSimple size={13} /> : <ArrowsInSimple size={13} />}
                  <span>{zoom === 'fit' ? 'Actual size' : 'Fit to screen'}</span>
                </button>
                {save}
                {blender}
                <button
                  type="button"
                  ref={closeRef}
                  className="wb-btn wb-btn-ghost wb-btn-xs"
                  onClick={() => dialogRef.current?.close()}
                >
                  <X size={14} weight="bold" />
                  <span>Close</span>
                </button>
              </div>
            </div>
            <div className="mo-staging">
              <img
                className={zoom === 'fit' ? 'mo-fit' : 'mo-actualimg'}
                src={url}
                alt={description || filename}
                onError={() => { setViewerOpen(false); setImgBroken(true); }}
              />
            </div>
            {message && (
              <div className="mo-status-bar mo-message" role={message.error ? 'alert' : 'status'}>
                {message.text}
              </div>
            )}
          </div>
        </dialog>
      ) : null}
      {!viewerOpen && message && (
        <span className="mo-message" role={message.error ? 'alert' : 'status'}>
          {message.text}
        </span>
      )}
    </div>
  );
}
