import type { OutputLimit } from '../../../packages/contracts/output-limit';
import { useEffect, useState } from 'react';
import { api, upload } from './api';
import type { StudioScreen } from './UserGuide';

export type Profile = 'auto' | 'fast' | 'balanced' | 'best';
export type Operation =
  | 'chat'
  | 'vision'
  | 'decision'
  | 'image.generate'
  | 'image.edit'
  | 'audio.transcribe'
  | 'audio.synthesize'
  | 'audio.understand'
  | 'audio.music'
  | 'audio.sfx'
  | 'knowledge'
  | 'workflow'
  | 'evaluation'
  | 'code'
  | 'studio.tool';

export interface TaskBody {
  idempotencyKey: string;
  operation: Operation;
  prompt: string;
  model?: string;
  sessionId?: string;
  profile: Profile;
  assets: string[];
  options: Record<string, unknown>;
}

export interface Model {
  projectorCandidate?:boolean;
  projector?:string;
  id: string;
  family: string;
  name: string;
  runtime: string;
  format: string;
  bytes: number;
  providerKey: string;
  path: string;
  fingerprint: string;
  operations: string[];
  instances: { id: string; context: number | null; owner: string }[];
  available: boolean;
  reason?: string;
  context: number | null;
  maxContext?: number;
}

export const STUDIO_TOOL_IDS = [
  'studio:mask',
  'studio:depth',
  'studio:document',
  'studio:search',
  'studio:transcribe',
  'studio:diarize',
  'studio:stems',
  'studio:midi',
  'studio:mesh',
  'studio:krea',
  'studio:wan',
  'studio:ltx',
  'studio:upscale',
  'studio:denoise',
  'studio:h3',
  'studio:ideogram',
] as const;

export interface StudioToolStatus {
  id: string;
  name: string;
  input: string;
  ready: boolean;
  reason?: string;
  gates?: string[];
  missing?: string[];
}

export interface StudioOutputRef {
  id: string;
  name?: string;
  mime?: string;
}

export function studioOutputs(job: Job): StudioOutputRef[] {
  const r = job.result as { outputs?: StudioOutputRef[]; assetId?: string } | null;
  if (r && Array.isArray(r.outputs) && r.outputs.length) return r.outputs;
  const single = assetOf(job);
  return single ? [{ id: single }] : [];
}

export interface Job {
  id: string;
  operation: string;
  prompt: string;
  state: string;
  phase: string;
  created: string;
  sessionId: string;
  model: string | null;
  output: string;
  result: unknown;
  error: string | null;
}

export interface Session {
  id: string;
  title: string;
  updated: string;
}

export interface SessionDetail {
  id: string;
  title: string;
  jobs: Job[];
}

export interface Status {
  runtime: string;
  pressure: string;
  active: number;
  queued: number;
  memoryBytes: number;
  availableBytes: number;
  arch: string;
  platform: string;
  paused: boolean;
  diagnostic: string;
  waitingIds?: string[];
}

export interface AssetRec {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  created: string;
  manifest: unknown;
}

export interface Recipe {
  id: string;
  taskId?: string;
  name: string;
  operation: string;
  status: string;
  reason: string;
  source: string;
}

export interface KnowledgeSource {
  id: string;
  path: string;
  files: number;
  updated: string;
}

export interface KnowledgeHit {
  path: string;
  line: number;
  text: string;
  hash: string;
}

export interface Settings {
  lmPort: number;
  maxOutputTokens: OutputLimit;
  autoMtp: boolean;
  modelRoots: string[];
  defaultModel: string;
  managedFraction: number;
  headroomGiB: number;
}

export interface CatalogFit {
  status: 'fits' | 'too-large' | 'unknown';
  estimatedBytes: number | null;
  totalBytes: number;
  budgetBytes: number;
  availableBytes: number;
  currentlyLimited: boolean;
}

export interface CatalogRecipe {
  id: string;
  name: string;
  worker: string;
  workerReady: boolean;
}

