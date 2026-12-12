import React, { useEffect, useState } from 'react';
import { Broom, Database, HardDrives, TerminalWindow } from '@phosphor-icons/react';
import { api } from './api';
import { CopyButton, ErrorNote, StatusNotice, useToast } from './ui';
import { errMsg } from './types';

export function StorageControls() {
  const [days, setDays] = useState('0');
  const [directory, setDirectory] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();

  useEffect(() => {
    api('/storage')
      .then((v) => {
        setDays(String(v.retentionDays));
        setDirectory(v.directory);
      })
      .catch((e) => setError(errMsg(e)));
  }, []);

  async function retention() {
    setBusy('retention');
    setError(null);
    setMessage(null);
    try {
      const result = await api('/storage/retention', { days: Number(days) });
      const msg = `${result.retired} expired runs cleared.`;
      setMessage(msg);
      toast.push(msg, 'ok');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function clean() {
    setBusy('clean');
    setError(null);
    setMessage(null);
    try {
      const result = await api('/storage/cache', {});
      const msg = `${result.removed} temporary directories removed.`;
      setMessage(msg);
      toast.push(msg, 'ok');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function loadDiag() {
    setBusy('diag');
    setError(null);
    try {
      const v = await api('/diagnostics');
      setDiagnostics(JSON.stringify(v, null, 2));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="wb-surface wb-stack" aria-label="Storage and privacy">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <HardDrives size={16} />
            <span>Storage and privacy</span>
          </h2>
          <p className="wb-section-desc">
            Control active library retention, temporary worker directories, and local diagnostic snapshots.
          </p>
        </div>
      </div>

      {directory && (
        <div className="wb-row-between" style={{ padding: '9px 12px', borderRadius: 'var(--radius-md)', background: 'var(--bg-recessed)', border: '1px solid var(--border)' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 'var(--text-meta)', color: 'var(--ink-3)', fontWeight: 600 }}>Active library directory</div>
            <div className="wb-mono" style={{ fontSize: 'var(--text-small)', wordBreak: 'break-all' }}>{directory}</div>
          </div>
          <CopyButton text={directory} label="Copy path" size="xs" />
        </div>
      )}

      <div className="wb-field" style={{ maxWidth: 320 }}>
        <label className="wb-label" htmlFor="wb-retention-days">
          <span>Keep inactive conversation history (days)</span>
        </label>
        <input
          id="wb-retention-days"
          className="wb-input wb-tabular"
          type="number"
          min="0"
          max="3650"
          value={days}
          onChange={(e) => setDays(e.target.value)}
        />
        <p className="wb-hint">
          0 keeps history indefinitely. Applying a limit clears expired prompts, replies, and timelines; saved media and branched turns are retained.
        </p>
      </div>

      <div className="wb-row">
        <button
          type="button"
          className="wb-btn wb-btn-secondary wb-btn-sm"
          disabled={busy !== null}
          onClick={() => void retention()}
        >
          <Database size={14} />
          <span>{busy === 'retention' ? 'Applying…' : 'Apply history retention'}</span>
        </button>
        <button
          type="button"
          className="wb-btn wb-btn-secondary wb-btn-sm"
          disabled={busy !== null}
          onClick={() => void clean()}
        >
          <Broom size={14} />
          <span>{busy === 'clean' ? 'Cleaning…' : 'Clear temporary files'}</span>
        </button>
        <button
          type="button"
          className="wb-btn wb-btn-ghost wb-btn-sm"
          disabled={busy !== null}
          onClick={() => void loadDiag()}
        >
          <TerminalWindow size={14} />
          <span>{busy === 'diag' ? 'Loading…' : 'Show local diagnostics'}</span>
        </button>
      </div>

      <StatusNotice text={message} tone="ok" />
      <ErrorNote error={error} />

      {diagnostics && (
        <div className="wb-meta-body" style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
          <div className="wb-meta-bar">
            <span className="wb-meta-kind">DIAGNOSTICS JSON</span>
            <div className="wb-row">
              <CopyButton text={diagnostics} label="Copy diagnostics" size="xs" />
              <button
                type="button"
                className="wb-btn wb-btn-ghost wb-btn-xs"
                onClick={() => setDiagnostics('')}
              >
                Hide
              </button>
            </div>
          </div>
          <pre className="wb-codeblock">{diagnostics}</pre>
        </div>
      )}
    </section>
  );
}
