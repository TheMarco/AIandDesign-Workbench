import React, { useEffect, useRef, useState } from 'react';
import { Microphone, Waveform } from '@phosphor-icons/react';
import { api, request, startCapture, stopCapture } from './api';
import { ErrorNote } from './ui';

export function NativeVoice({ onDraft }: { onDraft: (text: string) => void }) {
  const active = useRef<string | null>(null);
  const epoch = useRef(0);
  const timer = useRef<number>();
  const transcribing = useRef<string | null>(null);
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'transcribing'>('idle');
  const [message, setMessage] = useState('');
  const draft = useRef(onDraft);
  draft.current = onDraft;

  function discard() {
    epoch.current++;
    const id = active.current;
    active.current = null;
    clearTimeout(timer.current);
    if (id) void stopCapture(id, false).catch(() => {});
    if (transcribing.current) void api('/jobs/' + transcribing.current + '/cancel', {}).catch(() => {});
    transcribing.current = null;
  }

  useEffect(() => {
    const hide = () => {
      if (document.hidden) {
        discard();
        setState('idle');
      }
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', discard);
    return () => {
      discard();
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', discard);
    };
  }, []);

  async function start() {
    if (active.current) return;
    discard();
    const id = crypto.randomUUID();
    const generation = epoch.current;
    active.current = id;
    setState('starting');
    setMessage('');
    try {
      await startCapture(id);
      if (generation !== epoch.current || active.current !== id) {
        await stopCapture(id, false).catch(() => {});
        return;
      }
      setState('recording');
      timer.current = window.setTimeout(() => void finish(), 120000);
    } catch (e) {
      if (active.current === id) {
        active.current = null;
        setMessage(String(e));
        setState('idle');
      }
    }
  }

  async function finish() {
    const id = active.current;
    if (!id) return;
    active.current = null;
    clearTimeout(timer.current);
    const generation = epoch.current;
    try {
      setState('transcribing');
      const data = await stopCapture(id, true);
      if (generation !== epoch.current) return;
      if (data.byteLength <= 48) throw Error('Hold to talk while speaking, then release.');
      const response = await request('/voice/transcribe', {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: data,
      });
      const job = await response.json();
      if (generation !== epoch.current) {
        void api('/jobs/' + job.id + '/cancel', {});
        return;
      }
      transcribing.current = job.id;
      while (epoch.current === generation) {
        const result = await api('/jobs/' + job.id);
        if (epoch.current !== generation) return;
        if (result.state === 'completed') {
          draft.current(result.output);
          break;
        }
        if (['cancelled', 'failed', 'interrupted'].includes(result.state)) {
          throw Error(result.error || result.state);
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch (e) {
      if (generation === epoch.current) setMessage(String(e));
    } finally {
      if (generation === epoch.current) {
        transcribing.current = null;
        setState('idle');
      }
    }
  }

  return (
    <div className="wb-ptt-stage">
      <button
        type="button"
        className="wb-ptt-btn"
        aria-pressed={state === 'recording'}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          void start();
        }}
        onPointerUp={() => void finish()}
        onPointerCancel={() => {
          discard();
          setState('idle');
        }}
        onKeyDown={(e) => {
          if ([' ', 'Enter'].includes(e.key)) {
            e.preventDefault();
            if (!e.repeat) void start();
          }
        }}
        onKeyUp={(e) => {
          if ([' ', 'Enter'].includes(e.key)) {
            e.preventDefault();
            void finish();
          }
        }}
      >
        {state === 'recording' ? (
          <Waveform size={18} weight="bold" />
        ) : (
          <Microphone size={18} weight="fill" />
        )}
        <span>
          {state === 'recording'
            ? 'Recording · release to transcribe'
            : state === 'starting'
              ? 'Opening microphone…'
              : state === 'transcribing'
                ? 'Transcribing · hold for a new turn'
                : 'Hold to talk'}
        </span>
      </button>
      <p className="wb-hint">
        Hold button or Space/Enter to record locally. Raw audio is ephemeral and discarded after transcription.
      </p>
      {message && <ErrorNote error={message} />}
    </div>
  );
}
