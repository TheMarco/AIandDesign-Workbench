// Shared by the review screen and the coordinator. Only the coordinator decides
// which files, licenses and runtime a task actually uses.
export interface SetupTask {
  id: string;
  name: string;
  group: string;
  description: string;
  bytes: number;
  runtime: string;
  ramBytes: number;
  budgetBytes: number;
  fits: boolean;
  ready: boolean;
  installed: boolean;
  onDisk: boolean;
  licenses: { name: string; url: string; gated: boolean }[];
  destination: string;
  runtimeSpace: number;
  runtimeKey: string;
  components: { key: string; remaining: number; reusable?: number }[];
  needsCompiler?: boolean;
  managed?: boolean;
  needsRepair?: boolean;
  binding?: string;
  vision?: boolean;
}

export interface InstallInfo {
  id: string;
  directory: string;
  task: string;
  state: 'installing' | 'ready' | 'failed' | 'cancelled' | 'access';
  phase: string;
  file: string;
  received: number;
  total: number;
  error: string;
}

export interface BatchItem {
  id: string;
  state: 'waiting' | 'installing' | 'checking' | 'ready' | 'failed' | 'access' | 'existing' | 'incompatible';
  detail?: string;
  check?: { state: 'passed' | 'failed' | 'skipped'; detail: string; needsInput?: boolean };
}

export interface InstallBatch {
  id: string;
  directory: string;
  state: 'installing' | 'finished' | 'cancelled' | 'interrupted';
  items: BatchItem[];
  verify: boolean;
  repair?: boolean;
  reuse?: boolean;
  resumeKey?: string;
}

export interface SetupResponse {
  directory: string;
  tasks: SetupTask[];
  install: InstallInfo | null;
  batch: InstallBatch | null;
  freeBytes: number | null;
  memoryBytes: number;
  chip?: string;
  importDirectory?: string;
}

export const essentials = [
  'gguf:Qwen/Qwen2.5-1.5B-Instruct-GGUF',
  'audio.kokoro-82m',
  'audio.whisper-large-v3-turbo',
  'image.flux2-klein4.generate',
];

export function estimateSetup(tasks: SetupTask[], reuse=true, repair=false) {
  const files = new Map<string, number>();
  const local = new Map<string, number>();
  const runtimes = new Map<string, number>();
  for (const task of tasks) {
    if (!task.fits || (task.ready && !repair)) continue;
    for (const part of task.components) {
      files.set(part.key, part.remaining);
      if(reuse)local.set(part.key,Math.min(part.remaining,part.reusable ?? 0));
    }
    runtimes.set(task.runtimeKey, Math.max(runtimes.get(task.runtimeKey) ?? 0, task.runtimeSpace));
  }
  const sum = (values: Map<string, number>) => [...values.values()].reduce((a, b) => a + b, 0);
  const reusable = sum(local);
  const download = sum(files) - reusable;
  const allowance = sum(runtimes);
  return { download, reusable, allowance, required: download + reusable + allowance + (runtimes.size ? 128 * 2 ** 20 : 0) };
}
