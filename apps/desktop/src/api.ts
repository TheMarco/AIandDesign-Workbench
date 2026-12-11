import { invoke, isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
type Connection = {endpoint:string;token:string};
let native:Promise<Connection>|undefined;
async function connection():Promise<Connection> {
  if(isTauri()) return native ??= invoke<Connection>('bootstrap');
  return {endpoint:location.origin,token:sessionStorage.getItem('workbench-token')||''};
}
export async function request(path:string, init:RequestInit={}):Promise<Response> {
  const {endpoint,token}=await connection();
  const response=await fetch(endpoint+'/api/v1'+path,{...init,headers:{Authorization:'Bearer '+token,...init.headers},redirect:'error'});
  if(!response.ok) {const body=await response.json().catch(()=>({}));throw new Error(body.message || 'Coordinator returned HTTP '+response.status);}
  return response;
}
export async function api<T=any>(path:string,body?:unknown):Promise<T> {
  return (await request(path,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})).json();
}
export async function upload(file:File):Promise<{id:string;name:string;mime:string}> {
  return (await request('/assets/import?name='+encodeURIComponent(file.name),{method:'POST',headers:{'content-type':'application/octet-stream'},body:file})).json();
}
export async function assetUrl(id:string) {return URL.createObjectURL(await (await request('/artifacts/'+encodeURIComponent(id)+'/content')).blob());}
export async function chooseDirectory():Promise<string|null> {
  return isTauri()?open({directory:true,multiple:false}):window.prompt('Absolute path to the local folder');
}

export async function configureCredential(){
 if(!isTauri())throw new Error('Open the desktop app to configure the LM Studio token in Keychain.');
 const enabled=await invoke<boolean>('configure_lm_token');
 return api('/runtimes/credential',{enabled});
}
export const hasNativeRecorder = isTauri;
export const startCapture = (turn:string) => invoke<void>('start_capture',{turn});
export const stopCapture = (turn:string,save:boolean) => invoke<ArrayBuffer>('stop_capture',{turn,save});

export async function openPublisher(url:string){
  if(isTauri())return invoke<void>('open_publisher',{url});
  window.open(url,'_blank','noopener,noreferrer');
}
