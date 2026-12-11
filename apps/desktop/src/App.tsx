import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowsClockwise,
  BookBookmark,
  BookOpen,
  ChartBar,
  ChatTeardropText,
  ClockCounterClockwise,
  Command,
  Cpu,
  Cube,
  FlowArrow,
  GearSix,
  Images,
  LockSimple,
  MagnifyingGlass,
  Moon,
  Pause,
  Play,
  Plugs,
  Question,
  Queue,
  Scales,
  StopCircle,
  Sun,
  X,
} from '@phosphor-icons/react';
import { api } from './api';
import { useDialogLightDismiss, useTheme } from './theme';
import { BrandMark, ToastProvider, useToast } from './ui';
import {
  guideTopics,
  screenTopics,
  UserGuide,
  type StudioScreen,
} from './UserGuide';
import { SetupPanel } from './SetupPanel';
import { WorkbenchView } from './views/WorkbenchView';
import { RunsView } from './views/RunsView';
import { DecisionsView } from './views/DecisionsView';
import { MediaView } from './views/MediaView';
import { WorkflowsView } from './views/WorkflowsView';
import { ModelsView } from './views/ModelsView';
import { KnowledgeView } from './views/KnowledgeView';
import { EvaluationsView } from './views/EvaluationsView';
import { ConnectionsView } from './views/ConnectionsView';
import { SettingsView } from './views/SettingsView';
import { errMsg, fmtBytes, type Status, type View } from './types';

interface NavEntry {
  id: View;
  label: string;
  hint: string;
  group: 'Workspace' | 'Intelligence' | 'System';
  icon: React.ReactNode;
}

const NAV: NavEntry[] = [
  {
    id: 'workbench',
    label: 'Workbench',
    hint: 'Composer, sessions, route',
    group: 'Workspace',
    icon: <ChatTeardropText size={16} weight="regular" />,
  },
  {
    id: 'runs',
    label: 'Runs',
    hint: 'Active jobs, queue, history',
    group: 'Workspace',
    icon: <ClockCounterClockwise size={16} weight="regular" />,
  },
  {
    id: 'media',
    label: 'Media',
    hint: 'Images, voice, audio',
    group: 'Workspace',
    icon: <Images size={16} weight="regular" />,
  },
  {
    id: 'decisions',
    label: 'Decisions',
    hint: 'Rubrics and distributions',
    group: 'Intelligence',
    icon: <Scales size={16} weight="regular" />,
  },
  {
    id: 'workflows',
    label: 'Workflows',
    hint: 'Ordered multi-stage pipeline',
    group: 'Intelligence',
    icon: <FlowArrow size={16} weight="regular" />,
  },
  {
    id: 'knowledge',
    label: 'Knowledge',
    hint: 'Indexed folders and search',
    group: 'Intelligence',
    icon: <BookBookmark size={16} weight="regular" />,
  },
  {
    id: 'evaluations',
    label: 'Evaluations',
    hint: 'Comparisons, blind review, calibration',
    group: 'Intelligence',
    icon: <ChartBar size={16} weight="regular" />,
  },
  {
    id: 'models',
    label: 'Models',
    hint: 'Inventory, probe, catalog',
    group: 'System',
    icon: <Cube size={16} weight="regular" />,
  },
  {
    id: 'connections',
    label: 'Connections',
    hint: 'Runtimes, recipes, local clients',
    group: 'System',
    icon: <Plugs size={16} weight="regular" />,
  },
  {
    id: 'settings',
    label: 'Settings',
    hint: 'Appearance, memory, storage, backup',
    group: 'System',
    icon: <GearSix size={16} weight="regular" />,
  },
  {
    id: 'guide',
    label: 'User guide',
    hint: 'Help, manual and recipes',
    group: 'System',
    icon: <BookOpen size={16} weight="regular" />,
  },
];

const NAV_GROUPS: NavEntry['group'][] = ['Workspace', 'Intelligence', 'System'];

