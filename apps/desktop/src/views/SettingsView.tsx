import React, { useEffect, useState } from 'react';
import {
  Archive,
  Brain,
  Check,
  Cpu,
  Desktop,
  FolderPlus,
  LockSimple,
  Moon,
  Plus,
  SlidersHorizontal,
  Sun,
  Trash,
} from '@phosphor-icons/react';
import { api, chooseDirectory } from '../api';
import { StorageControls } from '../StorageControls';
import { useTheme, type ThemePreference } from '../theme';
import { CopyButton, ErrorNote, SkeletonList, StatusNotice, useToast } from '../ui';
import { errMsg, type Model, type Settings } from '../types';

type Fact = { id: string; text: string; source: string; enabled: boolean };

function AppearanceSection(): React.JSX.Element {
  const { preference, setPreference, systemScheme } = useTheme();
  const options: { id: ThemePreference; label: string; sub: string; icon: React.ReactNode }[] = [
    {
      id: 'system',
      label: `System (${systemScheme === 'dark' ? 'Dark' : 'Light'})`,
      sub: 'Match macOS appearance automatically',
      icon: <Desktop size={16} />,
    },
    {
      id: 'light',
      label: 'Light',
      sub: 'Daylight studio mineral surface',
      icon: <Sun size={16} />,
    },
    {
      id: 'dark',
      label: 'Dark',
      sub: 'Obsidian studio low-glare surface',
      icon: <Moon size={16} />,
    },
  ];

  return (
    <section className="wb-surface wb-stack" aria-label="Appearance">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <SlidersHorizontal size={16} />
            <span>Appearance</span>
          </h2>
          <p className="wb-section-desc">
            Choose whether Local AI Workbench follows macOS appearance or stays pinned to light or dark mode.
          </p>
        </div>
      </div>
      <div className="wb-grid-3" role="radiogroup" aria-label="Color theme">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={preference === o.id}
            className={`wb-method-card${preference === o.id ? ' active' : ''}`}
            onClick={() => setPreference(o.id)}
          >
            <div className="wb-row" style={{ gap: 7 }}>
              <span style={{ color: preference === o.id ? 'var(--accent)' : 'var(--ink-2)' }}>
                {o.icon}
              </span>
              <span className="wb-method-name" style={{ textTransform: 'none' }}>
                {o.label}
              </span>
            </div>
            <span className="wb-method-desc">{o.sub}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function MemorySection(): React.JSX.Element {
  const [facts, setFacts] = useState<Fact[]>([]);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  useEffect(() => {
    api<Fact[]>('/memory')
      .then((v) => {
        setFacts(v);
        setReady(true);
      })
      .catch((e) => setError(errMsg(e)));
  }, []);

  function patch(id: string, fields: Partial<Fact>) {
    setFacts((v) => v.map((f) => (f.id === id ? { ...f, ...fields } : f)));
  }

  async function save() {
    setError(null);
    setMessage(null);
    try {
      await api('/memory', facts);
      setMessage('Memory saved.');
      toast.push('Memory facts saved', 'ok');
    } catch (e) {
      setError(errMsg(e));
    }
  }

  return (
    <section className="wb-surface wb-stack" aria-label="Memory">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <Brain size={16} />
            <span>Memory</span>
          </h2>
          <p className="wb-section-desc">
            Explicit user-authored facts that can be toggled on or off for local chat turns.
          </p>
        </div>
        <button
          type="button"
          className="wb-btn wb-btn-secondary wb-btn-xs"
          disabled={!ready}
          onClick={() =>
            setFacts([
              ...facts,
              { id: crypto.randomUUID(), text: '', source: 'Entered by me', enabled: false },
            ])
          }
        >
          <Plus size={13} weight="bold" />
          <span>Add fact</span>
        </button>
      </div>

      {facts.length === 0 ? (
        <p className="wb-hint">No memory facts stored yet.</p>
      ) : (
        <ul className="wb-list">
          {facts.map((f) => (
            <li key={f.id} className="wb-card wb-stack-sm">
              <div className="wb-grid-2">
                <div className="wb-field">
                  <label className="wb-label" htmlFor={`wb-fact-${f.id}`}>Fact</label>
                  <input
                    id={`wb-fact-${f.id}`}
                    className="wb-input"
                    value={f.text}
                    placeholder="Preference or project fact…"
                    onChange={(e) => patch(f.id, { text: e.target.value })}
                  />
                </div>
                <div className="wb-field">
                  <label className="wb-label" htmlFor={`wb-src-${f.id}`}>Source</label>
                  <input
                    id={`wb-src-${f.id}`}
                    className="wb-input"
                    value={f.source}
                    onChange={(e) => patch(f.id, { source: e.target.value })}
                  />
                </div>
              </div>
              <div className="wb-row-between">
                <label className="wb-row" style={{ cursor: 'pointer', fontSize: 12.75 }}>
                  <input
                    type="checkbox"
                    checked={f.enabled}
                    onChange={(e) => patch(f.id, { enabled: e.target.checked })}
                  />
                  <span>Use in chat</span>
                </label>
                <button
                  type="button"
                  className="wb-btn wb-btn-danger wb-btn-xs"
                  onClick={() => setFacts((v) => v.filter((x) => x.id !== f.id))}
                >
                  <Trash size={13} />
                  <span>Remove</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="wb-row">
        <button
          type="button"
          className="wb-btn wb-btn-secondary wb-btn-sm"
          disabled={!ready}
          onClick={() => void save()}
        >
          <Check size={14} weight="bold" />
          <span>Save memory</span>
        </button>
      </div>
      <StatusNotice text={message} tone="ok" />
      <ErrorNote error={error} />
    </section>
  );
}

function BackupSection(): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const toast = useToast();

  async function backup(): Promise<void> {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const path = await chooseDirectory();
      if (!path) return;
      const destination =
        path + '/Workbench Backup ' + new Date().toISOString().replace(/:/g, '-');
      await api('/backup', { path: destination });
      setDone(destination);
      toast.push('Backup completed', 'ok');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="wb-surface wb-stack" aria-label="Backup">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <Archive size={16} />
            <span>Backup</span>
          </h2>
          <p className="wb-section-desc">
            Create a verified snapshot of the SQLite database, immutable media artifacts, checksums, and mutation receipts in a folder you choose.
          </p>
        </div>
      </div>

      <div className="wb-row">
        <button
          type="button"
          className="wb-btn wb-btn-secondary wb-btn-sm"
          disabled={busy}
          onClick={() => void backup()}
        >
          <Archive size={14} />
          <span>{busy ? 'Creating backup…' : 'Back up now…'}</span>
        </button>
      </div>

      {done && (
        <div className="wb-alert wb-alert-ok wb-row-between" role="status">
          <div style={{ minWidth: 0 }}>
            <strong>Backed up successfully</strong>
            <div className="wb-mono" style={{ fontSize: 12, wordBreak: 'break-all', marginTop: 2 }}>
              {done}
            </div>
          </div>
          <CopyButton text={done} label="Copy path" size="xs" />
        </div>
      )}
      <ErrorNote error={error} />
    </section>
  );
}

export function SettingsView(): React.JSX.Element {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [models, setModels] = useState<Model[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [rootsRaw, setRootsRaw] = useState('');
  const toast = useToast();

  useEffect(() => {
    api<Settings>('/settings')
      .then((s) => {
        setSettings(s);
        setRootsRaw(s.modelRoots.join('\n'));
      })
      .catch((e) => setError(errMsg(e)));
    api<Model[]>('/models')
      .then(setModels)
      .catch(() => {});
  }, []);

  async function save(): Promise<void> {
    if (!settings) return;
    const roots = rootsRaw
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const next = await api<Settings>('/settings', { ...settings, modelRoots: roots });
      setSettings(next);
      setSaved(true);
      toast.push('Settings saved', 'ok');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function addRootFolder(): Promise<void> {
    const dir = await chooseDirectory();
    if (!dir) return;
    setRootsRaw((prev) => (prev.trim() ? `${prev.trim()}\n${dir}` : dir));
  }

  if (!settings) {
    return (
      <section className="wb-stack" aria-label="Settings">
        <ErrorNote error={error} />
        <SkeletonList count={3} />
      </section>
    );
  }

  return (
    <section className="wb-stack-lg" aria-label="Settings" style={{ maxWidth: 920 }}>
      <AppearanceSection />

      <div className="wb-surface wb-stack">
        <div className="wb-section-head">
          <div>
            <h2 className="wb-section-title">
              <Cpu size={16} />
              <span>Runtime &amp; memory budget</span>
            </h2>
            <p className="wb-section-desc">
              Configure local listeners, model weight directories, default routing, and unified memory admission guardrails.
            </p>
          </div>
          <span className="wb-badge ok">
            <LockSimple size={12} weight="bold" /> Local-only
          </span>
        </div>

        <div className="wb-grid-2">
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-set-port">LM Studio port</label>
            <input
              id="wb-set-port"
              className="wb-input wb-mono wb-tabular"
              type="number"
              value={settings.lmPort}
              onChange={(e) => setSettings({ ...settings, lmPort: Number(e.target.value) })}
            />
          </div>

          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-set-default">Default model</label>
            <input
              id="wb-set-default"
              className="wb-input wb-mono"
              list="wb-model-ids"
              value={settings.defaultModel}
              onChange={(e) => setSettings({ ...settings, defaultModel: e.target.value })}
              placeholder="Leave empty for automatic routing"
            />
            <datalist id="wb-model-ids">
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.runtime})
                </option>
              ))}
            </datalist>
          </div>
        </div>

        <div className="wb-field">
          <div className="wb-label">
            <label htmlFor="wb-set-roots">Model roots (one absolute directory per line)</label>
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-xs"
              onClick={() => void addRootFolder()}
            >
              <FolderPlus size={13} />
              <span>Add folder…</span>
            </button>
          </div>
          <textarea
            id="wb-set-roots"
            className="wb-textarea wb-mono"
            rows={3}
            value={rootsRaw}
            onChange={(e) => setRootsRaw(e.target.value)}
            placeholder="Use Add folder… to select your model directory"
          />
        </div>

        <div className="wb-grid-2">
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-set-frac">
              <span>Managed memory fraction</span>
              <span className="wb-mono wb-tabular" style={{ color: 'var(--accent)' }}>
                {Math.round(settings.managedFraction * 100)}%
              </span>
            </label>
            <div className="wb-row" style={{ flexWrap: 'nowrap' }}>
              <input
                type="range"
                min={0.1}
                max={0.95}
                step={0.05}
                style={{ flex: 1 }}
                aria-label="Managed memory fraction slider"
                value={settings.managedFraction}
                onChange={(e) =>
                  setSettings({ ...settings, managedFraction: Number(e.target.value) })
                }
              />
              <input
                id="wb-set-frac"
                className="wb-input wb-mono wb-tabular"
                style={{ width: 84, flex: 'none' }}
                type="number"
                step="0.05"
                min={0}
                max={1}
                value={settings.managedFraction}
                onChange={(e) =>
                  setSettings({ ...settings, managedFraction: Number(e.target.value) })
                }
              />
            </div>
          </div>

          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-set-headroom">Headroom (GiB)</label>
            <input
              id="wb-set-headroom"
              className="wb-input wb-mono wb-tabular"
              type="number"
              step="0.5"
              min={0}
              value={settings.headroomGiB}
              onChange={(e) => setSettings({ ...settings, headroomGiB: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="wb-row-between">
          <p className="wb-hint">Local-only: no hosted inference calls, no cloud API keys.</p>
          <button
            type="button"
            className="wb-btn wb-btn-primary wb-btn-sm"
            disabled={busy}
            onClick={() => void save()}
          >
            <Check size={14} weight="bold" />
            <span>{busy ? 'Saving…' : 'Save settings'}</span>
          </button>
        </div>

        {saved && <StatusNotice text="Settings saved and runtime inventory updated." tone="ok" />}
        <ErrorNote error={error} />
      </div>

      <MemorySection />
      <StorageControls />
      <BackupSection />
    </section>
  );
}
