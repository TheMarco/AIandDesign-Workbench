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
  SlidersHorizontal,
  Sparkle,
  StopCircle,
  Sun,
  Wrench,
  X,
} from '@phosphor-icons/react';
import { api } from './api';
import {
  useDialogLightDismiss,
  useTheme,
  useWorkspaceMode,
  WorkspaceModeProvider,
} from './theme';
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
  standardLabel?: string;
  hint: string;
  group: 'Workspace' | 'Lab' | 'System';
  powerOnly?: boolean;
  icon: React.ReactNode;
}

const NAV: NavEntry[] = [
  {
    id: 'workbench',
    label: 'Workbench',
    standardLabel: 'Chat',
    hint: 'Conversations, images, and code',
    group: 'Workspace',
    icon: <ChatTeardropText size={16} weight="regular" />,
  },
  {
    id: 'media',
    label: 'Media',
    standardLabel: 'Create',
    hint: 'Images, video, voice, and audio',
    group: 'Workspace',
    icon: <Images size={16} weight="regular" />,
  },
  {
    id: 'knowledge',
    label: 'Knowledge',
    standardLabel: 'Folders',
    hint: 'Indexed local folders and search',
    group: 'Workspace',
    icon: <BookBookmark size={16} weight="regular" />,
  },
  {
    id: 'models',
    label: 'Models',
    standardLabel: 'Models',
    hint: 'Install, inspect, and manage local AI',
    group: 'Workspace',
    icon: <Cube size={16} weight="regular" />,
  },
  {
    id: 'runs',
    label: 'Runs',
    standardLabel: 'Activity',
    hint: 'Active jobs, queue, and history',
    group: 'Workspace',
    icon: <ClockCounterClockwise size={16} weight="regular" />,
  },
  {
    id: 'decisions',
    label: 'Decisions',
    hint: 'Rubrics and distributions',
    group: 'Lab',
    powerOnly: true,
    icon: <Scales size={16} weight="regular" />,
  },
  {
    id: 'workflows',
    label: 'Workflows',
    hint: 'Ordered multi-stage pipeline',
    group: 'Lab',
    powerOnly: true,
    icon: <FlowArrow size={16} weight="regular" />,
  },
  {
    id: 'evaluations',
    label: 'Evaluations',
    hint: 'Comparisons, benchmarks, calibration',
    group: 'Lab',
    powerOnly: true,
    icon: <ChartBar size={16} weight="regular" />,
  },
  {
    id: 'connections',
    label: 'Connections',
    hint: 'Runtimes, profiles, recipes, Codex',
    group: 'Lab',
    powerOnly: true,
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
    hint: 'Offline manual and task recipes',
    group: 'System',
    icon: <BookOpen size={16} weight="regular" />,
  },
];

const VIEW_META: Record<View, { title: string; standardTitle?: string; subtitle: string }> = {
  workbench: {
    title: 'Workbench',
    standardTitle: 'Chat',
    subtitle: 'Local conversations, vision analysis, and isolated repository tasks',
  },
  runs: {
    title: 'Runs',
    standardTitle: 'Activity',
    subtitle: 'Active work, completed outputs, and saved history on this Mac',
  },
  decisions: {
    title: 'Decision Lab',
    subtitle: 'Structured classification, candidate scoring, and deterministic rules',
  },
  media: {
    title: 'Media',
    standardTitle: 'Create',
    subtitle: 'Choose a task to start creating or set up the tools it needs',
  },
  workflows: {
    title: 'Workflows',
    subtitle: 'Compose multi-stage pipelines across local text, decision, and voice engines',
  },
  models: {
    title: 'Models',
    standardTitle: 'Models & Engines',
    subtitle: 'Browse the catalog, set up tasks, inspect installed models, and manage runtimes',
  },
  knowledge: {
    title: 'Knowledge',
    standardTitle: 'Folders',
    subtitle: 'Search your local folders and ask grounded questions with file citations',
  },
  evaluations: {
    title: 'Evaluations',
    subtitle: 'Side-by-side model comparisons, blind reviews, benchmarks, and calibration',
  },
  connections: {
    title: 'Connections',
    subtitle: 'Local runtime health, llama.cpp profiles, installed recipes, and Codex client',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Personalize appearance, interface mode, memory, storage, and backups',
  },
  guide: {
    title: 'User guide',
    subtitle: 'Bundled offline manual and task recipes for this Mac',
  },
};