export interface CatalogEntry {
  evidence?:{format:string;runtime:string;source:string;validation:string;detail:string};
  taskId?:string;
  repo: string;
  revision: string;
  gated: boolean;
  license: string | null;
  bytes: number;
  components: number;
  name: string;
  purpose: string;
  fit: CatalogFit;
  recipes: CatalogRecipe[];
  directGGUF: boolean;
  modelDirectory: string;
}

export interface CatalogDownload {
  id: string;
  repo: string;
  state: 'downloading' | 'complete' | 'cancelled' | 'failed';
  bytes: number;
  file: string;
  path: string;
  error: string;
}

export interface RoutePreview {
  chosen: Model | null;
  reason: string;
  alternatives: { name: string; reason: string }[];
}

export type View = StudioScreen | 'guide';

export const TERMINAL = new Set([
  'completed',
  'cancelled',
  'canceled',
  'interrupted',
  'failed',
  'succeeded',
]);

export function isActive(j: Job): boolean {
  return !TERMINAL.has(j.state);
}

export function assetOf(job: Job): string | undefined {
  return (job.result as { assetId?: string } | null)?.assetId;
}

export function task(
  operation: Operation,
  prompt: string,
  extra?: Partial<Omit<TaskBody, 'idempotencyKey' | 'operation' | 'prompt'>>,
): TaskBody {
  return {
    idempotencyKey: crypto.randomUUID(),
    operation,
    prompt,
    profile: 'auto',
    assets: [],
    options: {},
    ...extra,
  };
}

export function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  const u = ['KiB', 'MiB', 'GiB', 'TiB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${u[i]}`;
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
}

export function fmtRelative(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const diff = Date.now() - d.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function sessionLabel(title: string): string {
  const t = title.trim() || 'Untitled session';
  return t.length > 72 ? `${t.slice(0, 72)}…` : t;
}

export function friendlyModelName(model: string | null | undefined): string {
  if (!model) return 'Auto';
  if (model.startsWith('drawthings:flux3-klein-distilled:')) return 'FLUX 3 Image Klein · Draw Things';
  if (model.startsWith('lm:')) return model.slice(3);
  return model;
}

export function basenameOf(p: string): string {
  const trimmed = p.replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  return idx >= 0 ? trimmed.slice(idx + 1) || trimmed : trimmed;
}

export function copyText(t: string): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return Promise.resolve(false);
  return navigator.clipboard
    .writeText(t)
    .then(() => true)
    .catch(() => false);
}

export async function pickAndUpload(
  kind: 'image' | 'audio',
  onId: (id: string) => void,
  setError: (s: string | null) => void,
  onUploaded?: () => void,
): Promise<void> {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = kind === 'image' ? 'image/*' : 'audio/*';
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    setError(null);
    try {
      const r = await upload(f);
      onId(r.id);
      onUploaded?.();
    } catch (e) {
      setError(errMsg(e));
    }
  };
  input.click();
}

export function usePollJob(id: string | null): Job | null {
  const [job, setJob] = useState<Job | null>(null);
  useEffect(() => {
    if (!id) {
      setJob(null);
      return;
    }
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    async function tick() {
      try {
        const next = await api<Job>(`/jobs/${id}`);
        if (stop) return;
        setJob(next);
        if (!isActive(next)) return;
      } catch {
        /* Retry temporary coordinator disconnects. */
      }
      if (!stop) timer = setTimeout(tick, 900);
    }
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [id]);
  return job?.id === id ? job : null;
}

export function useMediaJob(key: string, onDone: () => void) {
  const storageKey = 'wb-last-media-' + key;
  const [id, setId] = useState<string | null>(() => sessionStorage.getItem(storageKey));
  const job = usePollJob(id);
  const finished = job && !isActive(job) ? job.id : null;
  useEffect(() => {
    if (finished) onDone();
  }, [finished, onDone]);
  return {
    job,
    track: (nextId: string) => {
      sessionStorage.setItem(storageKey, nextId);
      setId(nextId);
    },
  };
}
