import Database from 'better-sqlite3';
import {createRequire} from 'node:module';
const localRequire=createRequire(process.cwd()+'/package.json');
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, chmodSync, existsSync, rmSync, readdirSync, mkdtempSync, renameSync, writeFileSync, statfsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import type {Job,RunEvent,Session,Task} from '../contracts';
const defaultRoot=()=>path.join(homedir(),'Library/Application Support/Local AI Workbench');
export function dataRoot(){
 if(process.env.WB_DATA_DIR)return path.resolve(process.env.WB_DATA_DIR);
 const pointer=path.join(defaultRoot(),'active-data.json');
 if(!existsSync(pointer))return defaultRoot();
 const {directory}=JSON.parse(readFileSync(pointer,'utf8'));
 if(typeof directory!=='string'||!path.isAbsolute(directory)||!existsSync(path.join(directory,'workbench.sqlite')))throw new Fault('DISK_UNAVAILABLE','Reconnect the volume containing the active workbench database.');
 return directory;
}
export function ensureArtifactSpace(bytes:number,freeBytes:number){
 if(bytes>freeBytes-64*2**20)throw new Fault('DISK_UNAVAILABLE','Free at least 64 MiB plus the output size.');
}
export function digest(data:Buffer|string){return createHash('sha256').update(data).digest('hex')}
export function canonical(x:unknown):string {
  if(Array.isArray(x))return '['+Array.from(x,v=>canonical(v??null)).join(',')+']';
  if(x&&typeof x==='object'){
    const obj=x as Record<string,unknown>;
    return '{'+Object.keys(obj).sort().filter(k=>obj[k]!==undefined).map(k=>JSON.stringify(k)+':'+canonical(obj[k])).join(',')+'}';
  }
  return JSON.stringify(x);
}
// Older clones and bridge requests serialized absent optional fields literally.
// These keys follow "assets" in canonical order. Quoted prompt text stays escaped.
function storedRequest(raw:string){
  return raw.replace(/,"(?:model|sessionId)":undefined(?=[,}])/g,'');
}
export class Fault extends Error {constructor(public code:string,message:string,public statusCode=400){super(message)}}
export function sqlite(file:string){
  const native=process.env.WB_RESOURCES?path.join(process.env.WB_RESOURCES,'better_sqlite3.node'):localRequire.resolve('better-sqlite3/build/Release/better_sqlite3.node');
  return new Database(file,{nativeBinding:native});
}
const schema=`
CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT NOT NULL,updated TEXT NOT NULL);
CREATE TABLE jobs(id TEXT PRIMARY KEY,operation TEXT NOT NULL,prompt TEXT NOT NULL,state TEXT NOT NULL,phase TEXT NOT NULL,created TEXT NOT NULL,sessionId TEXT NOT NULL REFERENCES sessions(id),model TEXT,output TEXT NOT NULL DEFAULT '',result TEXT,error TEXT,request TEXT NOT NULL,idem TEXT NOT NULL UNIQUE);
CREATE INDEX jobs_session ON jobs(sessionId,created);
CREATE TABLE events(job TEXT NOT NULL REFERENCES jobs(id),seq INTEGER NOT NULL,type TEXT NOT NULL,at TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(job,seq));
CREATE TABLE assets(id TEXT PRIMARY KEY,name TEXT NOT NULL,mime TEXT NOT NULL,bytes INTEGER NOT NULL,hash TEXT NOT NULL,created TEXT NOT NULL,manifest TEXT NOT NULL);
CREATE TABLE evaluations(id TEXT PRIMARY KEY,job TEXT NOT NULL,model TEXT NOT NULL,fingerprint TEXT NOT NULL,task TEXT NOT NULL,matched INTEGER NOT NULL,elapsed INTEGER NOT NULL,created TEXT NOT NULL);
CREATE TABLE reservations(job TEXT PRIMARY KEY,binding TEXT NOT NULL,instance TEXT,external INTEGER NOT NULL,peak INTEGER NOT NULL,observed INTEGER NOT NULL DEFAULT 0,identity TEXT);
PRAGMA user_version=1;`;
const now=()=>new Date().toISOString();
type Row=Job & {result:string|null};
function job(row:Row):Job {return {...row,result:row.result?JSON.parse(row.result):null}}
const fields='id,operation,prompt,state,phase,created,sessionId,model,output,result,error';
export class Store {
  db:Database.Database;lock:Database.Database;dir:string;
  constructor(dir=dataRoot()){
    this.dir=dir;mkdirSync(dir,{recursive:true,mode:0o700});
    this.lock=sqlite(path.join(dir,'coordinator.lock.sqlite'));
    this.lock.pragma('busy_timeout=0');
    try{this.lock.exec('BEGIN EXCLUSIVE')}catch{throw new Fault('SERVICE_BUSY','A coordinator is already using this data directory.',409)}
    this.db=sqlite(path.join(dir,'workbench.sqlite'));
    this.db.pragma('journal_mode=WAL');this.db.pragma('foreign_keys=ON');
    const version=this.db.pragma('user_version',{simple:true});
    if(version===0)this.db.transaction(()=>this.db.exec(schema))();else if(version!==1 && version!==2)throw new Fault('UNSUPPORTED_SCHEMA','This database needs a newer workbench.');
    if(version===0||version===1)this.db.transaction(()=>this.db.exec(`CREATE TABLE branch_turns(session TEXT NOT NULL REFERENCES sessions(id),position INTEGER NOT NULL,job TEXT NOT NULL REFERENCES jobs(id),PRIMARY KEY(session,position)); PRAGMA user_version=2;`))();
    // A job can also be a chat turn, branch ancestor or submission receipt.
    // Keep Activity membership separate from the lifetime of that shared record.
    this.db.exec('CREATE TABLE IF NOT EXISTS deleted_activity(job TEXT PRIMARY KEY NOT NULL REFERENCES jobs(id) ON DELETE CASCADE)');
    mkdirSync(path.join(dir,'artifacts'),{recursive:true,mode:0o700});
    const interrupted=this.db.prepare("SELECT id FROM jobs WHERE state NOT IN ('cancelled','completed','failed','interrupted')").all() as {id:string}[];
    this.db.transaction(()=>{for(const {id} of interrupted)this.change(id,'interrupted','Recovery','Coordinator exited before completion. Inspect effects before retrying.');})();
  }
  setting<T>(key:string,fallback:T):T{const row=this.db.prepare('SELECT value FROM settings WHERE key=?').get(key) as {value:string}|undefined;return row?JSON.parse(row.value):fallback}
  set(key:string,v:unknown){this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key,JSON.stringify(v))}
  submit(t:Task,client='local') {
    const key=client+':'+t.idempotencyKey, body=canonical(t);
    return this.db.transaction(()=>{
      const old=this.db.prepare('SELECT id,request FROM jobs WHERE idem=?').get(key) as {id:string;request:string}|undefined;
      if(old){if(storedRequest(old.request)!==body&&old.request!=='retired:'+digest(body))throw new Fault('IDEMPOTENCY_CONFLICT','This submission key already identifies a different request.',409);return {job:this.get(old.id),fresh:false}}
      const session=t.sessionId||randomUUID(),id=randomUUID(),at=now();
      if(t.sessionId && !this.session(session))throw new Fault('SESSION_MISSING','Session does not exist.',404);
      this.db.prepare('INSERT INTO sessions VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated').run(session,t.prompt.slice(0,80),at);
      this.db.prepare('INSERT INTO jobs(id,operation,prompt,state,phase,created,sessionId,request,idem) VALUES (?,?,?,?,?,?,?,?,?)').run(id,t.operation,t.prompt,'queued','Queued',at,session,body,key);
      this.event(id,'queued',{});return {job:this.get(id),fresh:true};
    })();
  }
  get(id:string){const r=this.db.prepare('SELECT '+fields+' FROM jobs WHERE id=?').get(id) as Row|undefined;if(!r)throw new Fault('JOB_MISSING','Run does not exist.',404);return job(r)}
  jobs(){
    return (this.db.prepare(`SELECT ${fields} FROM jobs WHERE state IN ('queued','running','cancelling')
      OR id IN (SELECT id FROM jobs WHERE id NOT IN (SELECT job FROM deleted_activity) ORDER BY rowid DESC LIMIT 200)
      ORDER BY rowid DESC`).all() as Row[]).map(job);
  }
  olderJobs(before:string){
    this.get(before);
    return (this.db.prepare(`SELECT ${fields} FROM jobs WHERE rowid < (SELECT rowid FROM jobs WHERE id=?)
      AND id NOT IN (SELECT job FROM deleted_activity) ORDER BY rowid DESC LIMIT 200`).all(before) as Row[]).map(job);
  }
  deleteActivity(ids:string[]){
    const read=this.db.prepare('SELECT state FROM jobs WHERE id=?');
    const remove=this.db.prepare('INSERT INTO deleted_activity(job) VALUES (?) ON CONFLICT(job) DO NOTHING');
    return this.db.transaction(()=>{
      let deleted=0;
      for(const id of ids){
        const row=read.get(id) as {state:string}|undefined;
        if(!row)throw new Fault('JOB_MISSING','Run does not exist.',404);
        if(!['completed','failed','cancelled','interrupted'].includes(row.state)){
          throw new Fault('JOB_ACTIVE','Stop the run or wait for it to finish before deleting it from Activity.',409);
        }
        deleted+=remove.run(id).changes;
      }
      return {deleted};
    })();
  }
  jobCounts(){return this.db.prepare("SELECT COUNT(CASE WHEN state='queued' THEN 1 END) queued, COUNT(CASE WHEN state IN ('running','cancelling') THEN 1 END) active FROM jobs WHERE state IN ('queued','running','cancelling')").get() as {queued:number;active:number}}
  originalRequest(id:string){
    this.get(id);
    const {request}=this.db.prepare('SELECT request FROM jobs WHERE id=?').get(id) as {request:string};
    if(request.startsWith('retired:'))throw new Fault('REQUEST_RETIRED','The input for this run has been removed.');
    return JSON.parse(storedRequest(request)) as Task;
  }
  session(id:string){return this.db.prepare('SELECT * FROM sessions WHERE id=?').get(id) as Session|undefined}
  sessions(){return this.db.prepare('SELECT * FROM sessions ORDER BY updated DESC').all() as Session[]}
  private inherited(id:string){return this.db.prepare('SELECT job FROM branch_turns WHERE session=? ORDER BY position').all(id) as {job:string}[]}
  history(id:string){return [...this.inherited(id).map(r=>this.get(r.job)),...(this.db.prepare('SELECT '+fields+' FROM jobs WHERE sessionId=? ORDER BY rowid').all(id) as Row[]).map(job)]}
  conversation(id:string){
    const read=this.db.prepare('SELECT request FROM jobs WHERE id=?');
    return this.history(id).filter(j=>j.state==='completed'&&['chat','vision'].includes(j.operation)).flatMap(j=>{
      const {request}=read.get(j.id) as {request:string};
      return request.startsWith('retired:')?[]:[{request:storedRequest(request),output:j.output,result:j.result}];
    });
  }
  branch(id:string,through:string,before=false){return this.db.transaction(()=>{
    const source=this.session(id);if(!source)throw new Fault('SESSION_MISSING','Unknown session.',404);
    const history=this.history(id);const end=history.findIndex(j=>j.id===through&&(j.state==='completed'||(before&&j.state==='failed')));
    if(end<0)throw new Fault('INVALID_BRANCH','Select a completed turn in this session.');
    const branch=randomUUID();this.db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(branch,'Branch · '+source.title.slice(0,72),now());
    const insert=this.db.prepare('INSERT INTO branch_turns VALUES (?,?,?)');
    history.slice(0,before?end:end+1).filter(j=>j.state==='completed').forEach((j,i)=>insert.run(branch,i,j.id));
    return this.session(branch)!;
  })()}
  event(id:string,type:string,data:Record<string,unknown>){
    this.db.prepare('INSERT INTO events SELECT ?,COALESCE(MAX(seq),0)+1,?,?,? FROM events WHERE job=?').run(id,type,now(),JSON.stringify(data),id);
  }
  events(id:string,after:number){return (this.db.prepare('SELECT seq,type,at,data FROM events WHERE job=? AND seq>? ORDER BY seq LIMIT 128').all(id,after) as (Omit<RunEvent,'data'>&{data:string})[]).map(e=>({...e,data:JSON.parse(e.data)}))}
  change(id:string,state:string,phase:string,error:string|null=null){
    this.db.transaction(()=>{this.db.prepare('UPDATE jobs SET state=?,phase=?,error=? WHERE id=?').run(state,phase,error,id);this.event(id,'state',{state,phase,error})})();
  }
  append(id:string,text:string){this.db.transaction(()=>{this.db.prepare('UPDATE jobs SET output=output||? WHERE id=?').run(text,id);this.event(id,'delta',{text})})()}
  complete(id:string,result:unknown,output?:string){this.db.transaction(()=>{
    this.db.prepare('UPDATE jobs SET result=?,output=COALESCE(?,output) WHERE id=?').run(JSON.stringify(result),output??null,id);this.change(id,'completed','Completed');
  })()}
  assets(){return (this.db.prepare('SELECT * FROM assets ORDER BY rowid DESC LIMIT 500').all() as Asset[]).map(a=>({...a,manifest:JSON.parse(a.manifest)}))}
  asset(id:string){const row=this.db.prepare('SELECT * FROM assets WHERE id=?').get(id) as Asset|undefined;if(!row)throw new Fault('ASSET_MISSING','Artifact does not exist.',404);return row}
  file(a:Asset){if(!/^[a-f0-9]{64}$/.test(a.hash))throw new Fault('ASSET_INVALID','Invalid content hash.');return path.join(this.dir,'artifacts',a.hash)}
  put(name:string,mime:string,buf:Buffer,manifest:Record<string,unknown>){
    const disk=statfsSync(this.dir);ensureArtifactSpace(buf.length,disk.bavail*disk.bsize);
    const row={id:randomUUID(),name:path.basename(name).slice(0,255),mime,bytes:buf.length,hash:digest(buf),created:now(),manifest:JSON.stringify(manifest)};
    const dest=this.file(row);
    if(!existsSync(dest)){const tmp=dest+'.'+randomUUID();writeFileSync(tmp,buf,{mode:0o600,flag:'wx'});renameSync(tmp,dest)}
    this.db.prepare('INSERT INTO assets VALUES (@id,@name,@mime,@bytes,@hash,@created,@manifest)').run(row);
    return {...row,manifest};
  }
  retireHistory(days:number){
    if(days===0)return 0;
    const cutoff=new Date(Date.now()-days*86400000).toISOString();
    return this.db.transaction(()=>{
      const eligible=this.db.prepare(`SELECT j.id,j.request FROM jobs j JOIN sessions s ON s.id=j.sessionId
        WHERE s.updated < ? AND j.state IN ('completed','cancelled','failed','interrupted')
        AND j.request NOT LIKE 'retired:%' AND NOT EXISTS(SELECT 1 FROM branch_turns b WHERE b.job=j.id)
        AND NOT EXISTS(SELECT 1 FROM reservations r WHERE r.job=j.id)`).all(cutoff) as {id:string;request:string}[];
      const retire=this.db.prepare("UPDATE jobs SET prompt='[Expired]',output='',result=NULL,error=NULL,request=? WHERE id=?");
      for(const row of eligible){this.db.prepare('DELETE FROM events WHERE job=?').run(row.id);retire.run('retired:'+digest(storedRequest(row.request)),row.id)}
      this.db.prepare("UPDATE sessions SET title='Expired history' WHERE updated<? AND NOT EXISTS(SELECT 1 FROM jobs WHERE sessionId=sessions.id AND request NOT LIKE 'retired:%')").run(cutoff);
      return eligible.length;
    })();
  }
  clearCache(){
    const files=readdirSync(this.dir,{withFileTypes:true}).filter(e=>e.isDirectory()&&/^worker-[a-zA-Z0-9]{6}$/.test(e.name));
    for(const f of files)rmSync(path.join(this.dir,f.name),{recursive:true,force:true});
    return files.length;
  }
  async backup(dir:string){
    if(this.db.prepare("SELECT 1 FROM jobs WHERE operation='code' AND state IN ('queued','running','cancelling')").get())throw new Fault('SERVICE_BUSY','Wait for the coding run to finish before backing up its receipts.');
    mkdirSync(dir,{recursive:false,mode:0o700});mkdirSync(path.join(dir,'artifacts'));
    const target=path.join(dir,'workbench.sqlite');await this.db.backup(target);chmodSync(target,0o600);
    const snapshot=sqlite(target);try{
      const rows=snapshot.prepare('SELECT DISTINCT hash FROM assets').all() as {hash:string}[];
      const {copyFileSync}=await import('node:fs');
      for(const {hash} of rows){if(!/^[a-f0-9]{64}$/.test(hash))throw Error('Invalid artifact hash');const src=path.join(this.dir,'artifacts',hash);if(digest(readFileSync(src))!==hash)throw Error('Artifact checksum mismatch');copyFileSync(src,path.join(dir,'artifacts',hash))}
      const receipts:Record<string,string>={};
      const records=path.join(this.dir,'receipts');
      if(existsSync(records)){
        mkdirSync(path.join(dir,'receipts'),{mode:0o700});
        for(const entry of readdirSync(records,{withFileTypes:true})){
          if(!entry.isFile()||!/^[a-f0-9-]{36}\.json$/.test(entry.name))continue;
          const bytes=readFileSync(path.join(records,entry.name));receipts[entry.name]=digest(bytes);
          writeFileSync(path.join(dir,'receipts',entry.name),bytes,{mode:0o600});
        }
      }
      writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({version:1,receipts,database:digest(readFileSync(target)),artifacts:rows.map(r=>r.hash)}),{mode:0o600});
    }finally{snapshot.close()}
  }
  close(){this.db.close();this.lock.close()}
}
type Asset={id:string;name:string;mime:string;bytes:number;hash:string;created:string;manifest:string};
export function restore(source:string,target:string){
  if(existsSync(target))throw new Fault('RESTORE_TARGET_EXISTS','Choose a new data directory for restore.');
  const manifest=JSON.parse(readFileSync(path.join(source,'manifest.json'),'utf8')),db=path.join(source,'workbench.sqlite');
  if(manifest.version!==1||digest(readFileSync(db))!==manifest.database)throw Error('Database checksum mismatch');
  const {mkdtempSync,copyFileSync}=localRequire('node:fs') as typeof import('node:fs');
  const stage=mkdtempSync(path.join(path.dirname(target),'.workbench-restore-'));
  try{
  mkdirSync(path.join(stage,'artifacts'));copyFileSync(db,path.join(stage,'workbench.sqlite'));
  for(const hash of manifest.artifacts){if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw Error('Invalid artifact hash');const bytes=readFileSync(path.join(source,'artifacts',hash));if(digest(bytes)!==hash)throw Error('Artifact checksum mismatch');writeFileSync(path.join(stage,'artifacts',hash),bytes,{mode:0o600})}
  if(manifest.receipts){
    mkdirSync(path.join(stage,'receipts'),{mode:0o700});
    for(const [name,hash] of Object.entries(manifest.receipts)){
      if(!/^[a-f0-9-]{36}\.json$/.test(name))throw Error('Invalid receipt name.');
      const bytes=readFileSync(path.join(source,'receipts',name));if(digest(bytes)!==hash)throw Error('Receipt checksum mismatch.');
      writeFileSync(path.join(stage,'receipts',name),bytes,{mode:0o600});
    }
  }
  const restored=sqlite(path.join(stage,'workbench.sqlite'));try{if(restored.pragma('integrity_check',{simple:true})!=='ok')throw Error('SQLite integrity check failed');
    for(const a of restored.prepare('SELECT hash,bytes FROM assets').all() as Asset[]){if(!/^[a-f0-9]{64}$/.test(a.hash)||statSync(path.join(stage,'artifacts',a.hash)).size!==a.bytes)throw Error('Missing restored artifact')}
  }finally{restored.close()}renameSync(stage,target);
  }catch(e){rmSync(stage,{recursive:true,force:true});throw e}
}

export async function relocate(target:string){
 if(process.env.WB_DATA_DIR)throw new Fault('DATA_OVERRIDE','Unset WB_DATA_DIR before changing the desktop data location.');
 const source=dataRoot(),destination=path.resolve(target);
 if(existsSync(destination)||destination.startsWith(source+path.sep))throw new Fault('RESTORE_TARGET_EXISTS','Choose a new sibling directory or another drive.');
 const store=new Store(source);
 const tmp=mkdtempSync(path.join(path.dirname(destination),'.workbench-move-'));
 try{
  const backup=path.join(tmp,'snapshot');await store.backup(backup);restore(backup,destination);
  const pointer=path.join(defaultRoot(),'active-data.json'),next=pointer+'.'+randomUUID();
  writeFileSync(next,JSON.stringify({directory:destination}),{mode:0o600});renameSync(next,pointer);
  return destination;
 }finally{store.close();rmSync(tmp,{recursive:true,force:true})}
}