function AppShell(): React.JSX.Element {
  const [view, setView] = useState<StudioScreen>('workbench');
  const [openTaskSetup, setOpenTaskSetup] = useState<string | null>(null);
  const [openedTask, setOpenedTask] = useState<{
    screen: 'workbench' | 'decisions' | 'media';
    id: string;
    binding?: string;
    vision?: boolean;
  }>();
  const [guideOpen, setGuideOpen] = useState(false);
  const [showSetup, setShowSetup] = useState(
    () => localStorage.getItem('wb-setup-dismissed') !== 'yes',
  );
  const [queueOpen, setQueueOpen] = useState(false);
  const [guideTopic, setGuideTopic] = useState<string>(screenTopics.workbench);
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const queueDialog = useRef<HTMLDialogElement>(null);
  const theme = useTheme();
  const { resolved: themeMode, toggleQuick } = theme;
  const { isPower, toggleMode } = useWorkspaceMode();
  const toast = useToast();

  useDialogLightDismiss(queueDialog, queueOpen);

  useEffect(() => {
    if (queueOpen && queueDialog.current && !queueDialog.current.open) {
      queueDialog.current.showModal();
    }
  }, [queueOpen]);

  const activeView: View = guideOpen ? 'guide' : view;

  const navigate = useCallback((next: View, topic?: string, taskId = '') => {
    setOpenTaskSetup(next === 'models' && topic === 'setup' ? taskId : null);
    setGuideOpen(next === 'guide');
    if (next === 'guide' && topic) setGuideTopic(topic);
    if (next !== 'guide') {
      setView(next);
      setOpenedTask(current => current?.screen === next ? current : undefined);
    }
    setPaletteOpen(false);
  }, []);

  const openTask = useCallback(
    (id: string, binding?: string, vision?: boolean) => {
      const screen = id.startsWith('gguf:') || id === 'text.mlx-lm'
        ? id.includes('decision-4b') ? 'decisions' : 'workbench'
        : 'media';
      navigate(screen);
      setOpenedTask({ screen, id, binding, vision });
    },
    [navigate],
  );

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

  const visibleNav = useMemo(
    () => NAV.filter((n) => isPower || !n.powerOnly),
    [isPower],
  );

  // Global keyboard: Alt+1..0 switches visible views, Cmd/Ctrl+K toggles command palette.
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
        if (visibleNav[i]) navigate(visibleNav[i].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, visibleNav]);

  const activeCount = (status?.active ?? 0) + (status?.queued ?? 0);
  const navGroups: NavEntry['group'][] = isPower
    ? ['Workspace', 'Lab', 'System']
    : ['Workspace', 'System'];

  // In Standard mode on Chat (workbench), omit the bulky outer page heading so the
  // chat canvas opens cleanly right at the top like a calm desktop chat app.
  const isCalmChat = !isPower && view === 'workbench' && !guideOpen;
  const pageTitle = isPower
    ? VIEW_META[activeView].title
    : (VIEW_META[activeView].standardTitle ?? VIEW_META[activeView].title);

  return (
    <div className="wb-root">
      <a className="wb-skip" href="#wb-main">
        Skip to content
      </a>

      <aside className="wb-nav" aria-label="Primary">
        <div className="wb-brand">
          <BrandMark size={40} />
          <div className="wb-brand-text">
            <span className="wb-brand-name">Local AI Workbench</span>
            <span className="wb-brand-sub">{isPower ? 'Power workspace' : 'Private local AI'}</span>
          </div>
        </div>

        <nav className="wb-nav-groups" aria-label="Workspace sections">
          {navGroups.map((group) => {
            const items = visibleNav.filter((n) => n.group === group);
            if (!items.length) return null;
            return (
              <div key={group}>
                {isPower && <div className="wb-nav-group-label">{group}</div>}
                {!isPower && group === 'System' && (
                  <div
                    style={{
                      height: 1,
                      background: 'var(--border)',
                      margin: '4px 8px 10px',
                    }}
                    aria-hidden="true"
                  />
                )}
                <ul>
                  {items.map((n) => {
                    const idx = visibleNav.findIndex((item) => item.id === n.id);
                    const isCurrent = activeView === n.id;
                    const displayLabel = isPower ? n.label : (n.standardLabel ?? n.label);
                    return (
                      <li key={n.id}>
                        <button
                          type="button"
                          aria-label={displayLabel}
                          aria-current={isCurrent ? 'page' : undefined}
                          className={`wb-nav-item${isCurrent ? ' active' : ''}`}
                          onClick={() => navigate(n.id)}
                          title={`${displayLabel} — ${n.hint}${idx < 10 ? ` (Alt+${(idx + 1) % 10})` : ''}`}
                        >
                          {n.icon}
                          <span>{displayLabel}</span>
                          {n.id === 'runs' && activeCount > 0 && (
                            <span className="wb-nav-badge">{activeCount}</span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>

        <div className="wb-navfoot">
          <button
            type="button"
            className={`wb-status-pill${
              statusError
                ? ' is-bad'
                : status?.paused
                  ? ' is-warn'
                  : activeCount > 0
                    ? ' is-busy'
                    : ''
            }`}
            onClick={() => setQueueOpen(true)}
            aria-haspopup="dialog"
            title="Inspect local system status, memory, and queue"
          >
            {statusError ? (
              <span
                className="wb-local-dot"
                style={{ background: 'var(--danger)', boxShadow: '0 0 0 3px var(--danger-soft)' }}
                aria-hidden="true"
              />
            ) : activeCount > 0 ? (
              <span className="wb-pulse-dot" aria-hidden="true" />
            ) : (
              <span
                className="wb-local-dot"
                style={
                  status?.paused
                    ? { background: 'var(--warn)', boxShadow: '0 0 0 3px var(--warn-soft)' }
                    : undefined
                }
                aria-hidden="true"
              />
            )}
            <span>
              {statusError
                ? 'Offline'
                : !status
                  ? 'Connecting…'
                  : status.paused
                    ? 'Paused'
                    : activeCount > 0
                      ? `${status.active} running${status.queued ? ` · ${status.queued} queued` : ''}`
                      : 'Ready · Local'}
            </span>
            {status && !statusError && activeCount === 0 && !status.paused && (
              <span className="wb-status-pill-meta">{fmtBytes(status.availableBytes)}</span>
            )}
          </button>

          <button
            type="button"
            className="wb-cmd-trigger"
            onClick={() => setPaletteOpen(true)}
            aria-label="Command palette"
            title="Command palette (⌘K)"
          >
            <Command size={17} />
            <span>Jump to…</span>
            <kbd className="wb-kbd">⌘K</kbd>
          </button>

          <div className="wb-navfoot-row">
            <button
              type="button"
              className="wb-mode-toggle"
              aria-pressed={isPower}
              aria-label="Power tools"
              onClick={() => {
                toggleMode();
                toast.push(
                  isPower
                    ? 'Switched to Standard mode (calm workspace)'
                    : 'Power User mode enabled — Lab tools & telemetry visible',
                  'ok',
                );
              }}
              title={
                isPower
                  ? 'Switch to Standard calm interface'
                  : 'Show Lab tools, telemetry bar, and advanced routing controls'
              }
            >
              <SlidersHorizontal size={17} />
              <span>{isPower ? 'Power tools on' : 'Power tools'}</span>
            </button>
            <button
              type="button"
              className="wb-theme-icon-btn"
              onClick={toggleQuick}
              aria-label={themeMode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={themeMode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {themeMode === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
            </button>
          </div>
        </div>
      </aside>

      <div className={view === 'workbench' && !guideOpen ? 'wb-body wb-chat-layout' : 'wb-body'}>
        {isPower ? (
          <StatusBar
            status={status}
            error={statusError}
            onPause={refreshStatus}
            onQueue={() => setQueueOpen(true)}
          />
        ) : (
          <QuietActivityBanner
            status={status}
            error={statusError}
            onPause={refreshStatus}
            onQueue={() => setQueueOpen(true)}
          />
        )}

        <main id="wb-main" className="wb-main" tabIndex={-1}>
          <div className="wb-main-inner">
            {!isCalmChat && (
              <header className="wb-page-heading">
                <div className="wb-page-heading-text">
                  <h1 className="wb-title">{pageTitle}</h1>
                  <p className="wb-subtitle">{VIEW_META[activeView].subtitle}</p>
                </div>
                <div className="wb-row">
                  {view === 'workbench' && !guideOpen && !showSetup && (
                    <button
                      type="button"
                      className="wb-btn wb-btn-secondary wb-btn-sm"
                      onClick={() => setShowSetup(true)}
                    >
                      Set up Workbench
                    </button>
                  )}
                  {guideOpen ? (
                    <button
                      type="button"
                      className="wb-btn wb-btn-secondary wb-btn-sm"
                      onClick={() => navigate(view)}
                    >
                      <ArrowLeft size={14} />
                      <span>Return to {isPower ? VIEW_META[view].title : (VIEW_META[view].standardTitle ?? VIEW_META[view].title)}</span>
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
                </div>
              </header>
            )}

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
              {view === 'workbench' && (
                <WorkbenchView
                  initialVision={openedTask?.vision}
                  initialBinding={openedTask?.binding}
                  onJobsChanged={refreshStatus}
                  onOpenHelp={() => {
                    setGuideTopic(screenTopics.workbench);
                    navigate('guide');
                  }}
                  onOpenSetup={!showSetup ? () => setShowSetup(true) : undefined}
                  setupPanel={
                    showSetup && (
                      <SetupPanel
                        onSpeech={() => openTask('audio.speech','speech:macos')}
                        onTaskSetup={preset => navigate('models', 'setup', preset)}
                        onScreen={navigate}
                        onTopic={(id) => navigate('guide', id)}
                        onDismiss={() => {
                          localStorage.setItem('wb-setup-dismissed', 'yes');
                          setShowSetup(false);
                        }}
                      />
                    )
                  }
                />
              )}
              {view === 'runs' && <RunsView waitingIds={status?.waitingIds} />}
              {view === 'decisions' && (
                <DecisionsView initialBinding={openedTask?.binding} />
              )}
              {view === 'media' && (
                <MediaView key={openedTask?.id} onSetup={id=>navigate('models','setup',id)}
                  onChat={()=>navigate('workbench')} initialTool={openedTask?.id} initialBinding={openedTask?.binding} />
              )}
              {view === 'workflows' && <WorkflowsView />}
              {view === 'models' && (
                <ModelsView
                  startInSetup={openTaskSetup}
                  onReady={openTask}
                  onStatusChanged={refreshStatus}
                />
              )}
              {view === 'knowledge' && <KnowledgeView />}
              {view === 'evaluations' && <EvaluationsView />}
              {view === 'connections' && <ConnectionsView onChanged={refreshStatus} onTask={id => navigate('models', 'setup', id)} />}
              {view === 'settings' && <SettingsView theme={theme} />}
            </div>
          </div>
        </main>
      </div>

      {queueOpen && (
        <dialog
          ref={queueDialog}
          aria-label="System status and activity"
          className="wb-dialog"
          onClose={(event) => {
            if (event.target === event.currentTarget) setQueueOpen(false);
          }}
          {...({ closedby: 'any' } as Record<string, string>)}
        >
          <header className="wb-dialog-head">
            <div className="wb-row" style={{ gap: 8 }}>
              <Queue size={17} />
              <h2>System &amp; activity</h2>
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
            <SystemStatusSheet status={status} error={statusError} onPause={refreshStatus} />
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
          onToggleMode={() => {
            toggleMode();
            setPaletteOpen(false);
          }}
          onSetup={() => {
            setShowSetup(true);
            navigate('workbench');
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
          isPower={isPower}
        />
      )}
    </div>
  );
}

export default function App(): React.JSX.Element {
  return (
    <WorkspaceModeProvider>
      <ToastProvider>
        <AppShell />
      </ToastProvider>
    </WorkspaceModeProvider>
  );
}

// ---- Quiet Banner (Standard mode: only renders when offline, paused, or actively running) ----
function QuietActivityBanner({
  status,
  error,
  onPause,
  onQueue,
}: {
  status: Status | null;
  error: string | null;
  onPause: () => void;
  onQueue: () => void;
}): React.JSX.Element | null {
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const activeCount = (status?.active ?? 0) + (status?.queued ?? 0);
  if (!error && (!status || (!status.paused && activeCount === 0))) {
    return null;
  }

  async function togglePause(): Promise<void> {
    if (!status) return;
    setBusy(true);
    try {
      if (status.paused) {
        await api('/scheduler/pause', { paused: false });
        toast.push('Resumed local tasks', 'ok');
      } else {
        await api('/scheduler/stop', {});
        toast.push('Stopped active work');
      }
      onPause();
    } catch (e) {
      toast.push(errMsg(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`wb-quiet-banner${error ? ' is-bad' : status?.paused ? ' is-warn' : ''}`}
      role={error ? 'alert' : 'status'}
    >
      <div className="wb-row" style={{ gap: 8 }}>
        {!error && !status?.paused && <span className="wb-pulse-dot" aria-hidden="true" />}
        <span>
          {error
            ? `Local coordinator unavailable: ${error}`
            : status?.paused
              ? 'New tasks are paused.'
              : `${status?.active ?? 0} running${status?.queued ? ` · ${status.queued} waiting` : ''} locally`}
        </span>
      </div>
      {status && !error && (
        <div className="wb-row">
          <button type="button" className="wb-btn wb-btn-ghost wb-btn-xs" onClick={onQueue}>
            View activity
          </button>
          <button
            type="button"
            className={`wb-btn wb-btn-xs ${status.paused ? 'wb-btn-primary' : 'wb-btn-danger'}`}
            disabled={busy}
            onClick={() => void togglePause()}
          >
            {status.paused ? 'Resume' : 'Stop'}
          </button>
        </div>
      )}
    </div>
  );
}

// ---- System Status Sheet (inside the Status & Queue modal) ----
function SystemStatusSheet({
  status,
  error,
  onPause,
}: {
  status: Status | null;
  error: string | null;
  onPause: () => void;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function togglePause(): Promise<void> {
    if (!status) return;
    setBusy(true);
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
      toast.push(errMsg(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <div className="wb-alert wb-alert-danger" style={{ marginBottom: 14 }}>
        Status unavailable: {error}
      </div>
    );
  }
  if (!status) return <p className="wb-muted">Connecting to local coordinator…</p>;

  const usedFraction =
    status.memoryBytes > 0
      ? Math.max(0, Math.min(1, 1 - status.availableBytes / status.memoryBytes))
      : 0;

  return (
    <div className="wb-sys-summary">
      <div className="wb-sys-box">
        <span className="wb-sys-label">Local runtime</span>
        <span className="wb-sys-val">{status.runtime}</span>
        <span className="wb-muted wb-text-meta">
          On-device ({status.arch}) · No cloud calls
        </span>
      </div>
      <div className="wb-sys-box">
        <span className="wb-sys-label">Unified memory</span>
        <span className="wb-sys-val">
          {fmtBytes(status.availableBytes)} free / {fmtBytes(status.memoryBytes)}
        </span>
        <div className="wb-row" style={{ gap: 8, marginTop: 2 }}>
          <span className="wb-mem-bar" style={{ flex: 1 }} aria-hidden="true">
            <span
              className="wb-mem-fill"
              data-pressure={status.pressure.toLowerCase()}
              style={{ width: `${Math.round(usedFraction * 100)}%` }}
            />
          </span>
          <span className="wb-muted wb-text-meta">
            {status.pressure}
          </span>
        </div>
      </div>
      <div className="wb-sys-box" style={{ justifyContent: 'space-between' }}>
        <span className="wb-sys-label">Scheduler</span>
        <span className="wb-sys-val">
          {status.paused ? 'Admission paused' : `${status.active} active · ${status.queued} queued`}
        </span>
        <div style={{ marginTop: 4 }}>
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
      </div>
    </div>
  );
}

// ---- Persistent status telemetry bar (Power User mode) ----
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
            <span className="wb-status-chip" title={status.diagnostic || 'Runtime health'}>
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
  onToggleMode,
  onSetup,
  onInspect,
  themeMode,
  isPower,
}: {
  onGo: (v: View, topic?: string) => void;
  onClose: () => void;
  onQueue: () => void;
  onToggleTheme: () => void;
  onToggleMode: () => void;
  onSetup: () => void;
  onInspect: () => void;
  themeMode: 'light' | 'dark';
  isPower: boolean;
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
      label: isPower ? n.label : (n.standardLabel ?? n.label),
      hint: n.hint,
      keywords: `${n.label} ${n.standardLabel ?? ''}`,
      icon: n.icon,
      run: () => onGo(n.id),
    }));

    const actions: PaletteEntry[] = [
      {
        key: 'act-mode',
        group: 'Quick actions',
        label: isPower ? 'Switch to Standard mode' : 'Enable Power User mode',
        hint: isPower
          ? 'Hide telemetry bar and Lab tools for a calmer workspace'
          : 'Reveal Decision Lab, Workflows, Evaluations, and live telemetry',
        keywords: 'power standard simple advanced expert mode',
        icon: isPower ? <Sparkle size={15} /> : <Wrench size={15} />,
        run: onToggleMode,
      },
      {
        key: 'act-queue',
        group: 'Quick actions',
        label: 'System status & active queue',
        hint: 'Inspect memory, runtime health, and running jobs',
        keywords: 'queue ram memory stop',
        icon: <Queue size={15} />,
        run: onQueue,
      },
      {
        key: 'act-setup',
        group: 'Quick actions',
        label: 'Set up Workbench',
        hint: 'Show first-run checklist and task setup',
        icon: <Sparkle size={15} />,
        run: onSetup,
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
        icon: themeMode === 'dark' ? <Sun size={19} /> : <Moon size={19} />,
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
  }, [onGo, onQueue, onInspect, onToggleTheme, onToggleMode, onSetup, themeMode, isPower]);

  const hits = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) {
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

  useEffect(() => {
    dialogRef.current?.querySelector('.wb-palette-item.selected')?.scrollIntoView({ block: 'nearest' });
  }, [selectedIdx, q]);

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
          role="combobox"
          aria-expanded="true"
          aria-controls="wb-commands"
          aria-activedescendant={hits[selectedIdx] ? `wb-command-${selectedIdx}` : undefined}
          placeholder="Jump to any screen, Lab tool, action, or guide…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <kbd className="wb-kbd">Esc</kbd>
      </div>

      <ul id="wb-commands" className="wb-palette-list" role="listbox" aria-label="Command results">
        {hits.length === 0 ? (
          <li
            style={{
              padding: '24px 12px',
              textAlign: 'center',
              color: 'var(--ink-3)',
              fontSize: 'var(--text-body)',
            }}
          >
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
                    <li key={entry.key} id={`wb-command-${flatIdx}`} role="option" aria-selected={isSelected}>
                      <button
                        type="button"
                        tabIndex={-1}
                        className={`wb-palette-item${isSelected ? ' selected' : ''}`}
                        onMouseMove={() => setSelectedIdx(flatIdx)}
                        onClick={entry.run}
                      >
                        <span
                          style={{
                            color: isSelected ? 'var(--accent)' : 'var(--ink-2)',
                            display: 'inline-flex',
                          }}
                        >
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
        <span>
          <kbd className="wb-kbd">↑</kbd> <kbd className="wb-kbd">↓</kbd> Navigate
        </span>
        <span>
          <kbd className="wb-kbd">↵</kbd> Open
        </span>
        <span>
          <kbd className="wb-kbd">Alt+1…0</kbd> Switch screen
        </span>
      </div>
    </dialog>
  );
}
