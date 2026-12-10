import { z } from 'zod';
import { Decision } from './decisions';
import { Fault } from '../storage';

const step = z.object({
  operation: z.enum(['chat', 'decision', 'audio.transcribe', 'audio.synthesize']),
  instruction: z.string().min(1).max(8192).optional(),
  model: z.string().min(1).max(512).optional(),
  options: z.record(z.string(), z.unknown()).default({}),
  when: z.object({ equals: z.string().max(512) }).strict().optional(),
  retries: z.number().int().min(0).max(1).default(0)
}).strict();
export type Step = z.infer<typeof step>;
export const Workflow = z.union([
  z.object({ version: z.literal(1), steps: z.array(step).min(1).max(8) }).strict(),
  z.object({ stages: z.array(z.string().trim().min(1).max(8192)).min(1).max(8) }).strict()
    .transform(({stages}) => ({ version: 1 as const, steps: stages.map(instruction => step.parse({operation:'chat', instruction})) }))
]);
export function checkWorkflow(raw: unknown, audioCount: number) {
  const flow = Workflow.parse(raw);
  const needsAudio = flow.steps[0].operation === 'audio.transcribe';
  if (audioCount !== Number(needsAudio)) throw new Fault('INVALID_WORKFLOW','A transcription starter requires exactly one audio asset.');
  flow.steps.forEach((s, i) => {
    if (s.operation === 'audio.transcribe' && i !== 0) throw new Fault('INVALID_WORKFLOW','Transcription must use the input recording at the first step.');
    if (s.operation === 'audio.synthesize' && i !== flow.steps.length - 1) throw new Fault('INVALID_WORKFLOW','Speech output must be the final step.');
    if (s.when && (!i || flow.steps[i-1].operation !== 'decision')) throw new Fault('INVALID_WORKFLOW','A conditional step must follow a decision.');
    if (s.operation === 'decision') Decision.parse(s.options);
    else if(s.operation==='audio.transcribe') z.object({language:z.string().max(12).optional()}).strict().parse(s.options);
    else if(s.operation==='audio.synthesize') z.object({voice:z.string().max(60).optional()}).strict().parse(s.options);
    else z.object({maxTokens:z.number().int().positive().max(8192).optional()}).strict().parse(s.options);
  });
  return flow;
}
