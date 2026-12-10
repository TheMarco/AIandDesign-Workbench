import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { isTauri } from '@tauri-apps/api/core';
import { ArrowRight, Check, Copy, Eye, EyeSlash, Key, LockSimple } from '@phosphor-icons/react';
import App from './App';
import { api } from './api';
import { initTheme } from './theme';
import { BrandMark, ErrorNote } from './ui';
import { copyText, errMsg } from './types';
import './styles.css';

initTheme();

function Launch(): React.JSX.Element {
  const [ready, setReady] = useState(isTauri() || !!sessionStorage.getItem('workbench-token'));
  const [token, setToken] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (ready) return <App />;

  async function connect(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const trimmed = token.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    sessionStorage.setItem('workbench-token', trimmed);
    try {
      await api('/status');
      setReady(true);
    } catch (err) {
      sessionStorage.removeItem('workbench-token');
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyCliCmd(): Promise<void> {
    if (await copyText('pnpm cli token')) {
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1600);
    }
  }

  return (
    <main className="wb-auth-shell">
      <div className="wb-auth-card">
        <div className="wb-auth-head">
          <div className="wb-row">
            <BrandMark size={34} />
            <span className="wb-badge ok">
              <LockSimple size={12} weight="bold" /> Local session
            </span>
          </div>
          <h1>Open Local AI Workbench</h1>
          <p>
            Connect to the coordinator running on this Mac. Print your current session token from the
            project directory to unlock the browser view.
          </p>
        </div>

        <div className="wb-auth-cmd">
          <span>pnpm cli token</span>
          <button
            type="button"
            className="wb-btn wb-btn-ghost wb-btn-xs"
            onClick={() => void copyCliCmd()}
          >
            {copiedCmd ? <Check size={13} weight="bold" /> : <Copy size={13} />}
            <span>{copiedCmd ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        <form className="wb-stack" onSubmit={(e) => void connect(e)}>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-session-token">
              <span>Session token</span>
            </label>
            <div className="wb-row" style={{ flexWrap: 'nowrap' }}>
              <input
                id="wb-session-token"
                className="wb-input wb-mono"
                type={show ? 'text' : 'password'}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste local bearer token…"
                required
                autoFocus
                autoComplete="off"
              />
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-icon"
                aria-label={show ? 'Hide token' : 'Show token'}
                onClick={() => setShow((v) => !v)}
              >
                {show ? <EyeSlash size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button type="submit" className="wb-btn wb-btn-primary" disabled={busy || !token.trim()}>
            <Key size={15} weight="bold" />
            <span>{busy ? 'Connecting…' : 'Connect to workbench'}</span>
            <ArrowRight size={15} weight="bold" />
          </button>

          <ErrorNote error={error} />
        </form>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Launch />);
