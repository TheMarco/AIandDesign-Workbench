import { Updates } from '../Updates';
import React, { useEffect, useState } from 'react';
import {
  Archive,
  Brain,
  Check,
  Cpu,
  Desktop,
  FolderPlus,
  HardDrives,
  LockSimple,
  Moon,
  Plus,
  SlidersHorizontal,
  Sparkle,
  Sun,
  Trash,
  Wrench,
} from '@phosphor-icons/react';
import { api, chooseDirectory } from '../api';
import { ModelRoutingSettings } from '../ModelRouting';
import { StorageControls } from '../StorageControls';
import {
  type useTheme,
  type TextSize,
  useWorkspaceMode,
  type ThemePreference,
  type WorkspaceMode,
} from '../theme';
import { CopyButton, ErrorNote, navigateChoices, SkeletonList, StatusNotice, useToast } from '../ui';
import { errMsg, type Model, type Settings } from '../types';
import { OutputLimitField, parseOutputLimit } from '../OutputLimitField';
import { DEFAULT_OUTPUT_TOKENS } from '../../../../packages/contracts/output-limit';

type Fact = { id: string; text: string; source: string; enabled: boolean };
type SettingsTab = 'routing' | 'general' | 'memory' | 'storage' | 'engine';

function WorkspaceModeSection(): React.JSX.Element {
  const { mode, setMode } = useWorkspaceMode();
  const options: { id: WorkspaceMode; label: string; sub: string; icon: React.ReactNode }[] = [
    {
      id: 'standard',
      label: 'Standard',
      sub: 'Chat, create media, search folders, and manage local models.',
      icon: <Sparkle size={16} />,
    },
    {
      id: 'power',
      label: 'Power User',
      sub: 'Add live system stats, Lab tools, routing previews, and raw model data.',
      icon: <Wrench size={16} />,
    },
  ];

  return (
    <section className="wb-surface wb-stack" aria-label="Interface mode">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <Sparkle size={16} />
            <span>Workspace mode</span>
          </h2>
          <p className="wb-section-desc">
            Switch modes anytime from the sidebar or the command palette (⌘K).
          </p>
        </div>
      </div>
      <div className="wb-grid-2" role="radiogroup" aria-label="Workspace mode" onKeyDown={navigateChoices}>
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={mode === o.id}
            tabIndex={mode === o.id ? 0 : -1}
            className={`wb-method-card${mode === o.id ? ' active' : ''}`}
            onClick={() => setMode(o.id)}
          >
            <div className="wb-row" style={{ gap: 7 }}>
              <span style={{ color: mode === o.id ? 'var(--accent)' : 'var(--ink-2)' }}>
                {o.icon}
              </span>
              <span className="wb-method-name">{o.label}</span>
              {mode === o.id && <Check size={18} weight="bold" className="wb-choice-check" />}
            </div>
            <span className="wb-method-desc">{o.sub}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

type ThemeProps = { theme: ReturnType<typeof useTheme> };

function AppearanceSection({ theme }: ThemeProps): React.JSX.Element {
  const { preference, setPreference, systemScheme, textSize, setTextSize } = theme;
  const options: { id: ThemePreference; label: string; sub: string; icon: React.ReactNode }[] = [
    {
      id: 'system',
      label: `System (${systemScheme === 'dark' ? 'Dark' : 'Light'})`,
      sub: 'Follow macOS appearance',
      icon: <Desktop size={16} />,
    },
    {
      id: 'light',
      label: 'Light',
      sub: 'Always use light mode',
      icon: <Sun size={16} />,
    },
    {
      id: 'dark',
      label: 'Dark',
      sub: 'Always use dark mode',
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
        </div>
      </div>
      <div className="wb-grid-3" role="radiogroup" aria-label="Color theme" onKeyDown={navigateChoices}>
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={preference === o.id}
            tabIndex={preference === o.id ? 0 : -1}
            className={`wb-method-card${preference === o.id ? ' active' : ''}`}
            onClick={() => setPreference(o.id)}
          >
            <div className="wb-row" style={{ gap: 7 }}>
              <span style={{ color: preference === o.id ? 'var(--accent)' : 'var(--ink-2)' }}>
                {o.icon}
              </span>
              <span className="wb-method-name">{o.label}</span>
              {preference === o.id && <Check size={18} weight="bold" className="wb-choice-check" />}
            </div>
            <span className="wb-method-desc">{o.sub}</span>
          </button>
        ))}
      </div>
      <div className="wb-row-between wb-text-size">
        <label htmlFor="wb-text-size">Text size</label>
        <select
          id="wb-text-size"
          className="wb-select"
          value={textSize}
          onChange={(event) => setTextSize(event.target.value as TextSize)}
        >
          <option value="default">Default · 100%</option>
          <option value="large">Large · 110%</option>
          <option value="larger">Larger · 120%</option>
        </select>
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
            <span>Personal memory</span>
          </h2>
          <p className="wb-section-desc">
            Explicit notes and preferences that you can toggle on or off for local chat turns.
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
                <label className="wb-row" style={{ cursor: 'pointer', fontSize: 'var(--text-small)' }}>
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
            Create a verified snapshot of your local conversations, media artifacts, and receipts in any folder you choose.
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
            <div className="wb-mono" style={{ fontSize: 'var(--text-meta)', wordBreak: 'break-all', marginTop: 2 }}>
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

export function SettingsView({ theme }: ThemeProps): React.JSX.Element {
  const [tab, setTab] = useState<SettingsTab>('general');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [models, setModels] = useState<Model[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [rootsRaw, setRootsRaw] = useState('');
  const [limit, setLimit] = useState('');
  const validLimit = parseOutputLimit(limit);
  const toast = useToast();

  useEffect(() => {
    api<Settings>('/settings')
      .then((s) => {
        setSettings(s);
        setLimit(String(s.maxOutputTokens ?? DEFAULT_OUTPUT_TOKENS));
        setRootsRaw(s.modelRoots.join('\n'));
      })
      .catch((e) => setError(errMsg(e)));
    api<Model[]>('/models')
      .then(setModels)
      .catch(() => {});
  }, []);

  async function save(): Promise<void> {
    if (!settings || !validLimit) return;
    const roots = rootsRaw
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const next = await api<Settings>('/settings', { ...settings, modelRoots: roots, maxOutputTokens: validLimit });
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

  const tabs: [SettingsTab, string, React.ReactNode][] = [
    ['general', 'General', <SlidersHorizontal size={14} key="g" />],
    ['routing', 'Routing', <Sparkle size={14} key="r" />],
    ['memory', 'Personal memory', <Brain size={14} key="m" />],
    ['storage', 'Storage & backup', <HardDrives size={14} key="s" />],
    ['engine', 'Engine & memory budget', <Cpu size={14} key="e" />],
  ];

  return (
    <section className="wb-stack-lg" aria-label="Settings" style={{ maxWidth: 880 }}>
      <div className="wb-segmented" role="tablist" aria-label="Settings categories" onKeyDown={navigateChoices} style={{ alignSelf: 'flex-start' }}>
        {tabs.map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            className={`wb-seg-btn${tab === id ? ' active' : ''}`}
            onClick={() => setTab(id)}
          >
            {icon}
            <span>{label}</span>
          </button>
        ))}
      </div>

      {tab === 'general' && (
        <div className="wb-stack-lg">
          <WorkspaceModeSection />
          <AppearanceSection theme={theme} />
          <Updates />
        </div>
      )}

      {tab === 'routing' && <ModelRoutingSettings />}

      {tab === 'memory' && <MemorySection />}

      {tab === 'storage' && (
        <div className="wb-stack-lg">
          <BackupSection />
          <StorageControls />
        </div>
      )}

      {tab === 'engine' && (
        !settings ? (
          <div className="wb-stack">
            <ErrorNote error={error} />
            <SkeletonList count={2} />
          </div>
        ) : (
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
              <label className="wb-row" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={settings.autoMtp}
                  onChange={event => { setSettings({ ...settings, autoMtp: event.target.checked }); setSaved(false); }} />
                Use multi-token prediction (MTP) when supported
              </label>
              <span className="wb-hint">
                Can speed up replies on compatible models. Applies to new LM Studio loads and
                automatic llama.cpp profiles. Loaded models keep their settings.
              </span>
            </div>

            <div className="wb-field">
              <OutputLimitField id="wb-default-output" value={limit}
                onChange={value => { setLimit(value); setSaved(false); }} />
              <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => { setLimit(String(DEFAULT_OUTPUT_TOKENS)); setSaved(false); }}>
                Reset to {DEFAULT_OUTPUT_TOKENS.toLocaleString()}
              </button>
            </div>

            <div className="wb-field">
              <div className="wb-label">
                <label htmlFor="wb-set-roots">Model folders (one absolute directory per line)</label>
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
                disabled={busy || !validLimit}
                onClick={() => void save()}
              >
                <Check size={14} weight="bold" />
                <span>{busy ? 'Saving…' : 'Save settings'}</span>
              </button>
            </div>

            {saved && <StatusNotice text="Settings saved and runtime inventory updated." tone="ok" />}
            <ErrorNote error={error} />
          </div>
        )
      )}
    </section>
  );
}