const VIEW_META: Record<View, { title: string; subtitle: string }> = {
  workbench: {
    title: 'Workbench',
    subtitle: 'Local conversations, vision analysis, and isolated repository tasks',
  },
  runs: {
    title: 'Runs',
    subtitle: 'Live scheduler queue, completed outputs, and durable execution history',
  },
  decisions: {
    title: 'Decision Lab',
    subtitle: 'Structured classification, candidate scoring, and deterministic rules',
  },
  media: {
    title: 'Media',
    subtitle: 'Generate and edit images, transcribe voice, synthesize speech, and create audio',
  },
  workflows: {
    title: 'Workflows',
    subtitle: 'Compose multi-stage pipelines across local text, decision, and voice engines',
  },
  models: {
    title: 'Models',
    subtitle: 'Inspect discovered weights, loaded instances, compatibility probes, and catalog downloads',
  },
  knowledge: {
    title: 'Knowledge',
    subtitle: 'Local folder indexing, grounded answers, and approved repository check commands',
  },
  evaluations: {
    title: 'Evaluations',
    subtitle: 'Side-by-side model comparisons, blind reviews, routing evidence, and calibration',
  },
  connections: {
    title: 'Connections',
    subtitle: 'Local runtime health, installed recipes, native bindings, and Codex client',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Appearance, memory guardrails, user memory facts, retention, and backups',
  },
  guide: {
    title: 'User guide',
    subtitle: 'Bundled offline manual and task recipes for this Mac',
  },
};

