import { useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { ArrowCircleDown } from '@phosphor-icons/react';
import { errMsg } from './types';
import { ErrorNote } from './ui';

type Update = { version: string; available: boolean };

export function Updates() {
  const [status, setStatus]=useState('Check GitHub for a newer version. Your models and history stay in place.');
  const [update,setUpdate]=useState<Update>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  if(!isTauri())return null;
  async function run() {
    setBusy(true);
    setError('');
    try {
      if(update?.available){
        setStatus('Downloading the disk image and checking its signature…');
        await invoke('download_update',{expected:update.version});
        setStatus('Installer opened. Quit Workbench, then drag the new app to Applications and choose Replace.');
        setUpdate(undefined);
      } else {
        setStatus('Checking GitHub…');
        const [installed,latest]=await Promise.all([getVersion(),invoke<Update>('check_update')]);
        setUpdate(latest);
        setStatus(latest.available?'Version '+latest.version+' is available. You have '+installed+'.':'You’re up to date with version '+installed+'.');
      }
    } catch(e){setError(errMsg(e));setStatus('');setUpdate(undefined)}
    finally {setBusy(false)}
  }
  return <section className="wb-surface wb-stack-sm" aria-label="Software updates">
    <div className="wb-row-between">
      <h2 className="wb-section-title"><ArrowCircleDown size={18}/>Software updates</h2>
      <button className="wb-btn wb-btn-secondary wb-btn-sm" disabled={busy} onClick={()=>void run()}>
        {busy?'Working…':update?.available?'Download and open installer':'Check for updates'}
      </button>
    </div>
    <p className="wb-hint" role="status">{status}</p>
    <ErrorNote error={error}/>
  </section>;
}
