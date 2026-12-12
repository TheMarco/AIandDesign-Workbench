import path from 'node:path';
import {rmSync} from 'node:fs';
import {command} from '../../packages/core/scheduler';
import {libraryDestination} from './task-setup';
import { existsSync, lstatSync, readFileSync, realpathSync, readlinkSync, statSync } from 'node:fs';
import { randomUUID,createHash } from 'node:crypto';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { Fault } from '../../packages/storage';
import type { Store } from '../../packages/storage';
import type { Jobs } from '../../packages/core/jobs';
import { publishers, verifyFile } from '../../packages/adapters/acquire';
import { componentDir, studioLibrary } from '../../packages/adapters/studio';
import { drawManifest } from '../../packages/adapters/draw-things';
import {resourceDir} from '../../packages/adapters/inventory';
import { reuseSample, sampleDocumentPdf, sampleToneWav } from './setup-samples';
import { drawPackages,studioTools } from '../../packages/adapters/studio';
import { taskPlans, type TaskPlan } from '../../packages/adapters/task-plans';

type JobsLike = Pick<Jobs, 'store' | 'inv' | 'submit' | 'cancel'>;

const base = '/api/v1/offline-library';
const MAX_TASKS = 8;

export type SmokeState = 'passed' | 'failed' | 'skipped';
export interface SmokeOutcome {
  state: SmokeState;
  jobId?: string;
  modelId?: string;
  detail: string;
  needsInput?: boolean;
}
export interface TaskReport {
  id: string;
  name: string;
  ok: boolean;
  issues: string[];
  missing: string[];
  smoke: SmokeOutcome;
}
export interface ScanRecord {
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

type ManifestFile = { name: string; bytes: number; sha256?: string; gitBlob?: string };

const physicalDir = (file: string) => lstatSync(file, { throwIfNoEntry: false })?.isDirectory() === true;

function driveOk(dir: string): boolean {
  try {
    return physicalDir(dir);
  } catch {
    return false;
  }
}

function runtimeVersion(key: 'llama' | 'uv'): string {
  try {
    const raw = JSON.parse(readFileSync(path.join(resourceDir(), 'recipes/setup-runtimes.json'), 'utf8'));
    return String(raw[key]?.version ?? '');
  } catch {
    return '';
  }
}

/** Pinned byte/hash check for a list of manifest files inside dir. Offline only. */
export async function verifyFiles(
  dir: string,
  files: ManifestFile[],
  signal?: AbortSignal,
): Promise<{ missing: string[]; mismatched: string[] }> {
  const missing: string[] = [];
  const mismatched: string[] = [];
  for (const f of files) {
    signal?.throwIfAborted();
    const target = path.join(dir, f.name);
    if(existsSync(target)&&!realpathSync(target).startsWith(realpathSync(dir)+path.sep)){mismatched.push(f.name);continue}
    const stat = statSync(target, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size !== f.bytes) {
      missing.push(f.name);
      continue;
    }
    if (!(await verifyFile(target, f, signal))) mismatched.push(f.name);
  }
  return { missing, mismatched };
}

function ggufKind(plan: TaskPlan): boolean {
  return plan.kind === 'gguf';
}

function mainGguf(files: ManifestFile[]): ManifestFile[] {
  return files.filter((f) => f.name.toLowerCase().endsWith('.gguf') && !/mmproj|projector/i.test(f.name));
}

function projectorFiles(files: ManifestFile[]): ManifestFile[] {
  return files.filter((f) => /mmproj|projector/i.test(f.name));
}

/** Small offline smoke spec per task. Returns needsInput when a user file is required. */
export function smokeSpecFor(plan: TaskPlan, hasInput=false,sourceId?:string):
  | { operation: string; prompt: string; options: Record<string, unknown>; input?: boolean }
  | { needsInput: string } {
  if (plan.kind === 'gguf' || plan.id === 'text.mlx-lm') {
    if(plan.parts?.[0]?.visionPair)return {operation:'vision',prompt:'Name the color on the left, then the color on the right. Answer with only the two colors.',options:{maxTokens:160},input:true};
    return {operation:'chat',prompt:'Reply with the word READY.',options:{maxTokens:128}};
  }
  if(plan.kind==='draw'||plan.id.startsWith('image.'))return {operation:'image.generate',prompt:'A small gray square',options:{width:512,height:512,steps:4,expandPrompt:false}};
  if(plan.kind==='recipe'){
    if(plan.id.includes('whisper')||plan.id.includes('qwen2-audio')){
      if(!hasInput)return {needsInput:'Choose a short audio recording.'};
      return {operation:plan.id.includes('whisper')?'audio.transcribe':'audio.understand',prompt:'Describe the recording.',options:{},input:true};
    }
    if(plan.id.includes('tts')||plan.id.includes('kokoro'))return {operation:'audio.synthesize',prompt:'Ready.',options:{}};
    return {operation:plan.id.endsWith('sfx')?'audio.sfx':'audio.music',prompt:'Three soft piano notes.',options:{duration:5}};
  }
  const tool=studioTools().find(t=>'studio:'+t.id===plan.id);
  if(!tool)return {needsInput:'Unknown Studio tool.'};
  if(tool.input==='source'&&!sourceId)return {needsInput:'Choose an indexed Knowledge folder.'};
  const input=!['prompt','prompt-image','source'].includes(tool.input);
  if(input&&!hasInput)return {needsInput:'Choose a small '+(tool.input==='point-image'?'image':tool.input)+' file.'};
  const opts:Record<string,unknown>=tool.input==='source'?{sourceId}:tool.input==='point-image'?{x:0,y:0}:{};
  if(tool.draw){Object.assign(opts,{width:512,height:512,steps:4});if(tool.extension==='mp4')opts.frames=5}
  return {operation:'studio.tool',prompt:'A red cube on a table',options:opts,input};
}
/** Exact local model id for a smoke job. Never falls back to another binding. */
export function smokeModelId(
  plan: TaskPlan,
  inv: { models: { id: string; available: boolean; path: string }[] },
  store: Store,
  library: string,
): { id: string } | { error: string } {
  const available = inv.models.filter((m) => m.available);
  if (plan.kind === 'gguf') {
    const dir = componentDir(library, plan.parts[0]);
    const part=plan.parts[0];
    const name=part.visionPair?.model??mainGguf(part.files)[0]?.name;
    const hit=available.find(m=>m.id.startsWith('GGUF:')&&m.path===path.join(dir,name??''));
    if (hit) return { id: hit.id };
    return { error: 'No verified local GGUF binding for ' + plan.parts[0].repo + '. Verify the component folder first.' };
  }
  if (plan.kind === 'draw') {
    const id = 'drawthings:flux3-klein-distilled:image.generate';
    if (available.some((m) => m.id === id)) return { id };
    return { error: 'Draw Things binding is not available. Verify the native components first.' };
  }
  if (plan.kind === 'recipe') {
    if (available.some((m) => m.id === plan.id)) return { id: plan.id };
    return { error: 'Recipe binding ' + plan.id + ' is not installed. Verify the components first.' };
  }
  if (available.some((m) => m.id === plan.id)) return { id: plan.id };
  void store;
  return { error: 'Studio binding ' + plan.id + ' is not available. Verify the components first.' };
}

async function verifyPlan(
  plan: TaskPlan,
  library: string,
  store: Store,
  inv: JobsLike['inv'],
  signal?: AbortSignal,
): Promise<{ ok: boolean; issues: string[]; missing: string[] }> {
  const issues: string[] = [];
  const missing: string[] = [];
  if (!driveOk(library)) {
    return {
      ok: false,
      issues: ['Drive disconnected: reconnect ' + library + ' and recheck. No files were changed or downloaded.'],
      missing,
    };
  }
  const entries = publishers();
  if (ggufKind(plan)) {
    const part = plan.parts[0];
    const pinned = entries[part.repo];
    const files: ManifestFile[] = pinned ? pinned.files : part.files;
    const dir = componentDir(library, part);
    if (!physicalDir(dir)) {
      issues.push('Missing component folder: ' + path.basename(dir) + ' for ' + part.repo + '.');
      missing.push(...files.map((f) => f.name));
    } else {
      const checked = await verifyFiles(dir, files, signal);
      missing.push(...checked.missing);
      for (const name of checked.missing) issues.push('Missing or wrong-sized component: ' + name + '.');
      for (const name of checked.mismatched) issues.push('Checksum mismatch: ' + name + ' differs from the pinned manifest.');
      const mains = mainGguf(files);
      if (mains.length && mains.every((m) => checked.missing.includes(m.name) || checked.mismatched.includes(m.name))) {
        issues.push('Main GGUF weight is missing or changed: ' + mains.map((m) => m.name).join(', ') + '.');
      }
      const projectors = projectorFiles(files);
      for (const p of projectors) {
        if (checked.missing.includes(p.name) || checked.mismatched.includes(p.name)) {
          issues.push('Required vision projector in manifest is missing or changed: ' + p.name + '.');
        }
      }
    }
    const llamaVer = runtimeVersion('llama');
    const bin = llamaVer ? path.join(library, '.workbench-envs', 'llama-' + llamaVer, 'llama-server') : '';
    if (!bin || !statSync(bin, { throwIfNoEntry: false })?.isFile()) {
      issues.push('Missing runtime executable: ' + (bin || '.workbench-envs/llama-*/llama-server') + '.');
      missing.push(path.basename(bin || 'llama-server'));
    }
    if(bin&&existsSync(bin)){
      const manifest=JSON.parse(readFileSync(path.join(resourceDir(),'recipes/llama-runtime-files.json'),'utf8')) as {version:string;files:(ManifestFile&{target?:string})[]};
      if(manifest.version!==llamaVer)issues.push('The installed runtime version has no matching file manifest.');
      else for(const file of manifest.files){
        signal?.throwIfAborted();
        const target=path.join(path.dirname(bin),file.name),stat=lstatSync(target,{throwIfNoEntry:false});
        if(!stat){missing.push(file.name);issues.push('Missing runtime component: '+file.name)}
        else if(file.target?(!stat.isSymbolicLink()||readlinkSync(target)!==file.target):!(await verifyFile(target,file,signal))){
          issues.push('Changed runtime component: '+file.name);
        }
      }
    }
    const bound = store.setting<Record<string, string>>('task-llama-servers', {});
    const boundBin = bound[dir];
    if (!boundBin || !statSync(boundBin, { throwIfNoEntry: false })?.isFile()) {
      issues.push('Incorrect GGUF binding: no verified llama-server is registered for this component folder.');
    } else if (bin && realpathSyncSafe(boundBin) !== realpathSyncSafe(bin)) {
      issues.push('Incorrect GGUF binding: registered llama-server does not match this library.');
    }
    let roots: string[] = [];
    try {
      roots = inv.settings().modelRoots ?? [];
    } catch {
      roots = [];
    }
    if (!roots.includes(dir)) issues.push('Incorrect GGUF binding: model roots do not include this component folder.');
    return { ok: issues.length === 0, issues, missing };
  }
  if (plan.kind === 'draw') {
    const manifest = drawManifest();
    const dir = path.join(library, 'draw-things');
    if (!physicalDir(dir)) {
      issues.push('Missing component folder: draw-things.');
      missing.push(...manifest.files.map((f) => f.name));
    } else {
      const checked = await verifyFiles(dir, manifest.files, signal);
      missing.push(...checked.missing);
      for (const name of checked.missing) issues.push('Missing or wrong-sized component: ' + name + '.');
      for (const name of checked.mismatched) issues.push('Checksum mismatch: ' + name + ' differs from the pinned manifest.');
    }
    const cli = path.join(library, '.workbench-envs', 'draw-things-cli');
    if (!statSync(cli, { throwIfNoEntry: false })?.isFile()) {
      issues.push('Missing runtime executable: .workbench-envs/draw-things-cli.');
      missing.push('draw-things-cli');
    } else if (!(await verifyFile(cli, { name: 'draw-things-cli', bytes: statSync(cli).size, sha256: manifest.cli.sha256 }, signal))) {
      issues.push('Checksum mismatch: draw-things-cli differs from the pinned runtime.');
    }
    const bound = store.setting<{ bin: string; dir: string } | null>('draw-things', null);
    if (!bound || realpathSyncSafe(bound.bin) !== realpathSyncSafe(cli) || realpathSyncSafe(bound.dir) !== realpathSyncSafe(dir)) {
      issues.push('Incorrect Draw Things binding: no registered executable and model directory.');
    }
    return { ok: issues.length === 0, issues, missing };
  }
  // recipe + studio (non-gguf)
  for (const part of plan.parts) {
    const pinned = entries[part.repo];
    const files: ManifestFile[] = pinned ? pinned.files : part.files;
    const dir = componentDir(library, part);
    if (!physicalDir(dir)) {
      issues.push('Missing component folder: ' + path.basename(dir) + ' for ' + part.repo + '.');
      missing.push(...files.map((f) => f.name));
      continue;
    }
    const checked = await verifyFiles(dir, files, signal);
    missing.push(...checked.missing);
    for (const name of checked.missing) issues.push('Missing or wrong-sized component: ' + name + ' (' + part.repo + ').');
    for (const name of checked.mismatched) issues.push('Checksum mismatch: ' + name + ' (' + part.repo + ') differs from the pinned manifest.');
  }
  if (plan.family) {
    const python = path.join(library, '.workbench-envs', plan.family, 'bin/python');
    const ready = path.join(library, '.workbench-envs', plan.family, '.workbench-ready');
    if (!statSync(python, { throwIfNoEntry: false })?.isFile()) {
      issues.push('Missing runtime executable: .workbench-envs/' + plan.family + '/bin/python.');
      missing.push('bin/python');
    }
    if(existsSync(python)&&!realpathSyncSafe(python).startsWith(realpathSyncSafe(library)+path.sep))issues.push('The worker Python executable resolves outside this library. Run setup on this drive.');
    if(existsSync(ready)){
      const signature=createHash('sha256').update(readFileSync(path.join(resourceDir(),'environments',plan.family+'.lock'))).update(readFileSync(path.join(resourceDir(),'scripts/setup-studio-worker.sh'))).digest('hex');
      if(readFileSync(ready,'utf8').trim()!==signature)issues.push('Installed worker uses a different dependency lock. Run task setup again.');
    }
    if (!existsSync(ready)) issues.push('Missing runtime marker: .workbench-envs/' + plan.family + '/.workbench-ready.');
  }
  if (plan.kind === 'recipe') {
    const installed = store.setting<{ id: string; path: string }[]>('installed-recipes', []);
    const expected = plan.parts.length ? componentDir(library, plan.parts[0]) : library;
    if (!installed.some((m) => m.id === plan.id && m.path === expected)) {
      issues.push('Incorrect recipe binding: ' + plan.id + ' is not registered for this library.');
    }
  } else if (plan.id.startsWith('studio:')) {
    const toolId = plan.id.slice('studio:'.length);
    const natives = drawPackages()[toolId];
    if (natives) {
      const dir = path.join(library, 'draw-things');
      const checked = await verifyFiles(dir, natives, signal);
      missing.push(...checked.missing);
      for (const name of checked.missing) issues.push('Missing or wrong-sized component: ' + name + '.');
      for (const name of checked.mismatched) issues.push('Checksum mismatch: ' + name + ' differs from the pinned manifest.');
      const marker = path.join(dir, '.workbench-' + toolId + '-ready');
      if (!existsSync(marker)) issues.push('Missing runtime marker: draw-things/.workbench-' + toolId + '-ready.');
      const cli = path.join(library, '.workbench-envs', 'draw-things-cli');
      if (!statSync(cli, { throwIfNoEntry: false })?.isFile()) {
        issues.push('Missing runtime executable: .workbench-envs/draw-things-cli.');
        missing.push('draw-things-cli');
      }
    }
    const lib = store.setting('task-library:' + plan.id, '');
    if (lib !== library) issues.push('Incorrect library binding: this task was set up in ' + String(lib) + '.');
  }
  return { ok: issues.length === 0, issues, missing };
}

function realpathSyncSafe(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}

function installBusy(store: Store): boolean {
  return store.setting<{ state?: string } | null>('task-setup-install', null)?.state === 'installing'
    || store.setting<{ state?: string } | null>('task-setup-batch', null)?.state === 'installing';
}

async function waitForJob(store: Store, id: string, signal: AbortSignal): Promise<void> {
  const terminal = new Set(['completed', 'failed', 'cancelled', 'interrupted']);
  const start = Date.now();
  while (!signal.aborted) {
    const job = store.get(id);
    if (terminal.has(job.state)) return;
    if (Date.now() - start > 610_000) throw new Error('Smoke job timed out. Check Runs for progress.');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  signal.throwIfAborted();
}

export function offlineLibraryRoutes(app: FastifyInstance, jobs: JobsLike) {
  const { store, inv } = jobs;
  let controller: AbortController | undefined;
  let running: Promise<void> | undefined;

  const saved = store.setting<ScanRecord | null>('offline-library-scan', null);
  if (saved?.state === 'scanning') {
    const interrupted: ScanRecord = {
      ...saved,
      state: 'interrupted',
      phase: 'Interrupted',
      error: 'Workbench closed during verification. Recheck to reuse on-drive files.',
    };
    store.set('offline-library-scan', interrupted);
  }
  app.addHook('onClose', async () => {
    controller?.abort();
    await running;
  });

  function snapshot() {
    const directory = studioLibrary(store);
    const scan = store.setting<ScanRecord | null>('offline-library-scan', null);
    const results = store.setting<Record<string, TaskReport>>('offline-library-results', {});
    return { directory, scan, results };
  }

  app.get(base, async () => snapshot());

  app.post(base + '/start', async (request) => {
    const q = z.object({ tasks: z.array(z.string().min(1).max(256)).min(1).max(MAX_TASKS), directory: z.string().min(1).max(8192).optional(),assetId:z.string().uuid().optional(),sourceId:z.string().min(1).optional() }).strict().parse(request.body);
    if (controller || store.setting<ScanRecord | null>('offline-library-scan', null)?.state === 'scanning') {
      throw new Fault('INSTALL_BUSY', 'A verification scan is already running. Cancel it before starting another.', 409);
    }
    if (installBusy(store)) {
      throw new Fault('INSTALL_BUSY', 'Finish or cancel the current setup before verifying.', 409);
    }
    const plans = taskPlans({ total: 8 * 2 ** 30, available: 8 * 2 ** 30 }, inv.settings());
    const ids = [...new Set(q.tasks)];
    for (const id of ids) {
      if (!plans.some((p) => p.id === id)) throw new Fault('UNKNOWN_TASK', 'Choose a task listed in setup: ' + id);
    }
    const directory = q.directory&&driveOk(q.directory)&&path.isAbsolute(q.directory) ? libraryDestination(q.directory) : q.directory??studioLibrary(store);
    if (q.directory && (!path.isAbsolute(q.directory) || !driveOk(directory))) {
      throw new Fault('DRIVE_MISSING', 'Reconnect the selected drive or choose another folder.');
    }
    if(q.assetId)store.asset(q.assetId);
    const scan: ScanRecord = {
      id: randomUUID(),
      directory,
      tasks: ids,
      state: 'scanning',
      phase: 'Starting verification',
      completed: 0,
      total: ids.length,
      error: '',
      reports: [],
    };
    store.set('offline-library-scan', scan);
    const ctrl = new AbortController();
    controller = ctrl;
    running = runScan(scan, plans.filter((p) => ids.includes(p.id)), ctrl.signal,q.assetId,q.sourceId).finally(() => {
      controller = undefined;
      running = undefined;
    });
    return store.setting<ScanRecord>('offline-library-scan', scan);
  });

  app.post(base + '/cancel', async (request) => {
    const q = z.object({ id: z.string().uuid() }).strict().parse(request.body);
    const scan = store.setting<ScanRecord | null>('offline-library-scan', null);
    if (!scan || scan.id !== q.id) throw new Fault('INSTALL_MISSING', 'This verification is no longer active.', 404);
    controller?.abort();
    return { requested: true };
  });

  app.post(base + '/smoke', async (request) => {
    const q = z
      .object({ task: z.string().min(1).max(256), directory: z.string().min(1).max(8192).optional(), assetId: z.string().uuid().optional() })
      .strict()
      .parse(request.body);
    if (store.setting<ScanRecord | null>('offline-library-scan', null)?.state === 'scanning') {
      throw new Fault('INSTALL_BUSY', 'Wait for the running verification before a single smoke test.', 409);
    }
    if (installBusy(store)) {
      throw new Fault('INSTALL_BUSY', 'Finish or cancel the current setup before verifying.', 409);
    }
    const plans = taskPlans({ total: 8 * 2 ** 30, available: 8 * 2 ** 30 }, inv.settings());
    const plan = plans.find((p) => p.id === q.task);
    if (!plan) throw new Fault('UNKNOWN_TASK', 'Choose a task listed in setup.');
    const directory = q.directory&&driveOk(q.directory)&&path.isAbsolute(q.directory) ? libraryDestination(q.directory) : q.directory??studioLibrary(store);
    const verified = await verifyPlan(plan, directory, store, inv);
    if (!verified.ok) {
      return { id: plan.id, name: plan.name, ok: false, issues: verified.issues, missing: verified.missing, smoke: { state: 'skipped', detail: 'Fix verification issues before a smoke run.' } satisfies SmokeOutcome };
    }
    if (q.assetId) store.asset(q.assetId);
    const smoke = await runSmoke(plan, directory, q.assetId ? [q.assetId] : [], new AbortController().signal);
    return { id: plan.id, name: plan.name, ok: smoke.state === 'passed', issues: [], missing: [], smoke };
  });

  async function runScan(scan: ScanRecord, plans: TaskPlan[], signal: AbortSignal,assetId?:string,sourceId?:string): Promise<void> {
    const save = () => {
      if (store.db.open) store.set('offline-library-scan', scan);
    };
    try {
      for (const plan of plans) {
        signal.throwIfAborted();
        scan.phase = 'Checking ' + plan.name;
        save();
        const checked = await verifyPlan(plan, scan.directory, store, inv, signal);
        let smoke: SmokeOutcome;
        if (!checked.ok) {
          smoke = { state: 'skipped', detail: 'Fix verification issues before a smoke run.' };
        } else {
          scan.phase='Running '+plan.name;save();
          smoke = await runSmoke(plan, scan.directory, assetId?[assetId]:[], signal,sourceId);
        }
        const report: TaskReport = {
          id: plan.id,
          name: plan.name,
          ok: checked.ok && smoke.state === 'passed',
          issues: checked.issues,
          missing: checked.missing,
          smoke,
        };
        scan.reports.push(report);
        scan.completed += 1;
        const results = store.setting<Record<string, TaskReport>>('offline-library-results', {});
        results[plan.id] = report;
        store.set('offline-library-results', results);
        save();
      }
      signal.throwIfAborted();
      scan.state = 'ready';
      scan.phase = 'Verification complete';
      save();
    } catch (error) {
      if (signal.aborted || (error as Error)?.name === 'AbortError') {
        scan.state = 'cancelled';
        scan.phase = 'Cancelled';
        scan.error = 'Verification cancelled. Recheck to reuse on-drive files.';
      } else {
        scan.state = 'failed';
        scan.phase = 'Verification failed';
        scan.error = String((error as Error)?.message ?? error).slice(-1400);
      }
      save();
    }
  }

  async function runSmoke(plan: TaskPlan, directory: string, assets: string[], signal: AbortSignal,sourceId?:string): Promise<SmokeOutcome> {
    const spec = smokeSpecFor(plan,assets.length>0,sourceId);
    if ('needsInput' in spec) {
      return { state: 'skipped', detail: spec.needsInput, needsInput: true };
    }
    const binding = smokeModelId(plan, inv, store, directory);
    if ('error' in binding) {
      return { state: 'skipped', detail: binding.error };
    }
    const checkImage=spec.operation==='vision';
    if(checkImage)assets=[store.put('vision-check.png','image/png',readFileSync(path.join(resourceDir(),'recipes/fixtures/vision-check.png')),{kind:'offline verifier'}).id];
    const job = jobs.submit(
      {
        idempotencyKey: randomUUID(),
        operation: spec.operation,
        prompt: spec.prompt,
        model: binding.id,
        assets:spec.input?assets:[],
        options: spec.options,
      },
      'offline-verify',
    );
    try {
      await waitForJob(store, job.id, signal);
    } catch (error) {
      if (signal.aborted) {
        try {
          jobs.cancel(job.id);
        } catch {
          /* already terminal */
        }
        return { state: 'skipped', jobId: job.id, modelId: binding.id, detail: 'Smoke run cancelled.' };
      }
      jobs.cancel(job.id);
      return { state: 'failed', jobId: job.id, modelId: binding.id, detail: String((error as Error)?.message ?? error).slice(-500) };
    }
    const done = store.get(job.id);
    if (done.state==='completed' && done.model !== binding.id) {
      return { state: 'failed', jobId: job.id, modelId: binding.id, detail: 'Smoke used ' + done.model + ' instead of ' + binding.id + '. No pass claimed.' };
    }
    if(sourceId==='@workbench/sample' && done.state==='completed' && !done.output.includes('meeting.txt')){
      return {state:'failed',jobId:job.id,modelId:binding.id,detail:'The search check did not find the bundled example.'};
    }
    if(checkImage&&done.state==='completed'&&!/\bred\b[\s\S]*\bblue\b/i.test(done.output)){
      return {state:'failed',jobId:job.id,modelId:binding.id,detail:'The image check expected red on the left and blue on the right. Review the response in Runs.'};
    }
    if (done.state === 'completed') {
      return { state: 'passed', jobId: job.id, modelId: binding.id, detail: 'Smoke completed with ' + binding.id + '.' };
    }
    if (signal.aborted) return { state: 'skipped', jobId: job.id, modelId: binding.id, detail: 'Smoke run cancelled.' };
    return { state: 'failed', jobId: job.id, modelId: binding.id, detail: done.error || 'Smoke ' + done.state + ' with ' + binding.id + '.' };
  }

  // Batch setup never chooses a user's recording, document or indexed folder.
  // The search sample is bundled. It does not register a Knowledge source.
  let recording: string | undefined;
  let music: string | undefined;
  let image: string | undefined;
  let page: string | undefined;
  const exists = (id: string): boolean => {
    try {
      return existsSync(store.file(store.asset(id)));
    } catch {
      return false;
    }
  };
  return async (plan: TaskPlan, directory: string, signal: AbortSignal) => {
    signal.throwIfAborted();
    const assets: string[] = [];
    const input = studioTools().find(t => 'studio:' + t.id === plan.id)?.input;
    if (input === 'image' || input === 'point-image') {
      image = reuseSample(image, exists, () => store.put('image-check.png', 'image/png',
        readFileSync(path.join(resourceDir(), 'recipes/fixtures/vision-check.png')), { kind: 'setup check' }).id);
      assets.push(image);
    }
    if (input === 'document') {
      page = reuseSample(page, exists, () => store.put('document-check.pdf', 'application/pdf',
        sampleDocumentPdf(), { kind: 'setup check' }).id);
      assets.push(page);
    }
    if (input === 'audio' || plan.id === 'audio.whisper-large-v3-turbo' || plan.id === 'audio.qwen2-audio-7b') {
      if (['studio:midi','studio:stems'].includes(plan.id)) {
        music = reuseSample(music,exists,()=>store.put('notes.wav','audio/wav',sampleToneWav(),{kind:'setup check'}).id);
        assets.push(music);
      } else {
        if(!recording || !exists(recording)) {
          const wav=path.join(store.dir,'speech-check-'+randomUUID()+'.wav');
          try {
            await command('/usr/bin/say',['--file-format=WAVE','--data-format=LEI16@22050','-o',wav,
              'Welcome to the local workbench. This is a short test of the audio tools.'],{signal,timeout:15000});
            recording=store.put('speech-check.wav','audio/wav',readFileSync(wav),{kind:'setup check'}).id;
          } catch { signal.throwIfAborted(); recording=undefined; }
          finally {rmSync(wav,{force:true})}
        }
        if(recording)assets.push(recording);
      }
    }
    signal.throwIfAborted();
    return runSmoke(plan, directory, assets, signal, input==='source' ? '@workbench/sample' : undefined);
  };
}
