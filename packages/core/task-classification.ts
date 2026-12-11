import type {Task} from '../contracts';
import {categories,difficulties,type Assessment,type Category,type Difficulty} from '../contracts/routing';

const topics: [Category,RegExp][] = [
  ['translation', /\b(translat\w*|locali[sz]e|in (?:french|spanish|german|chinese|japanese|italian|portuguese|dutch))\b/i],
  ['summarization', /\b(summari[sz]\w*|summary|summaries|tl;?dr|key takeaways|condense|recap)\b/i],
  ['architecture', /\b(system design|distributed (?:systems?|databases?|cache|queues?)|microservices|software architecture|design (?:a |an )?(?:scalable|fault.tolerant|database|backend))\b/i],
  ['programming', /\b(code|debug\w*|compiler|refactor\w*|bug|stack trace|typescript|javascript|python|swift|rust|sql|regex|react|api endpoint|function|algorithm|concurrency|race condition|exception|unit tests?|implement)\b|```|=>|\bdef \w+\(/i],
  ['math', /\b(math(?:ematics)?|riemann|hypothesis|theorem|conjecture|calculus|equation|integral|derivative|algebra|prime numbers?|probability|geometry|factorial|fourier|eigen\w*|solve|calculate|prove)\b|[∑∫√∞π]|\d\s*[-+*/^×÷]\s*\d/i],
  ['writing', /\b(write|rewrite|draft|story|poem|lyrics|fiction|screenplay|novel|compose|brainstorm|copyedit|essay|email|creative writing)\b/i],
  ['reasoning', /\b(analy[sz]\w*|reason\w*|compare|evaluate|trade.offs?|logic|puzzle|deduce|optimi[sz]\w*|strategy|why|diagnos\w*|critique|step.by.step)\b/i],
];

export function classify(t:Pick<Task,'prompt'|'operation'>, prior?:Assessment):Assessment {
  const text=t.prompt.trim();
  const result=(category:Category,difficulty:Difficulty,source:Assessment['source']='rules'):Assessment=>({category,difficulty,source});
  if(t.operation==='code')return result('programming','complex');
  if(t.operation!=='vision' && /^(?:hello|hey|hi|thanks|thank you|ok|good (?:morning|evening)|how are you|hello there)[!?. ,]*$/i.test(text))
    return result('conversation','trivial');
  const quantity=/\d/.test(text)&&/\b(how (?:many|much|far|long|fast)|what (?:percentage|fraction|ratio)|per (?:hour|minute|second))\b/i.test(text);
  const topic=topics.find(([,pattern])=>pattern.test(text))?.[0]??(quantity?'math':undefined);
  const category=t.operation==='vision'?'vision':topic??'conversation';
  const expert=/\b(distributed (?:databases?|systems?)|fault.tolerant|formal proof|research.level|production.grade|multi.region|consensus protocol|prove (?:the )?(?:riemann|p ?= ?np))\b/i.test(text);
  const hard=/\b(riemann|hypothesis|theorem|conjecture|proof|prove|concurrency|race condition|deadlock|complexity|cryptograph\w*|quantum|in.depth|rigorous|multi.step|detailed analysis|system design|optimi[sz]ation)\b/i.test(text);
  if((!topic||topic==='reasoning') && prior && !hard && !expert && t.operation==='chat' && /^(?:and\b|why\b|what about\b|continue\b|explain (?:it|that|more)|go on\b|elaborate\b|give (?:me )?an example|tell me more|simplify\b|expand\b|how so\b)/i.test(text))
    return result(prior.category,prior.difficulty,'follow-up');
  if(expert||text.length>18000)return result(category==='conversation'?'reasoning':category,'expert');
  if(hard||text.length>3500||category==='architecture'||(category==='programming'&&/\b(debug|refactor|design|optimize|fix)\b/i.test(text)))
    return result(category==='conversation'?'reasoning':category,'complex');
  if(category==='math' && quantity && text.length<150)return result(category,'everyday');
  if(category==='math' && /^[\d\s+*/().×÷=?-]+$/.test(text))return result(category,'everyday');
  if(category==='conversation' && !/^(what (?:is|are)|when |who |where |define |list |name |tell me |reply |say )/i.test(text))
    return result(category,text.length>120?'moderate':'everyday','fallback');
  return result(category, text.length>600 || !['conversation','summarization','translation'].includes(category)?'moderate':'everyday');
}

// The helper can only choose an enumerated task and difficulty, never a model or action.
// The MLX candidate scorer evaluates one token per option, up to 26 options.
export const classificationChoices=categories.filter(c=>c!=='vision').flatMap(category=>
  ['everyday','moderate','complex'].map(difficulty=>category+' '+difficulty));

export function classificationPrompt(prompt:string){
  return 'Classify the request below. Reply with exactly two lowercase words, a category ('+
    categories.filter(c=>c!=='vision').join(', ')+') and difficulty ('+difficulties.join(', ')+
    '). Do not answer the request.\nRequest: '+JSON.stringify(prompt.slice(0,1200));
}

export function parseClassification(text:string):Assessment|undefined {
  const [category,difficulty,...rest]=text.trim().toLowerCase().split(/\s+/);
  if(rest.length||category==='vision'||!categories.includes(category as Category)||!difficulties.includes(difficulty as Difficulty))return;
  return {category:category as Category,difficulty:difficulty as Difficulty,source:'local model'};
}
