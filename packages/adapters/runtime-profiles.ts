import {statSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {z} from 'zod';
import {canonical,digest,type Store} from '../storage';

export const AUTO_CONTEXT = 8192;

const CacheType = z.enum(['f16','f32','q8_0','q4_0']);
export const SamplingSchema = z.object({
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  topK: z.number().int().min(1).max(100).optional(),
  minP: z.number().min(0).max(1).optional(),
  repeatPenalty: z.number().min(0).max(2).optional(),
  seed: z.number().int().min(0).max(4294967295).optional(),
}).strict();
export type Sampling = z.infer<typeof SamplingSchema>;

export const RuntimeProfileSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(80),
  modelId: z.string().min(1).max(512).nullable(),
  build: z.string().min(1).max(256),
  context: z.number().int().min(512).max(0x7fffffff),
  nBatch: z.number().int().min(1).max(8192),
  nUbatch: z.number().int().min(1).max(8192),
  cacheTypeK: CacheType,
  cacheTypeV: CacheType,
  flashAttn: z.boolean(),
  sampling: SamplingSchema,
}).strict();
export type RuntimeProfile = z.infer<typeof RuntimeProfileSchema>;

export const RuntimeProfileInputSchema = RuntimeProfileSchema.omit({id: true}).extend({
  id: z.string().min(1).max(128).optional(),
  name: z.string().min(1).max(80),
}).strict();
export type RuntimeProfileInput = z.infer<typeof RuntimeProfileInputSchema>;

export interface ResolvedRuntime {
  id: string | null;
  name: string;
  context: number;
  binary: string | undefined;
  build: string;
  launchArgs: string[];
  sampling: Record<string, unknown>;
  signature: string;
}

export interface BuildOption {
  id: string;
  label: string;
  binary: string | undefined;
  source: 'default' | 'managed' | 'detected';
  version: string;
  present: boolean;
}

const PROFILES_KEY = 'runtime-profiles';
const SELECTION_KEY = 'runtime-profile-selection';
const MANAGED_KEY = 'task-llama-servers';

function defaultSearchPaths(): string[] {
  const home = os.homedir();
  const resources = process.env.WB_RESOURCES || process.cwd();
  return [
    path.join(resources, 'tools/llama/llama-server'),
    '/opt/homebrew/bin/llama-server',
    '/usr/local/bin/llama-server',
    path.join(home, '.cache/lm-studio/extensions/backends/llama.cpp-mac-arm64-apple-metal-advsimd-2.86.1/llama-server'),
  ];
}

export function defaultBinaryPath(): string | undefined {
  return defaultSearchPaths().find((p) => {
    try {
      return statSync(p, {throwIfNoEntry: false})?.isFile() ?? false;
    } catch {
      return false;
    }
  });
}

function managedVersion(bin: string): string {
  const dir = path.basename(path.dirname(bin));
  return dir.startsWith('llama-') && dir.length > 6 ? dir.slice(6) : 'managed';
}

export function listKnownBuilds(store: Store): BuildOption[] {
  const out: BuildOption[] = [];
  const seen = new Set<string>();
  const push = (id: string, label: string, binary: string | undefined, source: BuildOption['source'], version: string) => {
    const key = binary ?? ('missing:' + id);
    if (seen.has(key)) return;
    seen.add(key);
    let present = false;
    if (binary) {
      try {
        present = statSync(binary, {throwIfNoEntry: false})?.isFile() ?? false;
      } catch {
        present = false;
      }
    }
    out.push({id, label, binary: present ? binary : undefined, source, version, present});
  };
  const fallback = defaultBinaryPath();
  push('default', fallback ? 'Default llama-server' : 'Default llama-server (not installed)', fallback, 'default', 'default');
  let managed: string[] = [];
  try {
    managed = Object.values(store.setting<Record<string, string>>(MANAGED_KEY, {}));
  } catch {
    managed = [];
  }
  const counts = new Map<string, number>();
  for (const bin of managed) {
    if (typeof bin !== 'string' || !bin || path.isAbsolute(bin) === false) continue;
    const version = managedVersion(bin);
    const n = (counts.get(version) ?? 0) + 1;
    counts.set(version, n);
    push('managed:' + version + (n > 1 ? ':' + n : ''), 'Managed runtime ' + version, bin, 'managed', version);
  }
  const labels: Array<[string, string]> = [
    ['bundled', 'Bundled tools build'],
    ['homebrew', 'Homebrew llama-server'],
    ['usr-local', 'Local /usr/local build'],
    ['lm-studio', 'LM Studio backend build'],
  ];
  defaultSearchPaths().forEach((p, i) => {
    if (p === fallback) return;
    push('detected:' + labels[i][0], labels[i][1], p, 'detected', labels[i][0]);
  });
  return out;
}