function AppShell(): React.JSX.Element {
  const [view, setView] = useState<StudioScreen>('workbench');
  const [openTaskSetup, setOpenTaskSetup] = useState(false);
  const [openedTask,setOpenedTask]=useState<{id:string;binding?:string;vision?:boolean}>();
  const [guideOpen, setGuideOpen] = useState(false);
  const [showSetup,setShowSetup]=useState(()=>localStorage.getItem('wb-setup-dismissed')!=='yes');
  const [queueOpen, setQueueOpen] = useState(false);
  const [guideTopic, setGuideTopic] = useState<string>(screenTopics.workbench);
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const queueDialog = useRef<HTMLDialogElement>(null);
  const { resolved: themeMode, toggleQuick } = useTheme();
  const toast = useToast();

  useDialogLightDismiss(queueDialog, queueOpen);

  useEffect(() => {
    if (queueOpen && queueDialog.current && !queueDialog.current.open) {
      queueDialog.current.showModal();
    }
  }, [queueOpen]);

  const activeView: View = guideOpen ? 'guide' : view;

  const navigate = useCallback((next: View, topic?: string) => {
    setOpenTaskSetup(next === 'models' && topic === 'setup');
    setGuideOpen(next === 'guide');
    if (next === 'guide' && topic) setGuideTopic(topic);
    if (next !== 'guide') setView(next);
    setPaletteOpen(false);
  }, []);

  const openTask = useCallback((id:string,binding?:string,vision?:boolean) => {
    setOpenedTask({id,binding,vision});
    navigate(id.startsWith('gguf:') ? (id.includes('decision-4b') ? 'decisions' : 'workbench') : 'media');
  }, [navigate]);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await api<Status>('/status'));
      setStatusError(null);
    } catch (e) {
      setStatusError(errMsg(e));
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    const t = setInterval(refreshStatus, 2500);
    return () => clearInterval(t);
  }, [refreshStatus]);

  // Global keyboard: Alt+1..0 switches views, Cmd/Ctrl+K toggles command palette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (e.altKey && /^[0-9]$/.test(e.key)) {
        e.preventDefault();
        const i = e.key === '0' ? 9 : Number(e.key) - 1;
        if (NAV[i]) navigate(NAV[i].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  const activeCount = (status?.active ?? 0) + (status?.queued ?? 0);

  return (
    <div className="wb-root">
      <a className="wb-skip" href="#wb-main">
        Skip to content
      </a>

      <aside className="wb-nav" aria-label="Primary">
        <div className="wb-brand">
          <BrandMark size={28} />
          <div className="wb-brand-text">
            <span className="wb-brand-name">Local AI Workbench</span>
            <span className="wb-brand-sub">On-device studio</span>
          </div>
        </div>

        <nav className="wb-nav-groups" aria-label="Workspace sections">
          {NAV_GROUPS.map((group) => (
            <div key={group}>
              <div className="wb-nav-group-label">{group}</div>
              <ul>
                {NAV.filter((n) => n.group === group).map((n) => {
                  const idx = NAV.findIndex((item) => item.id === n.id);
                  const isCurrent = activeView === n.id;
                  return (
                    <li key={n.id}>
                      <button
                        type="button"
                        aria-label={n.label}
                        aria-current={isCurrent ? 'page' : undefined}
                        className={`wb-nav-item${isCurrent ? ' active' : ''}`}
                        onClick={() => navigate(n.id)}
                        title={idx < 10 ? `${n.hint} (Alt+${(idx + 1) % 10})` : n.hint}
                      >
                        {n.icon}
                        <span>{n.label}</span>
                        {n.id === 'runs' && activeCount > 0 && (
                          <span className="wb-nav-badge">{activeCount}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="wb-navfoot">
          <button
            type="button"
            className="wb-cmd-trigger"
            onClick={() => setPaletteOpen(true)}
            aria-label="Command palette"
          >
            <Command size={14} />
            <span>Commands…</span>
            <kbd className="wb-kbd">⌘K</kbd>
          </button>

          <div className="wb-navfoot-row">
            <span className="wb-local-pill" title="All inference runs locally on this Mac">
              <span className="wb-local-dot" aria-hidden="true" />
              <span>Local-only</span>
            </span>
            <button
              type="button"
              className="wb-theme-icon-btn"
              onClick={toggleQuick}
              aria-label={themeMode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={themeMode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {themeMode === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </div>
        </div>
      </aside>

      <div className={view === 'workbench' && !guideOpen ? 'wb-body wb-chat-layout' : 'wb-body'}>
        <StatusBar
          status={status}
          error={statusError}
          onPause={refreshStatus}
          onQueue={() => setQueueOpen(true)}
        />

        <main id="wb-main" className="wb-main" tabIndex={-1}>
          <div className="wb-main-inner">
            <header className="wb-page-heading">
              <div className="wb-page-heading-text">
                <h1 className="wb-title">{VIEW_META[activeView].title}</h1>
                <p className="wb-subtitle">{VIEW_META[activeView].subtitle}</p>
              </div>
              {view==='workbench' && !guideOpen && !showSetup && (
                <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm" onClick={()=>setShowSetup(true)}>Set up Workbench</button>
              )}
              {guideOpen ? (
                <button
                  type="button"
                  className="wb-btn wb-btn-secondary wb-btn-sm"
                  onClick={() => navigate(view)}
                >
                  <ArrowLeft size={14} />
                  <span>Return to {VIEW_META[view].title}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost wb-btn-sm"
                  onClick={() => {
                    setGuideTopic(screenTopics[view]);
                    navigate('guide');
                  }}
                >
                  <Question size={15} />
                  <span>Help for this screen</span>
                </button>
              )}
            </header>

            {guideOpen && (
              <UserGuide
                topicId={guideTopic}
                onTopic={setGuideTopic}
                onScreen={(s) => navigate(s)}
              />
            )}

            <div
              className="wb-view-content"
              hidden={guideOpen}
              style={guideOpen ? undefined : { display: 'flex', flexDirection: 'column', flex: 1 }}
            >
              {view === 'workbench' && <WorkbenchView
                initialVision={openedTask?.vision}
                initialBinding={openedTask?.id.startsWith('gguf:') ? openedTask.binding : undefined}
                onJobsChanged={refreshStatus}
                setupPanel={showSetup && <SetupPanel onTaskSetup={()=>navigate('models','setup')} onScreen={navigate} onTopic={id=>navigate('guide',id)}
                  onDismiss={()=>{localStorage.setItem('wb-setup-dismissed','yes');setShowSetup(false)}}/>}
              />}
              {view === 'runs' && <RunsView waitingIds={status?.waitingIds} />}
              {view === 'decisions' && <DecisionsView initialBinding={openedTask?.id.includes('decision-4b')?openedTask.binding:undefined}/>}
              {view === 'media' && <MediaView initialTool={openedTask?.id} initialBinding={openedTask?.binding}/>}
              {view === 'workflows' && <WorkflowsView />}
              {view === 'models' && <ModelsView startInSetup={openTaskSetup} onReady={openTask}/>}
              {view === 'knowledge' && <KnowledgeView />}
              {view === 'evaluations' && <EvaluationsView />}
              {view === 'connections' && <ConnectionsView onChanged={refreshStatus} />}
              {view === 'settings' && <SettingsView />}
            </div>
          </div>
        </main>
      </div>

      {queueOpen && (
        <dialog
          ref={queueDialog}
          aria-label="Run activity"
          className="wb-dialog"
          onClose={(event) => {
            if (event.target === event.currentTarget) setQueueOpen(false);
          }}
          {...({ closedby: 'any' } as Record<string, string>)}
        >
          <header className="wb-dialog-head">
            <div className="wb-row" style={{ gap: 8 }}>
              <Queue size={17} />
              <h2>Run activity</h2>
            </div>
            <button
              autoFocus
              type="button"
              className="wb-btn wb-btn-ghost wb-btn-xs"
              onClick={() => queueDialog.current?.close()}
            >
              <X size={14} weight="bold" />
              <span>Close</span>
            </button>
          </header>
          <div className="wb-dialog-body">
            <RunsView initial="queue" waitingIds={status?.waitingIds} />
          </div>
        </dialog>
      )}

      {paletteOpen && (
        <CommandPalette
          onGo={navigate}
          onClose={() => setPaletteOpen(false)}
          onQueue={() => {
            setPaletteOpen(false);
            setQueueOpen(true);
          }}
          onToggleTheme={() => {
            toggleQuick();
            setPaletteOpen(false);
          }}
          onInspect={async () => {
            setPaletteOpen(false);
            try {
              await api('/runtimes/inspect', {});
              await refreshStatus();
              toast.push('Runtimes inspected', 'ok');
            } catch (e) {
              toast.push(errMsg(e), 'danger');
            }
          }}
          themeMode={themeMode}
        />
      )}
    </div>
  );
}

export default function App(): React.JSX.Element {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}

// ---- Persistent status telemetry bar ----
function StatusBar({
  status,
  error,
  onPause,
  onQueue,
}: {
  onQueue: () => void;
  status: Status | null;
  error: string | null;
  onPause: () => void;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const toast = useToast();

  async function togglePause(): Promise<void> {
    if (!status) return;
    setBusy(true);
    setMsg(null);
    try {
      if (status.paused) {
        await api('/scheduler/pause', { paused: false });
        toast.push('Scheduler admission resumed', 'ok');
      } else {
        await api('/scheduler/stop', {});
        toast.push('Stopped active work and paused admission');
      }
      onPause();
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const usedFraction =
    status && status.memoryBytes > 0
      ? Math.max(0, Math.min(1, 1 - status.availableBytes / status.memoryBytes))
      : 0;
  const busyJobs = (status?.active ?? 0) + (status?.queued ?? 0);

  return (
    <header className="wb-status" aria-label="Runtime status">
      {error ? (
        <span className="wb-status-chip wb-status-chip-bad" role="alert">
          Status unavailable: {error}
        </span>
      ) : !status ? (
        <span className="wb-muted">Connecting to local coordinator…</span>
      ) : (
        <>
          <div className="wb-status-group">
            <span className="wb-status-chip wb-status-chip-ok">
              <LockSimple size={12} weight="bold" />
              <span>Local inference</span>
            </span>
            <span
              className="wb-status-chip"
              title={status.diagnostic || 'Runtime health'}
            >
              <Cpu size={13} />
              <span>
                {status.runtime} · {status.arch}
              </span>
            </span>
            {status.paused && (
              <span className="wb-status-chip wb-status-chip-warn">
                <Pause size={12} weight="fill" />
                <span>Admission paused</span>
              </span>
            )}
          </div>

          <div className="wb-status-right">
            <button
              type="button"
              className={`wb-queue-btn${busyJobs > 0 ? ' is-busy' : ''}`}
              onClick={onQueue}
              aria-haspopup="dialog"
            >
              {status.active > 0 ? (
                <span className="wb-pulse-dot" aria-hidden="true" />
              ) : (
                <Queue size={13} />
              )}
              <span>
                Queue · {status.active} running · {status.queued} waiting
              </span>
            </button>

            <span
              className="wb-mem-meter"
              title={`Total ${fmtBytes(status.memoryBytes)}, available ${fmtBytes(status.availableBytes)} · Pressure: ${status.pressure}`}
            >
              <span className="wb-mem-bar" aria-hidden="true">
                <span
                  className="wb-mem-fill"
                  data-pressure={status.pressure.toLowerCase()}
                  style={{ width: `${Math.round(usedFraction * 100)}%` }}
                />
              </span>
              <span>
                {fmtBytes(status.availableBytes)} free / {fmtBytes(status.memoryBytes)}
              </span>
            </span>

            {status.pressure.toLowerCase() !== 'normal' && (
              <span className="wb-status-chip wb-status-chip-warn">
                Pressure: {status.pressure}
              </span>
            )}

            <button
              type="button"
              className={`wb-btn wb-btn-xs ${status.paused ? 'wb-btn-primary' : 'wb-btn-danger'}`}
              disabled={busy}
              onClick={() => void togglePause()}
              aria-pressed={status.paused}
            >
              {status.paused ? <Play size={12} weight="fill" /> : <StopCircle size={13} weight="fill" />}
              <span>{status.paused ? 'Resume' : 'Stop all'}</span>
            </button>
          </div>
        </>
      )}
      {msg && (
        <span className="wb-status-chip wb-status-chip-bad" role="alert">
          {msg}
        </span>
      )}
    </header>
  );
}

// ---- Spotlight Command Palette ----
interface PaletteEntry {
  key: string;
  group: 'Screens' | 'Quick actions' | 'User guide & manual';
  label: string;
  hint: string;
  keywords?: string;
  icon: React.ReactNode;
  run: () => void;
}

function CommandPalette({
  onGo,
  onClose,
  onQueue,
  onToggleTheme,
  onInspect,
  themeMode,
}: {
  onGo: (v: View, topic?: string) => void;
  onClose: () => void;
  onQueue: () => void;
  onToggleTheme: () => void;
  onInspect: () => void;
  themeMode: 'light' | 'dark';
}): React.JSX.Element {
  const [q, setQ] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useDialogLightDismiss(dialogRef, true, onClose);

  useEffect(() => {
    if (dialogRef.current && !dialogRef.current.open) {
      dialogRef.current.showModal();
    }
  }, []);

  const allEntries = useMemo<PaletteEntry[]>(() => {
    const screens: PaletteEntry[] = NAV.map((n) => ({
      key: `nav-${n.id}`,
      group: 'Screens',
      label: n.label,
      hint: n.hint,
      icon: n.icon,
      run: () => onGo(n.id),
    }));

    const actions: PaletteEntry[] = [
      {
        key: 'act-queue',
        group: 'Quick actions',
        label: 'Open active queue',
        hint: 'Inspect running and waiting jobs',
        icon: <Queue size={15} />,
        run: onQueue,
      },
      {
        key: 'act-inspect',
        group: 'Quick actions',
        label: 'Inspect local runtimes',
        hint: 'Refresh LM Studio, Draw Things, MLX, and llama.cpp',
        icon: <ArrowsClockwise size={15} />,
        run: onInspect,
      },
      {
        key: 'act-theme',
        group: 'Quick actions',
        label: themeMode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        hint: 'Override current color appearance',
        icon: themeMode === 'dark' ? <Sun size={15} /> : <Moon size={15} />,
        run: onToggleTheme,
      },
    ];

    const manualEntries: PaletteEntry[] = guideTopics.map((t) => ({
      key: `guide-${t.id}`,
      group: 'User guide & manual',
      label: t.title,
      hint: t.group,
      keywords: 'manual guide help docs',
      icon: <BookOpen size={15} />,
      run: () => onGo('guide', t.id),
    }));

    return [...screens, ...actions, ...manualEntries];
  }, [onGo, onQueue, onInspect, onToggleTheme, themeMode]);

  const hits = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) {
      // Show all screens + quick actions + first 4 manual highlights when empty
      return [
        ...allEntries.filter((e) => e.group !== 'User guide & manual'),
        ...allEntries.filter((e) => e.group === 'User guide & manual').slice(0, 4),
      ];
    }
    return allEntries.filter((e) =>
      `${e.label} ${e.hint} ${e.group} ${e.keywords ?? ''}`.toLowerCase().includes(needle),
    );
  }, [allEntries, q]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [q]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => (hits.length ? (i + 1) % hits.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) => (hits.length ? (i - 1 + hits.length) % hits.length : 0));
    } else if (e.key === 'Enter' && hits[selectedIdx]) {
      e.preventDefault();
      hits[selectedIdx].run();
    }
  }

  const groups: PaletteEntry['group'][] = ['Screens', 'Quick actions', 'User guide & manual'];

  return (
    <dialog
      ref={dialogRef}
      className="wb-dialog wb-palette"
      aria-label="Commands"
      onClose={onClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="wb-palette-input-row">
        <MagnifyingGlass size={16} style={{ color: 'var(--ink-3)', flex: 'none' }} aria-hidden="true" />
        <input
          autoFocus
          className="wb-palette-input"
          aria-label="Search commands"
          placeholder="Jump to screen, action, or manual topic…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <kbd className="wb-kbd">Esc</kbd>
      </div>

      <ul className="wb-palette-list" role="listbox" aria-label="Command results">
        {hits.length === 0 ? (
          <li style={{ padding: '24px 12px', textAlign: 'center', color: 'var(--ink-3)', fontSize: 13 }}>
            No matching screens, actions, or guide topics.
          </li>
        ) : (
          groups.map((grp) => {
            const groupHits = hits.filter((h) => h.group === grp);
            if (!groupHits.length) return null;
            return (
              <React.Fragment key={grp}>
                <li className="wb-palette-group" role="presentation">
                  {grp}
                </li>
                {groupHits.map((entry) => {
                  const flatIdx = hits.indexOf(entry);
                  const isSelected = flatIdx === selectedIdx;
                  return (
                    <li key={entry.key} role="option" aria-selected={isSelected}>
                      <button
                        type="button"
                        className={`wb-palette-item${isSelected ? ' selected' : ''}`}
                        onMouseEnter={() => setSelectedIdx(flatIdx)}
                        onClick={entry.run}
                      >
                        <span style={{ color: isSelected ? 'var(--accent)' : 'var(--ink-2)', display: 'inline-flex' }}>
                          {entry.icon}
                        </span>
                        <span>{entry.label}</span>
                        <span className="wb-palette-hint">{entry.hint}</span>
                      </button>
                    </li>
                  );
                })}
              </React.Fragment>
            );
          })
        )}
      </ul>

      <div className="wb-palette-foot">
        <span><kbd className="wb-kbd">↑</kbd> <kbd className="wb-kbd">↓</kbd> Navigate</span>
        <span><kbd className="wb-kbd">↵</kbd> Open</span>
        <span><kbd className="wb-kbd">Alt+1…0</kbd> Switch screen</span>
      </div>
    </dialog>
  );
}
