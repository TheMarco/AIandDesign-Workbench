import {type FastifyInstance,type FastifyRequest,type FastifyReply} from 'fastify';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,writeFileSync,existsSync,rmSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {Fault,digest} from '../../packages/storage';
import {Task} from '../../packages/contracts';
import {Jobs} from '../../packages/core/jobs';
import {launch,contextBound} from '../../packages/adapters/execute';
import {localFetch,resourceDir} from '../../packages/adapters/inventory';
type Grant={id:string;binding:string;scope:'gateway'|'bridge';rounds:number;jobs:Set<string>;assets:Set<string>};
const responseKeys=new Set(['model','input','instructions','tools','tool_choice','parallel_tool_calls','stream','store','max_output_tokens','temperature','top_p','reasoning','text','include','prompt_cache_key','client_metadata','metadata','previous_response_id','truncation']);
const chatKeys=new Set(['model','messages','tools','tool_choice','parallel_tool_calls','stream','max_tokens','temperature','top_p','response_format','stream_options','stop','seed']);
export function validateWire(body:Record<string,any>,responses:boolean){
 const keys=responses?responseKeys:chatKeys;
 for(const k of Object.keys(body))if(!keys.has(k))throw new Fault('UNSUPPORTED_FIELD','Unsupported local gateway field: '+k);
 if(responses&&body.previous_response_id)throw new Fault('STATEFUL_UNAVAILABLE','Send the complete conversation for this stateless gateway.');
 if(body.truncation&&body.truncation!=='disabled')throw Error('Automatic truncation is disabled.');
 const inspectTool=(t:any)=>{if(!t||!['function','custom','namespace'].includes(t.type))throw new Fault('POLICY_DENIED','Only client-executed local functions are supported.');if(t.type==='namespace'){if(!Array.isArray(t.tools))throw Error('Namespace needs a local tool list.');t.tools.forEach(inspectTool)}};
 for(const t of body.tools||[])inspectTool(t);
 function validateParts(value:unknown){
  if(!value||typeof value!=='object')return;
  if(Array.isArray(value)){value.forEach(validateParts);return}
  const o=value as Record<string,unknown>;
  if(['input_image','image_url','input_file','file','computer_call','web_search_call','mcp_call','input_audio'].includes(String(o.type))||o.image_url||o.file_url)throw new Fault('UNSUPPORTED_FIELD','Gateway accepts text and function transcripts only.');
  Object.values(o).forEach(validateParts);
 }
 validateParts(body.input||body.messages);
}
export function clientRoutes(app:FastifyInstance,jobs:Jobs,getEndpoint:()=>string){
 const grants=new Map<string,Grant>(),stops=new Set<()=>void>();const {store,inv}=jobs;
 const grantFor=(r:FastifyRequest)=>grants.get(String(r.headers.authorization||'').replace(/^Bearer /,''));
 const issue=(binding:string,scope:Grant['scope'],id:string)=>{const key=randomBytes(32).toString('hex');grants.set(key,{id,binding,scope,rounds:0,jobs:new Set(),assets:new Set()});return key};
 function allowed(r:FastifyRequest){
  const g=grantFor(r);if(!g)return false;
  if(g.scope==='gateway')return /^\/v1\/(models|responses|chat\/completions)(\?|$)/.test(r.url);
  return r.url.split('?')[0]==='/api/v1/bridge';
 }
 app.get('/v1/models',r=>{const g=grantFor(r);if(!g)throw new Fault('POLICY_DENIED','Launch a local client from the workbench.',403);return {object:'list',data:[{id:g.binding,object:'model',owned_by:'local-workbench'}]}});
 for(const route of ['responses','chat/completions'])app.post('/v1/'+route,async(r,reply)=>{
  const g=grantFor(r);if(g?.scope!=='gateway')throw new Fault('POLICY_DENIED','Launch a local workbench client.',403);
  if(++g.rounds>20)throw new Fault('CLIENT_LIMIT','This session reached its 20 model-request limit.');
  const b=z.record(z.string(),z.any()).parse(r.body);if(b.model!==g.binding)throw Error('Client session is pinned to '+g.binding);
  const responses=route==='responses';validateWire(b,responses);
  const controller=new AbortController();const close=()=>controller.abort();stops.add(close);
  reply.raw.once('close',()=>{if(!reply.raw.writableEnded)close()});
  const t=Task.parse({idempotencyKey:String(r.headers['idempotency-key']||randomUUID()),operation:'chat',model:g.binding,prompt:JSON.stringify(b)});
  const rec=store.submit(t,'gateway:'+g.id);
  if(!rec.fresh)throw new Fault('ALREADY_SUBMITTED','This request already has run '+rec.job.id+'.',409);
  const j=rec.job;store.db.prepare('UPDATE sessions SET title=? WHERE id=?').run('Local Codex · '+route,j.sessionId);jobs.controllers.set(j.id,controller);let completed=false;const frames=new Set<string>();
  try{
   await jobs.stage(j,t,controller.signal,async(m,ctx)=>jobs.exec.endpoint(m,ctx,async(port,key,model,context,external)=>{
    contextBound([{role:'user',content:b}],Number(b.max_output_tokens||b.max_tokens||2048),context);
    const timeout=AbortSignal.timeout(180000);const up=await localFetch(port,'/v1/'+route,{method:'POST',signal:external?timeout:AbortSignal.any([timeout,ctx.signal]),body:JSON.stringify({...b,model})},key);
    ctx.phase('Serving local client');
    if(!b.stream){const data=await up.json();completed=true;reply.send(data);return}
    if(!up.body)throw new Fault('OPERATION_OUTCOME_UNKNOWN','Missing upstream stream.');
    reply.hijack();reply.raw.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
    const decoder=new TextDecoder();let tail='';const reader=up.body.getReader();
    try{
     while(true){
      const {done,value}=await reader.read();if(done)break;
      tail+=decoder.decode(value,{stream:true});let nl;
      while((nl=tail.indexOf('\n'))>=0){
       const line=tail.slice(0,nl).trim();tail=tail.slice(nl+1);
       if(line.startsWith('data:')){const v=line.slice(5).trim();if(v==='[DONE]'){if(!responses)completed=true}else if(v){const event=JSON.parse(v);
        if(['response.completed','response.failed','response.incomplete'].includes(event.type))completed=true;
        if(event.type==='response.failed')throw new Fault('RUNTIME_ERROR','Upstream reported a failed response.',502);
        const type=event.item?.type||event.type;if(type)frames.add(type);
       }}
      }
      if(tail.length>2**20)throw Error('Oversized gateway frame.');
      if(!reply.raw.destroyed&&!reply.raw.write(value))await new Promise<void>(resolve=>{const drain=()=>{reply.raw.off('drain',drain);reply.raw.off('close',drain);resolve()};reply.raw.once('drain',drain);reply.raw.once('close',drain)});
     }
    }finally{reader.releaseLock()}
    if(!completed)throw new Fault('OPERATION_OUTCOME_UNKNOWN','Upstream ended before a terminal frame.');
    reply.raw.end();
   }));
   store.complete(j.id,{gateway:route,events:[...frames],requestItems:Array.isArray(b.input)?b.input.map((i:any)=>i.type||i.role):[]},'Local client request served.');
  }catch(e){store.change(j.id,'failed','Gateway error',String(e));if(!reply.raw.headersSent)throw e;reply.raw.end()}
  finally{stops.delete(close);jobs.controllers.delete(j.id)}
 });
 app.post('/api/v1/bridge',async r=>{
  const g=grantFor(r);if(g?.scope!=='bridge')throw new Fault('POLICY_DENIED','A workbench-launched local MCP session is required.',403);
  const {tool,args}=z.object({tool:z.string(),args:z.record(z.string(),z.any())}).strict().parse(r.body);
  switch(tool){
   case 'capabilities_get':return {version:1,available:inv.models.filter(m=>m.available).map(m=>({id:m.id,operations:m.operations}))};
   case 'models_list':return inv.models.map(m=>({id:m.id,name:m.name,available:m.available,instances:m.instances.length}));
   case 'route_preview':return inv.route(Task.parse({...args,model:g.binding}));
   case 'task_submit':case 'decision_evaluate':{
    const t=Task.parse({...args,...(tool==='decision_evaluate'?{operation:'decision'}:{}),model:['chat','decision','workflow'].includes(String(tool==='decision_evaluate'?'decision':args.operation))?g.binding:undefined});
    if(!['chat','decision','workflow','audio.synthesize','image.generate','audio.music','audio.sfx'].includes(t.operation)||t.assets.length||t.sessionId||((t.options.steps as any[]|undefined)?.some(s=>s.model&&s.model!==g.binding)))throw new Fault('POLICY_DENIED','This grant permits new text or judgment jobs only.');
    const j=jobs.submit(t,'mcp:'+g.id);g.jobs.add(j.id);return {id:j.id,state:j.state};
   }
   case 'task_get':case 'task_cancel':{
    const id=String(args.id);if(!g.jobs.has(id))throw new Fault('POLICY_DENIED','Job outside client grant.');
    const j=tool==='task_get'?store.get(id):jobs.cancel(id);const a=(j.result as any)?.assetId;if(a)g.assets.add(a);
    return {id:j.id,state:j.state,phase:j.phase,output:j.output.slice(0,8192),truncated:j.output.length>8192,error:j.error,model:j.model,assetId:a,route:store.events(id,0).find(e=>e.type==='route')?.data};
   }
   case 'artifact_read':{
    const id=String(args.id);if(!g.assets.has(id))throw new Fault('POLICY_DENIED','Artifact outside client grant.');
    const a=store.asset(id);const offset=z.number().int().nonnegative().parse(args.offset||0);
    return {mime:a.mime,bytes:a.bytes,offset,data:readFileSync(store.file(a)).subarray(offset,offset+4096).toString('base64')};
   }
   default:throw Error('Unknown bridge tool.');
  }
 });
 app.post('/api/v1/clients/mcp/probe',async r=>{
  const {model}=z.object({model:z.string()}).strict().parse(r.body);
  if(!inv.models.some(m=>m.id===model&&m.available))throw Error('Select an available local model.');
  const grant=issue(model,'bridge',randomUUID()),client=new Client({name:'workbench-local-probe',version:'1'});
  const cli=process.env.WB_RESOURCES?path.join(resourceDir(),'cli.cjs'):path.resolve('dist/cli.cjs');
  const transport=()=>new StdioClientTransport({command:process.execPath,args:[cli,'mcp','serve'],env:{WB_BRIDGE_KEY:grant,WB_ENDPOINT:getEndpoint()},stderr:'pipe'});
  const reader=new Client({name:'workbench-reconnect-probe',version:'1'});
  try{
   await client.connect(transport());const listed=await client.listTools();
   const result=await client.callTool({name:'task_submit',arguments:{idempotencyKey:randomUUID(),operation:'audio.synthesize',prompt:'Local bridge ready.'}});
   if(result.isError||!Array.isArray(result.content))throw Error('The local MCP submission failed.');
   const job=JSON.parse(result.content[0].text);
   await client.close();await reader.connect(transport());
   const work=jobs.tasks.get(job.id);if(work)await work;
   const view=await reader.callTool({name:'task_get',arguments:{id:job.id}});
   const info=JSON.parse((view.content as any[])[0].text);
   if(!info.assetId)throw Error('The MCP artifact was unavailable: '+(info.error||info.state));
   const read=await reader.callTool({name:'artifact_read',arguments:{id:info.assetId,offset:0}});
   const artifact=JSON.parse((read.content as any[])[0].text);const bytes=Buffer.from(artifact.data,'base64').length;
   return {tools:listed.tools.map(t=>t.name),jobId:job.id,stateAfterDisconnect:store.get(job.id).state,artifactBytes:artifact.bytes,firstPageBytes:bytes};
  }finally{await Promise.allSettled([client.close(),reader.close()]);grants.delete(grant)}
 });
 app.post('/api/v1/clients/codex',async r=>{
  const v=z.object({model:z.string(),prompt:z.string().min(1).max(20000),idempotencyKey:z.string().min(1),direct:z.boolean().default(false)}).strict().parse(r.body);
  await inv.refresh();const m=inv.models.find(m=>m.id===v.model&&m.available&&m.runtime==='LM Studio'&&m.instances.length&&m.operations.includes('chat'));
  if(!m)throw new Fault('MODEL_MISSING','Select an already loaded local LM Studio text binding.');
  const instance=m.instances[0],context=instance.context;if(!context||context<16384)throw new Fault('CONTEXT_TOO_LARGE','The local client needs a loaded context of at least 16,384 tokens.');
  const t=Task.parse({idempotencyKey:v.idempotencyKey,operation:'chat',model:m.id,prompt:v.prompt,options:{direct:v.direct}});const rec=store.submit(t,'local-codex');
  if(!rec.fresh)return rec.job;
  const j=rec.job;const ctrl=new AbortController();jobs.controllers.set(j.id,ctrl);const abort=()=>ctrl.abort();stops.add(abort);
  const timeout=setTimeout(()=>ctrl.abort(),600000).unref();
  const launchClient=async()=>{
   const dir=mkdtempSync(path.join(store.dir,'client-'));const cwd=path.join(dir,'workspace');mkdirSync(cwd);
   const gatewayKey=issue(m.id,'gateway',j.id),bridgeKey=issue(m.id,'bridge',j.id);
   try{
    const executable=['/opt/homebrew/bin/codex','/usr/local/bin/codex'].find(p=>existsSync(p));if(!executable)throw Error('Install the Codex CLI to use the local client.');
    const slug=v.direct?instance.id:m.id;
    const definition={slug,display_name:m.name,description:'Local '+m.format+' via LM Studio',context_window:context,max_context_window:context,effective_context_window_percent:90,default_reasoning_level:null,supported_reasoning_levels:[],shell_type:'shell_command',visibility:'list',supported_in_api:true,priority:1,base_instructions:'You are a local assistant. Use tools when needed and report their results accurately.',supports_reasoning_summaries:false,support_verbosity:false,supports_parallel_tool_calls:false,input_modalities:['text'],truncation_policy:{mode:'tokens',limit:Math.min(4096,Math.floor(context/4))},experimental_supported_tools:[],supports_search_tool:false};
    const catalogPath=path.join(dir,'models.json');writeFileSync(catalogPath,JSON.stringify({models:[definition]}));
    const cli=process.env.WB_RESOURCES?path.join(resourceDir(),'cli.cjs'):path.resolve('dist/cli.cjs');
    const settings=[
     'model = '+JSON.stringify(slug),'model_provider = "workbench_local"','model_catalog_json = '+JSON.stringify(catalogPath),'web_search = "disabled"','approval_policy = "never"','sandbox_mode = "read-only"','check_for_update_on_startup = false','[analytics]','enabled = false','[feedback]','enabled = false','[features]','multi_agent = false','apps = false','plugins = false','remote_plugin = false','hooks = false','skill_mcp_dependency_install = false','skill_search = false','api_key_model_discovery = false','shell_snapshot = false','[shell_environment_policy]','inherit = "none"','[model_providers.workbench_local]','name = "Local AI Workbench"','base_url = '+JSON.stringify((v.direct?'http://127.0.0.1:'+inv.port:getEndpoint())+'/v1'),'wire_api = "responses"','requires_openai_auth = false','supports_websockets = false','request_max_retries = 0','stream_max_retries = 0',
     ...(!v.direct||inv.token()?['env_key = "WB_CLIENT_KEY"']:[]),
     ...(!v.direct?['[mcp_servers.workbench]','command = '+JSON.stringify(process.execPath),'args = '+JSON.stringify([cli,'mcp','serve']),'env_vars = ["WB_BRIDGE_KEY","WB_ENDPOINT"]']:[])
    ];
    writeFileSync(path.join(dir,'config.toml'),settings.join('\n'));
    const child=launch(executable,['exec','--ephemeral','--ignore-rules','--skip-git-repo-check','--json',v.prompt],cwd,{HOME:dir,CODEX_HOME:dir,SHELL:'/bin/zsh',WB_CLIENT_KEY:v.direct?(inv.token()||''):gatewayKey,WB_BRIDGE_KEY:bridgeKey,WB_ENDPOINT:getEndpoint()});
    const stop=()=>{if(child.proc.connected)child.proc.disconnect()};ctrl.signal.addEventListener('abort',stop,{once:true});
    let stdout='';child.proc.stdout!.on('data',b=>{stdout+=b;if(stdout.length>1024*1024)stop()});
    try{await child.pid;child.proc.stdin!.end();if(ctrl.signal.aborted)stop();const code=await child.done;ctrl.signal.throwIfAborted();
     const events=stdout.split('\n').filter(Boolean).flatMap(l=>{try{return [JSON.parse(l)]}catch{return []}});
     if(code!==0)throw new Fault('CLIENT_ERROR',String(events.filter(e=>e.type==='error'||e.type==='turn.failed').at(-1)?.message||child.diagnostic()||'Local Codex exited without completing.').slice(0,900));
     return {events:events.map(e=>({type:e.type,item:e.item?.type})),text:events.filter(e=>e.item?.type==='agent_message').at(-1)?.item?.text||''};
    }finally{ctrl.signal.removeEventListener('abort',stop);stop();await child.done}
   }finally{grants.delete(gatewayKey);grants.delete(bridgeKey);rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:150})}
  };
  const execute=async()=>{
   store.change(j.id,'running','Local Codex session');
   const output=v.direct?await jobs.stage(j,t,ctrl.signal,async(model,ctx)=>jobs.exec.endpoint(model,ctx,async()=>{ctx.phase('Exclusive direct session');return launchClient()})):await launchClient();
   store.complete(j.id,output,output.text);
  };
  const task=execute().catch(e=>{const pending=store.db.prepare('SELECT 1 FROM reservations WHERE job=?').get(j.id);return store.change(j.id,pending?'interrupted':ctrl.signal.aborted?'cancelled':'failed',pending?'Waiting for runtime reconciliation':'Local client exited',String(e.message||e))}).finally(()=>{stops.delete(abort);jobs.controllers.delete(j.id);jobs.tasks.delete(j.id);clearTimeout(timeout)});jobs.tasks.set(j.id,task);
  return j;
 });
 return {allowed,shutdown:()=>{for(const stop of stops)stop()}};
}