function resolveBuild(build: string, store: Store): {binary: string | undefined; present: boolean} {
  if (build === 'default') {
    const bin = defaultBinaryPath();
    return {binary: bin, present: !!bin};
  }
  const found = listKnownBuilds(store).find((b) => b.id === build);
  if (found && found.present) return {binary: found.binary, present: true};
  return {binary: undefined, present: false};
}

export function launchArgsFor(p: Pick<RuntimeProfile, 'context' | 'nBatch' | 'nUbatch' | 'cacheTypeK' | 'cacheTypeV' | 'flashAttn'>): string[] {
  const args = [
    '--ctx-size', String(p.context),
    '--batch-size', String(p.nBatch),
    '--ubatch-size', String(p.nUbatch),
    '--cache-type-k', p.cacheTypeK,
    '--cache-type-v', p.cacheTypeV,
  ];
  args.push('--flash-attn', p.flashAttn ? 'on' : 'off');
  return args;
}

export function samplingForApi(s: Sampling): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (s.temperature !== undefined) out.temperature = s.temperature;
  if (s.topP !== undefined) out.top_p = s.topP;
  if (s.topK !== undefined) out.top_k = s.topK;
  if (s.minP !== undefined) out.min_p = s.minP;
  if (s.repeatPenalty !== undefined) out.repeat_penalty = s.repeatPenalty;
  if (s.seed !== undefined) out.seed = s.seed;
  return out;
}

function signatureFor(parts: unknown): string {
  return digest(canonical(parts));
}

function binaryStamp(bin: string | undefined): string {
  if (!bin) return 'missing';
  try {
    const s = statSync(bin, {throwIfNoEntry: false});
    return s ? bin + ':' + s.mtimeMs + ':' + s.size : 'missing:' + bin;
  } catch {
    return 'missing:' + bin;
  }
}

export function autoResolved(defaultBinary?: string): ResolvedRuntime {
  const binary = defaultBinary ?? defaultBinaryPath();
  return {
    id: null,
    name: 'Auto',
    context: AUTO_CONTEXT,
    binary,
    build: binary && /^llama-b[0-9]+$/.test(path.basename(path.dirname(binary))) ? managedVersion(binary) : 'default',
    launchArgs: [],
    sampling: {},
    signature: signatureFor(['auto', AUTO_CONTEXT, binaryStamp(binary), 'default', [], {}]),
  };
}

function storedProfiles(store: Store): RuntimeProfile[] {
  return store.setting<RuntimeProfile[]>(PROFILES_KEY, []);
}

function storedSelection(store: Store): Record<string, string> {
  return store.setting<Record<string, string>>(SELECTION_KEY, {});
}

export function listRuntimeProfiles(store: Store): RuntimeProfile[] {
  return storedProfiles(store);
}

export function getRuntimeProfile(store: Store, id: string): RuntimeProfile | undefined {
  return storedProfiles(store).find((p) => p.id === id);
}

export function selectionFor(store: Store, modelId: string): string | null {
  return storedSelection(store)[modelId] ?? null;
}

