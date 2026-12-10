import {readFileSync,existsSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {dataRoot,restore,relocate} from '../../packages/storage';
import {Task} from '../../packages/contracts';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
async function main(){
 const [cmd,action,...args]=process.argv.slice(2);
 const help='workbench-ai status | doctor | models list | models probe ID | route JSON | jobs submit JSON | jobs watch ID | jobs cancel ID | workflow run JSON | evaluation run JSON | recipe install ID DIRECTORY | backup NEW_DIRECTORY | restore BACKUP NEW_DIRECTORY | storage move NEW_DIRECTORY | codex MODEL PROMPT | codex-direct MODEL PROMPT | mcp serve';
 if(!cmd||cmd==='--help'||cmd==='help'){console.log(help);return}
 if(cmd==='storage'&&action==='move'&&args[0]){console.log('Active data directory '+await relocate(args[0]));return}
 if(cmd==='restore'){if(!action||!args[0])throw Error('Supply backup and new data directories.');restore(path.resolve(action),path.resolve(args[0]));console.log('Restored to '+path.resolve(args[0]));return}
 const bridge=cmd==='mcp';
 const connection=bridge?{endpoint:process.env.WB_ENDPOINT,token:process.env.WB_BRIDGE_KEY}:JSON.parse(readFileSync(path.join(dataRoot(),'connection.json'),'utf8'));
 if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(connection.endpoint)||!connection.token)throw Error('Start the workbench and use its local client launcher.');
 if(cmd==='token'){console.log(connection.token);return}
 async function api(route:string,body?:unknown){
  const r=await fetch(connection.endpoint+'/api/v1'+route,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+connection.token,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error'});
  const d=await r.json();if(!r.ok)throw Error(d.code+' · '+d.message);return d;
 }
 if(bridge){
  if(action!=='serve')throw Error(help);
  const server=new McpServer({name:'local-ai-workbench',version:'0.1.0'});
  const shapes:Record<string,any>={capabilities_get:{},models_list:{},route_preview:Task.shape,task_submit:Task.shape,task_get:{id:z.string().uuid()},task_cancel:{id:z.string().uuid()},decision_evaluate:Task.omit({operation:true}).shape,artifact_read:{id:z.string().uuid(),offset:z.number().int().nonnegative().optional()}};
  for(const [name,schema] of Object.entries(shapes))server.registerTool(name,{description:name.replaceAll('_',' ')+' using this local workbench grant',inputSchema:schema},async (args:Record<string,unknown>)=>({content:[{type:'text' as const,text:JSON.stringify(await api('/bridge',{tool:name,args}))}]}));
  await server.connect(new StdioServerTransport());return;
 }
 const json=(s:string)=>JSON.parse(s.startsWith('@')?readFileSync(s.slice(1),'utf8'):s);
 let out;
 if(cmd==='status'||cmd==='doctor')out=await api('/status');
 else if(cmd==='models'&&action==='list')out=await api('/models');
 else if(cmd==='models'&&action==='probe')out=await api('/models/probe',{model:args[0],idempotencyKey:randomUUID()});
 else if(cmd==='route')out=await api('/route/preview',json(action));
 else if(cmd==='jobs'&&action==='submit')out=await api('/jobs',json(args[0]));
 else if(cmd==='jobs'&&action==='cancel')out=await api('/jobs/'+args[0]+'/cancel',{});
 else if(cmd==='jobs'&&action==='watch'){let seen='';do{out=await api('/jobs/'+args[0]);if(out.phase!==seen){console.error(out.phase);seen=out.phase}if(['completed','cancelled','failed','interrupted'].includes(out.state))break;await wait(400)}while(true);if(out.state!=='completed')process.exitCode=2}
 else if(['workflow','evaluation'].includes(cmd)&&action==='run')out=await api('/'+cmd+'s/run',json(args[0]));
 else if(cmd==='recipe'&&action==='install')out=await api('/recipes/install',{id:args[0],path:path.resolve(args[1])});
 else if(cmd==='backup')out=await api('/backup',{path:path.resolve(action)});
 else if(cmd==='codex'||cmd==='codex-direct')out=await api('/clients/codex',{model:action,prompt:args.join(' '),idempotencyKey:randomUUID(),direct:cmd==='codex-direct'});
 else throw Error(help);
 console.log(JSON.stringify(out,null,2));
}
main().catch(e=>{console.error('Workbench: '+e.message);process.exitCode=1});
