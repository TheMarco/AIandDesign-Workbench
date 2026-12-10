import Fastify from 'fastify';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {writeFileSync,unlinkSync,readFileSync,existsSync} from 'node:fs';
import {createInterface} from 'node:readline';
import os from 'node:os';
import path from 'node:path';
import { Store,Fault } from '../../packages/storage';
import {clientRoutes} from './clients';
import {routes} from './routes';
const desktop=process.argv.includes('--desktop');
process.umask(0o077);
const app=Fastify({logger:false,bodyLimit:32*1024*1024});
const store=new Store();
const token=randomBytes(32).toString('hex');
let endpoint='';
const origins=['tauri://localhost','http://tauri.localhost','https://tauri.localhost'];
app.addHook('onRequest',async(req,res)=>{
  if(req.headers.host!==new URL(endpoint).host)throw new Fault('POLICY_DENIED','Invalid service host.',403);
  const origin=req.headers.origin;
  if(origin && ![endpoint,...origins].includes(origin))throw new Fault('POLICY_DENIED','Invalid origin.',403);
  if(origin)res.header('Access-Control-Allow-Origin',origin).header('Vary','Origin');
  res.header('Cache-Control','no-store').header('X-Content-Type-Options','nosniff');
  if(req.method==='OPTIONS')return res.header('Access-Control-Allow-Headers','Authorization, Content-Type, Last-Event-ID, Range').header('Access-Control-Allow-Methods','GET, POST, OPTIONS').code(204).send();
  if(!req.url.startsWith('/api/')&&!req.url.startsWith('/v1/'))return;
  if(clients.allowed(req))return;
  const supplied=Buffer.from(req.headers.authorization||''),wanted=Buffer.from('Bearer '+token);
  if(supplied.length!==wanted.length||!timingSafeEqual(supplied,wanted))throw new Fault('UNAUTHORIZED','A current local session token is required.',401);
});
app.setErrorHandler((e:any,_req,reply)=>reply.code(e.statusCode||400).send({code:e.code||'REQUEST_FAILED',message:e.message}));
app.get('/health',()=>({ok:true}));
const jobs=routes(app,store);
const clients=clientRoutes(app,jobs,()=>endpoint);
if(!desktop){
 const web=path.resolve('dist/web');
 const mimeTypes:Record<string,string>={'.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.woff2':'font/woff2','.woff':'font/woff','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon'};
 app.get('/*',(r,reply)=>{const key=new URL(r.url,'http://local').pathname;
   if(key!=='/'&&!/^\/assets\/[\w.-]+$/.test(key))return reply.code(404).send();
   const file=path.join(web,key==='/'?'index.html':key);if(!existsSync(file))return reply.code(404).send();
   const ext=path.extname(file).toLowerCase();
   return reply.type(mimeTypes[ext]||'text/html; charset=utf-8').send(readFileSync(file));
 });
}
async function start(){
 endpoint=await app.listen({host:'127.0.0.1',port:Number(process.env.WB_PORT||0)});
 const connection={endpoint,token};
 writeFileSync(path.join(store.dir,'connection.json'),JSON.stringify(connection),{mode:0o600});
 if(desktop)process.stdout.write(JSON.stringify(connection)+'\n');else console.log('Local AI Workbench '+endpoint);
 let closing=false;
 const stop=async()=>{if(closing)return;closing=true;clients.shutdown();await jobs.shutdown();app.server.closeAllConnections();await app.close();if(existsSync(path.join(store.dir,'connection.json')))unlinkSync(path.join(store.dir,'connection.json'));store.close();process.exit(0)};
 process.on('SIGTERM',stop);process.on('SIGINT',stop);
 if(desktop){
  const lines=createInterface({input:process.stdin});
  lines.on('line',line=>{if(line==='sleep')jobs.sleep();if(line==='wake')void jobs.wake().catch(()=>{})});
  lines.on('close',stop);
 }
}
start().catch(e=>{console.error(e.message);process.exit(1)});
