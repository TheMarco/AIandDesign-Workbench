import { estimateSetup, type SetupTask } from './library-setup';

const GiB = 2 ** 30;
export const chatModels = [
  'gguf:ggml-org/Qwen4-35B-A3B-GGUF',
  'gguf:bartowski/Qwen2.5-14B-Instruct-GGUF',
  'gguf:bartowski/Qwen2.5-7B-Instruct-GGUF',
  'gguf:Qwen/Qwen2.5-1.5B-Instruct-GGUF',
  'text.mlx-lm',
];
export const capabilities = [
  { label: 'Chat and write', ids: chatModels },
  { label: 'Create images', ids: ['image.flux2-klein4.generate', 'image.zimage-turbo.generate', 'draw:flux3', 'studio:ideogram', 'studio:krea'] },
  { label: 'Edit images', ids: ['image.flux2-klein4.generate', 'draw:flux3', 'studio:ideogram'] },
  { label: 'Generate video', ids: ['studio:ltx', 'studio:wan', 'studio:h3'] },
  { label: 'Compose music', ids: ['audio.acestep-1.5', 'audio.stable-audio-music', 'audio.minimax-music3'] },
  { label: 'Read aloud', ids: ['audio.kokoro-82m', 'audio.qwen3-tts-customvoice'] },
  { label: 'Transcribe audio', ids: ['audio.whisper-large-v3-turbo', 'studio:transcribe'] },
  { label: 'Search documents', ids: ['studio:search'] },
  { label: 'Create 3D models', ids: ['studio:mesh'] },
];

export function capabilityLabel(task: SetupTask) {
  return capabilities.find(c => c.ids.includes(task.id))?.label ?? task.name;
}

// Prefer existing setups and use one engine per purpose. Avoid restricted downloads
// on the starter path. A larger tier is only an option when RAM and storage allow it.
export function recommendTasks(tasks: SetupTask[], memory: number, free: number | null) {
  const chosen: SetupTask[] = [];
  const add = (ids: string[]) => {
    const candidates = ids.map(id => tasks.find(t => t.id === id))
      .filter((t): t is SetupTask => !!t && t.fits && (t.ready || !t.licenses.some(l => l.gated)));
    candidates.sort((a,b) => Number(b.ready) - Number(a.ready) || Number(b.onDisk) - Number(a.onDisk));
    const item = candidates.find(t => free == null || estimateSetup([...chosen,t]).required <= free);
    if (item) chosen.push(item);
  };
  // Leave working room for the OS and voice tools on smaller or nearly full disks.
  const chat = chatModels.filter((_,i) => memory >= [64, 24, 16, 0, 0][i] * GiB);
  add(chat);
  add(['audio.kokoro-82m']);
  add(['audio.whisper-large-v3-turbo']);
  if (memory >= 16 * GiB) add(['studio:search']);
  if (memory >= 24 * GiB) add(['image.flux2-klein4.generate', 'draw:flux3']);
  if (memory >= 32 * GiB) add(['audio.acestep-1.5','audio.stable-audio-music']);
  if (memory >= 64 * GiB) add(memory >= 96 * GiB ? ['studio:ltx','studio:wan'] : ['studio:wan']);
  return chosen;
}

export function downloadTime(bytes: number, mbps: number) {
  if (bytes <= 0 || !Number.isFinite(mbps) || mbps <= 0) return '';
  const min = Math.ceil(bytes * 8 / (mbps * 1e6 * 60));
  if (min < 2) return 'About a minute';
  if (min < 60) return 'About ' + min + ' min';
  return 'About ' + Math.floor(min / 60) + ' hr' + (min % 60 ? ' ' + min % 60 + ' min' : '');
}
