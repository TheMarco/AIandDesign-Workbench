import type {Task} from './index';

export const categories = ['conversation','summarization','writing','translation','math','programming','architecture','reasoning','vision'] as const;
export type Category = typeof categories[number];
export const categoryLabels: Record<Category,string> = {
  conversation:'Conversation', summarization:'Summarization', writing:'Writing', translation:'Translation',
  math:'Mathematics', programming:'Programming', architecture:'System design', reasoning:'Reasoning', vision:'Vision',
};
export const difficulties = ['trivial','everyday','moderate','complex','expert'] as const;
export type Difficulty = typeof difficulties[number];
export type Assessment = {
  category:Category; difficulty:Difficulty; source:'rules'|'follow-up'|'local model'|'fallback';
};
export type Rating = 'strong'|'weak'|'neutral';
export type Ratings = Partial<Record<Category,Rating>>;
export type Evidence = {matches:number; samples:number; positive:number; negative:number};
export type ModelProfile = {
  id:string; name:string; runtime:string; fingerprint:string; parameters:number|null; quantization:string|null;
  context:number|null; operations:string[]; memoryBytes:number; tokensPerSecond:number|null;
  strengths:Category[]; ratings:Ratings; evidence:Partial<Record<Category,Evidence>>;
};
export const modeLabels = {auto:'Auto', fast:'Fast', balanced:'Balanced', best:'Best local', manual:'Manual'};
export type RouteDecision = Assessment & {
  mode:Task['profile']|'manual'; name:string; runtime:string; fingerprint:string; memoryBytes:number;
  reason:string; alternatives:{id:string;name:string;reason:string}[];
  feedback?:1|-1|0;
};
