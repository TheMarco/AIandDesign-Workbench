import type {Model} from './index';

export type OutputLimit = number | 'max';
export const DEFAULT_OUTPUT_TOKENS = 4096;

type ChatModel = Pick<Model, 'runtime' | 'context' | 'maxContext' | 'instances' | 'operations'>;

// Honor loaded LM Studio instances and explicit llama.cpp profiles. Only
// automatic loads can grow their context to accommodate a requested reply.
export function chatContextSize(model: ChatModel, requested?: OutputLimit, input = 0) {
  const studio = model.runtime === 'LM Studio';
  if (studio && model.instances.length) return model.instances[0].context ?? 8192;
  const normal = studio ? (model.operations.includes('vision') ? 16384 : 8192) : model.context ?? 8192;
  const capacity = studio ? model.context : model.maxContext;
  if (!capacity) return normal;
  if (requested === 'max') return capacity;
  // Grow in blocks so successive turns can reuse a warm server.
  const needed = Math.ceil(((requested ?? 0) + input) / 4096) * 4096;
  return Math.min(capacity, Math.max(normal, needed));
}
