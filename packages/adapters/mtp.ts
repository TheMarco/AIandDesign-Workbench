import {readFileSync, realpathSync, statSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {command} from '../core/scheduler';
import {ggufMtp} from './model-context';

// Cold loads only. Never infer support from a model's display name.
function readMetadata(file: string, limit: number) {
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > limit) return;
  return JSON.parse(readFileSync(file, 'utf8'));
}

function libraryRoot(cli: string) {
  const home = path.dirname(path.dirname(cli));
  const settings = path.join(home, 'settings.json');
  const configured = statSync(settings, {throwIfNoEntry:false}) && readMetadata(settings, 2 ** 20)?.downloadsFolder;
  const root = configured || path.join(home, 'models');
  if (!path.isAbsolute(root) || root === path.parse(root).root || root === os.homedir()) return;
  return root;
}

// Keep artifact checks inside the local library, including after symlink resolution.
export function studioMtpWeights(root: string, relative: string, format: string): boolean {
  try {
    const base = realpathSync(root);
    const inside = (file: string) => {
      const resolved = realpathSync(file);
      if (!resolved.startsWith(base + path.sep)) throw Error('Outside model library');
      return resolved;
    };
    if (path.isAbsolute(relative) || relative.split('/').includes('..')) return false;
    const artifact = inside(path.join(base, relative));
    if (format === 'gguf') return statSync(artifact).isFile() && ggufMtp(artifact);
    if (format !== 'safetensors') return false;
    const config = readMetadata(inside(path.join(artifact, 'config.json')), 2 ** 20);
    const text = config?.text_config ?? config;
    const layers = text?.mtp_num_hidden_layers ?? text?.num_nextn_predict_layers;
    if (!Number.isSafeInteger(layers) || layers < 1) return false;
    const index = readMetadata(inside(path.join(artifact, 'model.safetensors.index.json')), 8 * 2 ** 20);
    return Object.entries(index?.weight_map ?? {}).some(([name, shard]) =>
      /(^|\.)mtp\./.test(name) && typeof shard === 'string' && path.basename(shard) === shard &&
      shard.endsWith('.safetensors') && statSync(inside(path.join(artifact, shard))).isFile());
  } catch { return false; }
}

// Probe the selected executable, including independently upgraded builds.
const support = new Map<string, {stamp: number; supported: boolean}>();
async function supportsMtp(binary: string, studio: boolean) {
  const stamp = statSync(binary).mtimeMs;
  const cached = support.get(binary);
  if (cached?.stamp === stamp) return cached.supported;
  const {stdout, stderr} = await command(binary, studio ? ['load', '--help'] : ['--help'],
    {timeout: 5000, maxBuffer: 2 ** 20});
  const help = stdout + stderr;
  const supported = studio
    ? /--speculative-draft-mtp\b/.test(help) && /--identifier\b/.test(help)
    : /--spec-type\b/.test(help) && /\bdraft-mtp\b/.test(help);
  support.set(binary, {stamp, supported});
  return supported;
}

export async function canDraft(binary: string, file: string, studioFormat?: string) {
  try {
    if (studioFormat !== undefined) {
      const root = libraryRoot(binary);
      if (!root || !studioMtpWeights(root, file, studioFormat.toLowerCase())) return false;
    } else if (!ggufMtp(file)) return false;
    return await supportsMtp(binary, studioFormat !== undefined);
  } catch { return false; }
}

// lms load accepts partial keys, sometimes opening a selector even for a
// fully qualified variant. Require its dry run to resolve the exact local
// key. Never accept a prompt or act on a default device selection.
export async function requestStudioDraft(cli: string, key: string, context: number, signal: AbortSignal) {
  if (!key || key.startsWith('-') || /[\r\n]/.test(key)) return;
  const id = 'workbench-mtp-' + randomBytes(12).toString('hex');
  const args = ['load', key, '--identifier', id, '--context-length', String(context), '--speculative-draft-mtp'];
  const run = (estimate: boolean) => {
    const task = command(cli, estimate ? [...args, '--estimate-only'] : args,
      {timeout: estimate ? 5000 : 240000, maxBuffer: 2 ** 20});
    task.child.stdin?.end();
    return task;
  };
  try {
    const {stdout, stderr} = await run(true);
    const models = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => line.startsWith('Model: '));
    if (models.length !== 1 || models[0].trim() !== 'Model: ' + key) return;
  } catch { return; }
  signal.throwIfAborted();
  await run(false);
  return id;
}

// A CLI timeout, a lost connection or an unrelated load error does not
// prove the first load failed. Never issue a second load in those cases.
export function rejectedMtp(error: unknown) {
  const e = error as {code?: number; killed?: boolean; signal?: string; stderr?: string; stdout?: string};
  if (!e || !Number.isInteger(e.code) || e.killed || e.signal) return false;
  const msg = [e.stderr, e.stdout].join('\n');
  return msg.split('\n').some(line => /\bmtp\b|speculative decod/i.test(line) &&
    /unsupported|not supported|does(?: not|n't) support|unknown option|unrecognized|incompatible|not available/i.test(line));
}
