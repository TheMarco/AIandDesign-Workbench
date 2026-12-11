import { z } from 'zod';
export const OutputTokens = z.union([z.number().int().positive(), z.literal('max')]);
export const operations = ['chat','vision','decision','image.generate','image.edit','audio.transcribe','audio.synthesize','audio.understand','audio.music','audio.sfx','knowledge','workflow','evaluation','code','studio.tool'] as const;
export const Task = z.object({
  idempotencyKey:z.string().min(1).max(180), operation:z.enum(operations), prompt:z.string().trim().min(1).max(150000),
  model:z.string().max(512).optional(), sessionId:z.string().uuid().optional(), profile:z.enum(['auto','fast','balanced','best']).default('auto'),
  assets:z.array(z.string().uuid()).max(10).default([]), options:z.record(z.string(),z.unknown()).default({})
}).strict();
export type Task = z.infer<typeof Task>;
export type Model = {id:string;family:string;name:string;runtime:string;format:string;bytes:number;providerKey:string;path:string;fingerprint:string;operations:string[];instances:{id:string;context:number|null;owner:string}[];available:boolean;reason?:string;context:number|null;maxContext?:number};
export type Job = {id:string;operation:string;prompt:string;state:string;phase:string;created:string;sessionId:string;model:string|null;output:string;result:unknown;error:string|null};
export type Session = {id:string;title:string;updated:string};
export type RunEvent = {seq:number;type:string;at:string;data:Record<string,unknown>};
