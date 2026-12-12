import path from 'node:path';
import os from 'node:os';
import type {Publisher} from './acquire';
import {GiB,memoryBudget,stageEstimate,type MemoryPolicy,type Snapshot} from '../core/scheduler';
import {Fault} from '../storage';

export const starterGGUF='Qwen/Qwen2.5-1.5B-Instruct-GGUF';
export const visionGGUF='ggml-org/Qwen4-35B-A3B-GGUF';
export const directChatModels:Record<string,string>={
  [starterGGUF]:'Qwen2.5 1.5B Instruct · starter chat',
  'bartowski/Qwen2.5-7B-Instruct-GGUF':'Qwen2.5 7B Instruct · everyday chat',
  'bartowski/Qwen2.5-14B-Instruct-GGUF':'Qwen2.5 14B Instruct · writing and analysis',
  [visionGGUF]:'Qwen4-35B-A3B · Q4_K_M with Q8 vision projector',
  'lmstudio-community/Qwen3-Coder-Next-GGUF':'Qwen3-Coder-Next · Q4_K_M coding model',
  'evalengine/decision-4b-gguf':'Decision-4B · structured decisions',
};
export const defaultModelDirectory=()=>path.join(os.homedir(),'Models','AIandDesign-Workbench');

export function catalogFit(p:Publisher,host:Pick<Snapshot,'total'|'available'>,policy:MemoryPolicy){
  const budgetBytes=memoryBudget(host.total,policy);
  // An adapter's base weights live elsewhere. Its download size says little about inference memory.
  const incomplete=p.files.some(f=>f.name==='adapter_config.json'||f.name==='adapter_model.safetensors');
  const image=p.files.some(f=>f.name.startsWith('transformer/'));
  const estimatedBytes=incomplete?null:stageEstimate(p.bytes,8192,image,true);
  const status=estimatedBytes===null?'unknown':estimatedBytes>budgetBytes?'too-large':'fits';
  return {status,estimatedBytes,totalBytes:host.total,budgetBytes,availableBytes:host.available,
    currentlyLimited:estimatedBytes!==null && estimatedBytes+policy.headroomGiB*GiB>host.available};
}
export function requireCatalogFit(fit:ReturnType<typeof catalogFit>){
  if(fit.status==='too-large')throw new Fault('MODEL_TOO_LARGE',
    'Estimated working memory is '+(fit.estimatedBytes!/GiB).toFixed(1)+' GiB. This Mac’s Workbench budget is '+(fit.budgetBytes/GiB).toFixed(1)+' GiB. Choose a smaller model.',409);
}
