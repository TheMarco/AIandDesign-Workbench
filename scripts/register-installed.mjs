// Register artifacts already on disk through the running coordinator.
import path from 'node:path';
import os from 'node:os';
import {readFileSync,existsSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const project=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const home=path.join(os.homedir(),'Library/Application Support/Local AI Workbench');
const pointer=path.join(home,'active-data.json');
const data=process.env.WB_DATA_DIR||(existsSync(pointer)?JSON.parse(readFileSync(pointer,'utf8')).directory:home);
const {endpoint,token}=JSON.parse(readFileSync(path.join(data,'connection.json'),'utf8'));
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint)||!token)throw Error('Open the desktop workbench first.');
async function api(route,body){
 const response=await fetch(endpoint+'/api/v1'+route,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error'});
 const result=await response.json();if(!response.ok)throw Error(route+' '+result.message);return result;
}
const roots=process.argv.slice(2).map(v=>realpathSync(v));
if(roots.length){
 const settings=await api('/settings');
 await api('/settings',{...settings,modelRoots:[...new Set([...settings.modelRoots,...roots])]});
}
const publishers=JSON.parse(readFileSync(path.join(project,'recipes/publishers.json'),'utf8'));
const catalog=JSON.parse(readFileSync(path.join(project,'recipes/catalog.json'),'utf8'));
const directory=process.env.WB_MODEL_LIBRARY||path.join(project,'build/models');
for(const recipe of catalog.recipes){
 const publisher=publishers[recipe.source.weights];
 if(!publisher||recipe.validation_status==='unavailable')continue;
 const weights=path.join(directory,publisher.repo.replaceAll('/','--')+'-'+publisher.revision.slice(0,12));
 if(existsSync(weights)){const model=await api('/recipes/install',{id:recipe.id,path:weights});console.log('Registered',model.id)}
}
const executable=path.join(project,'build/runtimes/draw-things/draw-things-cli'),modelDirectory=path.join(directory,'draw-things');
if(existsSync(executable)&&existsSync(modelDirectory)){
 const models=await api('/runtimes/draw-things',{executable,modelDirectory});console.log('Registered',models.map(m=>m.id).join(', '));
}
const models=await api('/models');console.log(models.filter(m=>m.available).length,'available local bindings');