export function resolveRuntimeProfile(store: Store, modelId: string, defaultBinary?: string): ResolvedRuntime {
  const selected = storedSelection(store)[modelId];
  const profile = selected ? storedProfiles(store).find((p) => p.id === selected) : undefined;
  if (!profile) return autoResolved(defaultBinary);
  const binary = profile.build === 'default' ? autoResolved(defaultBinary).binary : resolveBuild(profile.build, store).binary;
  const launchArgs = launchArgsFor(profile);
  const sampling = samplingForApi(profile.sampling);
  return {
    id: profile.id,
    name: profile.name,
    context: profile.context,
    binary,
    build: profile.build,
    launchArgs,
    sampling,
    signature: signatureFor([profile.id, profile.context, binaryStamp(binary), profile.build, launchArgs, sampling]),
  };
}

function assertPortableBuild(build: string): void {
  if (path.isAbsolute(build) || build.includes('/') || build.includes('\\')) {
    throw new Error('Bind the profile to a known local build id, not a file path.');
  }
}

export function saveRuntimeProfile(store: Store, input: RuntimeProfileInput): RuntimeProfile {
  assertPortableBuild(input.build);
  const parsed = RuntimeProfileInputSchema.parse(input);
  const profiles = storedProfiles(store);
  const id = parsed.id ?? ('rp_' + digest(canonical([parsed.name, parsed.modelId, Date.now()])).slice(0, 16));
  const record: RuntimeProfile = {...parsed, id};
  RuntimeProfileSchema.parse(record);
  store.set(PROFILES_KEY, [...profiles.filter((p) => p.id !== id), record]);
  return record;
}

export function deleteRuntimeProfile(store: Store, id: string): boolean {
  const profiles = storedProfiles(store);
  if (!profiles.some((p) => p.id === id)) return false;
  store.set(PROFILES_KEY, profiles.filter((p) => p.id !== id));
  const selection = storedSelection(store);
  let changed = false;
  for (const modelId of Object.keys(selection)) {
    if (selection[modelId] === id) {
      delete selection[modelId];
      changed = true;
    }
  }
  if (changed) store.set(SELECTION_KEY, selection);
  return true;
}

export function selectRuntimeProfile(store: Store, modelId: string, profileId: string | null): void {
  if (!modelId) throw new Error('Select an exact model id.');
  const selection = storedSelection(store);
  if (profileId === null) {
    if (selection[modelId] !== undefined) {
      delete selection[modelId];
      store.set(SELECTION_KEY, selection);
    }
    return;
  }
  if (!storedProfiles(store).some((p) => p.id === profileId)) throw new Error('Unknown runtime profile.');
  selection[modelId] = profileId;
  store.set(SELECTION_KEY, selection);
}

export function exportRuntimeProfiles(store: Store): {version: 1; profiles: RuntimeProfile[]; selection: Record<string, string>} {
  const profiles = storedProfiles(store).map((p) => {
    const {...portable} = RuntimeProfileSchema.parse(p);
    if (path.isAbsolute(portable.build)) portable.build = 'default';
    return portable;
  });
  const selection = storedSelection(store);
  return {version: 1, profiles, selection};
}

export function importRuntimeProfiles(store: Store, data: unknown): {profiles: RuntimeProfile[]; selection: Record<string, string>} {
  const parsed = z.object({
    version: z.literal(1),
    profiles: z.array(RuntimeProfileSchema).max(100),
    selection: z.record(z.string().min(1).max(512), z.string().min(1).max(128)),
  }).strict().parse(data);
  for (const p of parsed.profiles) assertPortableBuild(p.build);
  const ids = new Set(parsed.profiles.map((p) => p.id));
  const selection: Record<string, string> = {};
  for (const [modelId, profileId] of Object.entries(parsed.selection)) {
    if (ids.has(profileId)) selection[modelId] = profileId;
  }
  store.db.transaction(()=>{
    store.set(PROFILES_KEY,[...storedProfiles(store).filter(p=>!ids.has(p.id)),...parsed.profiles]);
    store.set(SELECTION_KEY,{...storedSelection(store),...selection});
  })();
  return {profiles: parsed.profiles, selection};
}
