import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  CaretDown,
  ChatText,
  Code,
  Compass,
  Eye,
  FolderSimple,
  GitBranch,
  Image as ImageIcon,
  MagnifyingGlass,
  Paperclip,
  PaperPlaneTilt,
  PencilSimple,
  Plus,
  Question,
  SidebarSimple,
  SlidersHorizontal,
  SpeakerHigh,
  Stop,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import { api, assetUrl } from '../api';
import { useWorkspaceMode } from '../theme';
import {
  BrandMark,
  CopyButton,
  Empty,
  ErrorNote,
  MarkdownContent,
  ResultMeta,
  SkeletonList,
  useToast,
} from '../ui';
import { MediaOutput } from '../MediaOutput';
import { ProfilePicker, ReplyRouting } from '../ModelRouting';
import { modeLabels, type RouteDecision } from '../../../../packages/contracts/routing';
import { OutputLimitField, parseOutputLimit } from '../OutputLimitField';
import { DEFAULT_OUTPUT_TOKENS, type OutputLimit } from '../../../../packages/contracts/output-limit';
import { RunActivity } from '../RunActivity';
import {
  assetOf,
  basenameOf,
  errMsg,
  fmtRelative,
  friendlyModelName,
  isActive,
  pickAndUpload,
  sessionLabel,
  usePollJob,
  type AssetRec,
  type Job,
  type KnowledgeSource,
  type Model,
  type Profile,
  type RoutePreview,
  type Session,
  type SessionDetail,
  type TaskBody,
} from '../types';

const STARTERS: {
  op: 'chat' | 'vision' | 'code';
  label: string;
  pillLabel: string;
  desc: string;
  prompt: string;
  icon: React.ReactNode;
}[] = [
  {
    op: 'chat',
    label: 'Chat & synthesize',
    pillLabel: 'Draft a checklist',
    desc: 'Draft checklists, reason through problems, or summarize local notes.',
    prompt:
      'Turn these notes into a clear, ordered checklist: ceramic cup, tissue paper, fragile label, customs form.',
    icon: <ChatText size={15} weight="duotone" />,
  },
  {
    op: 'vision',
    label: 'Inspect an image',
    pillLabel: 'Describe a photo',
    desc: 'Describe a photo, extract visible text, or check product details locally.',
    prompt:
      'Describe the main subject, materials, and lighting in this image in three concise bullet points.',
    icon: <Eye size={15} weight="duotone" />,
  },
  {
    op: 'code',
    label: 'Repository task',
    pillLabel: 'Explore a project folder',
    desc: 'Run a scoped coding task in an isolated Git worktree and review the patch.',
    prompt: 'Inspect this repository and summarize the entry points and test commands.',
    icon: <Code size={15} weight="duotone" />,
  },
];

export function WorkbenchView({
  onJobsChanged,
  initialBinding,
  initialVision,
  setupPanel,
  onOpenHelp,
  onOpenSetup,
}: {
  initialVision?: boolean;
  initialBinding?: string;
  onJobsChanged: () => void;
  setupPanel: React.ReactNode;
  onOpenHelp?: () => void;
  onOpenSetup?: () => void;
}): React.JSX.Element {
  const { isPower } = useWorkspaceMode();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [sessionFilter, setSessionFilter] = useState('');
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [op, setOp] = useState<'chat' | 'vision' | 'knowledge' | 'code'>(initialVision ? 'vision' : 'chat');
  const [profile, setProfile] = useState<Profile>('auto');
  const [model, setModel] = useState(initialBinding ?? '');
  const [defaultLimit, setDefaultLimit] = useState<OutputLimit>(DEFAULT_OUTPUT_TOKENS);
  const [limit, setLimit] = useState('default');
  const [savingLimit, setSavingLimit] = useState(false);
  const adjustable = op === 'chat' || op === 'vision';
  const selectedLimit = limit === 'default' ? defaultLimit : parseOutputLimit(limit);
  const [visionAsset, setVisionAsset] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [preview, setPreview] = useState<RoutePreview | null>(null);
  const previewVersion = useRef(0);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const sessionVersion = useRef(0);
  const [models, setModels] = useState<Model[] | null>(null);
  const [assets, setAssets] = useState<AssetRec[] | null>(null);
  const [sources, setSources] = useState<KnowledgeSource[] | null>(null);
  const [retryable, setRetryable] = useState(false);
  const [routingOpen, setRoutingOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(Boolean(initialVision));
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const sessionsTouched = useRef(false);

  const lastAttempt = useRef<{ fp: string; key: string } | null>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(false);
  // The coordinator runs turns in session order. Follow the oldest pending
  // turn, including when a user reopens a conversation with queued replies.
  const live = usePollJob(detail?.jobs.find(isActive)?.id ?? null);
  const toast = useToast();

  const loadSessions = useCallback(async () => {
    try {
      const next = await api<Session[]>('/sessions');
      setSessions(next);
      // Keep the canvas completely uncluttered when there are 0 sessions;
      // in Power mode open the rail automatically if sessions exist.
      if (!sessionsTouched.current && next.length > 0 && isPower && !window.matchMedia('(max-width: 900px)').matches) {
        setSessionsOpen(true);
      }
      setLoadError(null);
    } catch (e) {
      setLoadError(errMsg(e));
    }
  }, [isPower]);

  const loadOptions = useCallback(async () => {
    try {
      setModels(await api<Model[]>('/models'));
    } catch {
      /* free-text fallback */
    }
    try {
      setAssets(await api<AssetRec[]>('/assets'));
    } catch {
      /* stays null */
    }
    try {
      setSources(await api<KnowledgeSource[]>('/knowledge'));
    } catch {
      /* stays null */
    }
  }, []);

  useEffect(() => {
    let active = true;
    void api<{ maxOutputTokens: OutputLimit }>('/settings').then(s => {
      if (active && s.maxOutputTokens) setDefaultLimit(s.maxOutputTokens);
    }).catch(e => { if (active) setSubmitError(errMsg(e)); });
    return () => { active = false; };
  }, []);

  async function saveLimit(): Promise<void> {
    if (!selectedLimit || savingLimit) return;
    setSavingLimit(true);
    try {
      const saved = await api<{ maxOutputTokens: OutputLimit }>('/settings/output-limit', { maxOutputTokens: selectedLimit });
      setDefaultLimit(saved.maxOutputTokens);
      setLimit(current => current === limit ? 'default' : current);
      toast.push('Default output limit saved', 'ok');
    } catch (e) {
      setSubmitError(errMsg(e));
    } finally {
      setSavingLimit(false);
    }
  }

  useEffect(() => {
    void loadSessions();
    void loadOptions();
  }, [loadSessions, loadOptions]);

  useEffect(() => {
    if (!live || isActive(live)) return;
    setDetail(current => current?.id === live.sessionId
      ? { ...current, jobs: current.jobs.map(job => job.id === live.id ? live : job) }
      : current);
    void loadSessions();
    onJobsChanged();
  }, [live, loadSessions, onJobsChanged]);

  const scrollToLatest = useCallback(() => {
    const viewport = viewportRef.current;
    if (viewport && followLatest.current) viewport.scrollTop = viewport.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    if (!viewportRef.current || !threadRef.current) return;
    const observer = new ResizeObserver(scrollToLatest);
    observer.observe(viewportRef.current);
    observer.observe(threadRef.current);
    return () => observer.disconnect();
  }, [scrollToLatest]);

  useLayoutEffect(scrollToLatest, [detail, live, scrollToLatest]);

  const setupVisible = Boolean(setupPanel);
  useLayoutEffect(() => {
    if (setupVisible && viewportRef.current) {
      followLatest.current = false;
      viewportRef.current.scrollTop = 0;
    }
  }, [setupVisible]);

  useEffect(() => {
    previewVersion.current++;
    setPreview(null);
  }, [detail, op, prompt, model, profile, sourceId, visionAsset, selectedLimit]);

  // One owner for submission, synthesis and playback. A late response from an
  // earlier turn must never start audio or stop a newer turn.
  type Speech = { jobId?: string; audio?: HTMLAudioElement; url?: string };
  const speechRef = useRef<Speech | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  function cancelSynthesis(id: string): void {
    void api(`/jobs/${id}/cancel`, {}).catch(() => {});
  }

  function stopSpeaking(): void {
    const speech = speechRef.current;
    speechRef.current = null;
    if (speech?.jobId) cancelSynthesis(speech.jobId);
    const el = speech?.audio;
    if (el) {
      el.onended = el.onerror = null;
      el.pause();
      el.removeAttribute('src');
    }
    if (speech?.url) URL.revokeObjectURL(speech.url);
    setSpeakingId(null);
  }

  useEffect(() => {
    const onDev = (): void => stopSpeaking();
    navigator.mediaDevices?.addEventListener('devicechange', onDev);
    return () => {
      navigator.mediaDevices?.removeEventListener('devicechange', onDev);
      stopSpeaking();
    };
  }, []);

  async function openSession(id: string): Promise<void> {
    const version = ++sessionVersion.current;
    stopSpeaking();
    try {
      const session = await api<SessionDetail>(`/sessions/${id}`);
      if (version !== sessionVersion.current) return;
      followLatest.current = true;
      setDetail(session);
      setLimit('default');
      setSubmitError(null);
    } catch (e) {
      if (version === sessionVersion.current) setSubmitError(errMsg(e));
    }
  }

  function newChat(): void {
    sessionVersion.current++;
    stopSpeaking();
    followLatest.current = false;
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
    setDetail(null);
    setLimit('default');
    lastAttempt.current = null;
    clearAttachment();
    setPrompt('');
    setPreview(null);
    setSubmitError(null);
    setRetryable(false);
    promptRef.current?.focus();
  }

  async function branchFrom(sessionId: string, throughJob: string): Promise<void> {
    const version = ++sessionVersion.current;
    stopSpeaking();
    setSubmitError(null);
    try {
      const s = await api<{ id: string; title: string; updated: string }>(
        `/sessions/${sessionId}/branch`,
        { throughJob },
      );
      await loadSessions();
      const session = await api<SessionDetail>(`/sessions/${s.id}`);
      if (version !== sessionVersion.current) return;
      followLatest.current = true;
      setDetail(session);
      toast.push('Branched into a new session', 'ok');
    } catch (e) {
      if (version === sessionVersion.current) setSubmitError(errMsg(e));
    }
  }

  async function regenerate(sessionId: string, id: string, model: string, idempotencyKey: string) {
    const version = ++sessionVersion.current;
    stopSpeaking();
    const job = await api<Job>('/jobs/' + id + '/regenerate', { sessionId, model, idempotencyKey });
    onJobsChanged();
    void loadSessions();
    if (version !== sessionVersion.current) return;
    await openSession(job.sessionId);
  }

  function buildTask(): TaskBody | null {
    const p = prompt.trim();
    if (!p) {
      setSubmitError('Enter a message before sending.');
      return null;
    }
    if (op === 'vision' && !visionAsset) {
      setSubmitError('Choose or upload an image to ask about it.');
      return null;
    }
    if ((op === 'code' || op === 'knowledge') && !sourceId) {
      setSubmitError(op === 'code' ? 'Choose a Git repository root for this code task.' : 'Choose a folder to search.');
      return null;
    }
    if (adjustable && !selectedLimit) {
      setRoutingOpen(true);
      setSubmitError('Enter a positive whole number for Max output tokens.');
      return null;
    }
    const fields = {
      profile,
      model: model || undefined,
      sessionId: detail?.id,
      ...(op === 'vision' ? { assets: [visionAsset] } : {}),
      options: adjustable ? (limit === 'default' ? {} : { maxTokens: selectedLimit }) : { sourceId },
    };
    const fp = JSON.stringify({ op, p, ...fields });
    const prev = lastAttempt.current;
    const idempotencyKey = prev && prev.fp === fp ? prev.key : crypto.randomUUID();
    lastAttempt.current = { fp, key: idempotencyKey };
    return { idempotencyKey, operation: op, prompt: p, assets: [], ...fields };
  }

  async function doPreview(): Promise<void> {
    const body = buildTask();
    if (!body) return;
    const version = previewVersion.current;
    setPreviewBusy(true);
    setSubmitError(null);
    try {
      const next = await api<RoutePreview>('/route/preview', body);
      if (version !== previewVersion.current) return;
      setPreview(next);
      setRoutingOpen(true);
    } catch (e) {
      if (version === previewVersion.current) setSubmitError(errMsg(e));
    } finally {
      setPreviewBusy(false);
    }
  }

  async function submit(): Promise<void> {
    if (submitBusy || !prompt.trim()) return;
    const body = buildTask();
    if (!body) return;
    const version = ++sessionVersion.current;
    stopSpeaking();
    setSubmitBusy(true);
    setSubmitError(null);
    setRetryable(false);
    try {
      const j = await api<Job>('/jobs', body);
      onJobsChanged();
      void loadSessions();
      if (version !== sessionVersion.current) return;
      lastAttempt.current = null;
      followLatest.current = true;
      setDetail(current => {
        if (current?.id !== j.sessionId) return { id: j.sessionId, title: j.prompt.slice(0, 80), jobs: [j] };
        if (current.jobs.some(job => job.id === j.id)) return current;
        return { ...current, jobs: [...current.jobs, j] };
      });
      setPrompt(current => current === prompt ? '' : current);
    } catch (e) {
      if (version !== sessionVersion.current) return;
      setSubmitError(errMsg(e));
      setRetryable(true);
    } finally {
      setSubmitBusy(false);
    }
  }

  async function cancel(id: string): Promise<void> {
    setSubmitError(null);
    try {
      await api(`/jobs/${id}/cancel`, {});
      toast.push('Stop requested');
    } catch (e) {
      setSubmitError(errMsg(e));
    }
  }

  async function speak(jobId: string): Promise<void> {
    stopSpeaking();
    const speech: Speech = {};
    speechRef.current = speech;
    setSpeakingId(jobId);
    setSubmitError(null);
    try {
      const started = await api<Job>(`/jobs/${jobId}/speak`, {
        idempotencyKey: crypto.randomUUID(),
      });
      if (speechRef.current !== speech) {
        cancelSynthesis(started.id);
        return;
      }
      speech.jobId = started.id;
      let asset: string | null = null;
      for (let i = 0; i < 60; i++) {
        if (speechRef.current !== speech) return;
        const j = await api<Job>(`/jobs/${started.id}`);
        if (speechRef.current !== speech) return;
        if (!isActive(j)) {
          speech.jobId = undefined;
          asset = (j.result as { assetId?: string } | null | undefined)?.assetId ?? null;
          if (!asset) throw new Error(j.error || 'No speech audio was produced.');
          break;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      if (!asset) throw new Error('Speech synthesis timed out.');
      const url = await assetUrl(asset);
      if (speechRef.current !== speech) {
        URL.revokeObjectURL(url);
        return;
      }
      speech.url = url;
      const el = new Audio(url);
      speech.audio = el;
      el.onended = () => { if (speechRef.current === speech) stopSpeaking(); };
      el.onerror = () => {
        if (speechRef.current !== speech) return;
        stopSpeaking();
        setSubmitError('Playback failed.');
      };
      await el.play();
    } catch (e) {
      if (speechRef.current !== speech) return;
      stopSpeaking();
      setSubmitError(errMsg(e));
    }
  }

  const filteredSessions = (sessions ?? []).filter((s) =>
    s.title.toLowerCase().includes(sessionFilter.trim().toLowerCase()),
  );
  const imageAssets = (assets ?? []).filter((a) => a.mime.startsWith('image/'));
  const availableModels = (models ?? []).filter((m) => m.available);
  const target = model ? availableModels.find(m => m.id === model) : preview?.chosen;
  const context = target?.instances?.[0]?.context ?? target?.maxContext ?? target?.context ?? undefined;
  const needsVision = op === 'vision' || (op === 'chat' && detail?.jobs.some(j => j.operation === 'vision' && j.state === 'completed'));
  const chatModels = availableModels.filter(m => m.operations.includes(needsVision ? 'vision' : adjustable ? 'chat' : 'decision'));
  const modelLabel = model ? target?.name ?? friendlyModelName(model) : profile === 'auto' ? 'Auto model' : modeLabels[profile];
  const selectedImage = imageAssets.find((a) => a.id === visionAsset);
  const selectedSource = (sources ?? []).find((s) => s.id === sourceId);

  function toggleSessions() {
    sessionsTouched.current = true;
    setSessionsOpen((v) => !v);
  }

  function clearAttachment() {
    setOp('chat');
    setVisionAsset('');
    setSourceId('');
    setAttachOpen(false);
  }

  return (
    <div className={`wb-studio${sessionsOpen ? '' : ' sessions-collapsed'}`}>
      {sessionsOpen && (
        <aside className="wb-sessions-pane" aria-label="Sessions">
          <div className="wb-sessions-head">
            <div className="wb-sessions-head-top">
              <span className="wb-section-title">
                Chats
                {sessions && <span className="wb-badge wb-tabular">{sessions.length}</span>}
              </span>
              <button
                type="button"
                className="wb-btn wb-btn-primary wb-btn-xs"
                onClick={newChat}
              >
                <Plus size={13} weight="bold" />
                <span>New chat</span>
              </button>
            </div>
            <div className="wb-search-wrap" style={{ minWidth: 0 }}>
              <MagnifyingGlass size={13} className="wb-search-icon" aria-hidden="true" />
              <input
                className="wb-input"
                style={{ paddingTop: 5, paddingBottom: 5, fontSize: 'var(--text-small)' }}
                type="search"
                aria-label="Filter sessions"
                placeholder="Search chats…"
                value={sessionFilter}
                onChange={(e) => setSessionFilter(e.target.value)}
              />
              {sessionFilter && (
                <button
                  type="button"
                  className="wb-search-clear"
                  aria-label="Clear session filter"
                  onClick={() => setSessionFilter('')}
                >
                  <X size={11} weight="bold" />
                </button>
              )}
            </div>
          </div>

          <div className="wb-sessions-scroll">
            <ErrorNote error={loadError} />
            {loadError && (
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-xs"
                onClick={() => void loadSessions()}
              >
                Retry
              </button>
            )}
            {!sessions ? (
              <SkeletonList count={3} />
            ) : filteredSessions.length === 0 ? (
              <Empty
                compact
                text={
                  sessionFilter
                    ? 'No chats match that search.'
                    : 'Your conversations will appear here.'
                }
              />
            ) : (
              filteredSessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`wb-session-btn${detail?.id === s.id ? ' active' : ''}`}
                  onClick={() => void openSession(s.id)}
                >
                  <span className="wb-session-title">{sessionLabel(s.title)}</span>
                  <time className="wb-session-time" dateTime={s.updated}>
                    {fmtRelative(s.updated)}
                  </time>
                </button>
              ))
            )}
          </div>
        </aside>
      )}

      <section className="wb-conversation" aria-label="Composer and conversation">
        <div className={isPower ? 'wb-workspace-pane' : `wb-chat-column${!detail && !setupVisible ? ' is-welcome' : ''}`}>
          <div className={isPower ? 'wb-thread-toolbar' : 'wb-chat-topbar'}>
            <div className="wb-row" style={{ minWidth: 0, flex: 1 }}>
              <button
                type="button"
                className="wb-btn wb-btn-ghost wb-btn-xs"
                aria-expanded={sessionsOpen}
                aria-label={sessionsOpen ? 'Hide chats' : 'Show chats'}
                onClick={toggleSessions}
              >
                <SidebarSimple size={15} />
                <span>
                  {sessionsOpen
                    ? 'Hide'
                    : `Chats${sessions && sessions.length > 0 ? ` (${sessions.length})` : ''}`}
                </span>
              </button>
              {detail && (
                <span className="wb-thread-title" title={sessionLabel(detail.title)}>
                  {sessionLabel(detail.title)}
                </span>
              )}
            </div>

            <div className="wb-row">
              {detail && !sessionsOpen && (
                <button
                  type="button"
                  className="wb-btn wb-btn-secondary wb-btn-xs"
                  onClick={newChat}
                >
                  <Plus size={13} weight="bold" />
                  <span>New chat</span>
                </button>
              )}
              {!isPower && onOpenSetup && (
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost wb-btn-xs"
                  onClick={onOpenSetup}
                >
                  <SlidersHorizontal size={16} />
                  <span>Setup</span>
                </button>
              )}
              {!isPower && onOpenHelp && (
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost wb-btn-xs"
                  onClick={onOpenHelp}
                  aria-label="Help for this screen"
                >
                  <Question size={15} />
                  <span>Help</span>
                </button>
              )}
            </div>
          </div>

          <div
            className="wb-thread-viewport"
            ref={viewportRef}
            role="region"
            aria-label="Conversation"
            tabIndex={0}
            onScroll={(event) => {
              const viewport = event.currentTarget;
              followLatest.current =
                viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 32;
            }}
          >
            <div className="wb-thread-stage" ref={threadRef}>
              {setupPanel}
              {!detail ? (
                isPower ? (
                  <div className="wb-welcome">
                    <div className="wb-welcome-head">
                      <h2 className="wb-welcome-title">What are you working on?</h2>
                      <p className="wb-welcome-sub">
                        Chat, inspect an image, or run a coding task in an isolated Git worktree.
                      </p>
                    </div>
                    <div className="wb-starter-grid">
                      {STARTERS.map((s) => (
                        <button
                          key={s.op}
                          type="button"
                          title={s.desc}
                          className="wb-starter-card"
                          onClick={() => {
                            setOp(s.op);
                            setPrompt(s.prompt);
                            promptRef.current?.focus();
                          }}
                        >
                          <span className="wb-starter-icon" aria-hidden="true">
                            {s.icon}
                          </span>
                          <span className="wb-starter-label">{s.label}</span>
                          <span className="wb-starter-desc">{s.desc}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="wb-chat-welcome">
                    <div className="wb-chat-welcome-head">
                      <BrandMark size={72} />
                      <h1 className="wb-chat-welcome-title">Ready when you are</h1>
                      <p className="wb-chat-welcome-sub">
                        Ask a question, attach an image, or explore a folder.<br />
                        Your conversations stay on this Mac.
                      </p>
                    </div>
                  </div>
                )
              ) : (
                <ol className="wb-turns">
                  {detail.jobs.map((saved, index) => {
                    const j = live?.id === saved.id ? live : saved;
                    const asset = assetOf(j);
                    const reply = j.result as { finish?: string; requestedMaxTokens?: OutputLimit; maxTokens?: number; routing?: RouteDecision } | null;
                    return (
                      <li key={j.id} className="wb-turn" aria-live={isActive(j) ? 'polite' : undefined}>
                        <div className="wb-turn-user">
                          {isPower && (
                            <div className="wb-turn-user-meta">
                              <span style={{ textTransform: 'capitalize' }}>{j.operation}</span>
                              <span>·</span>
                              <time dateTime={j.created}>{fmtRelative(j.created)}</time>
                            </div>
                          )}
                          <p className="wb-turn-user-text">{j.prompt}</p>
                        </div>

                        <article className={isPower ? 'wb-turn-assistant' : 'wb-turn-calm'}>
                          <div className={isPower ? 'wb-turn-head' : 'wb-turn-calm-head'}>
                            <div className="wb-turn-model">
                              <span>{reply?.routing?.name ?? friendlyModelName(j.model)}</span>
                              {(isPower || j.state !== 'completed') && (
                                <span
                                  className={`wb-badge ${
                                    j.state === 'completed'
                                      ? 'ok'
                                      : isActive(j)
                                        ? 'accent'
                                        : 'bad'
                                  }`}
                                >
                                  {j.state}
                                </span>
                              )}
                            </div>
                            {isPower && (
                              <span className="wb-muted wb-text-meta">
                                {j.phase}
                              </span>
                            )}
                          </div>

                          {isActive(j) && <RunActivity job={j} />}
                          {asset && <MediaOutput assetId={asset} />}
                          {j.output ? (
                            <div className="wb-output-prose">
                              <MarkdownContent text={j.output} />
                            </div>
                          ) : !isActive(j) && !j.error ? (
                            <p className="wb-muted" style={{ margin: 0 }}>
                              (no text output)
                            </p>
                          ) : null}
                          {!!j.output && reply?.maxTokens && (reply.finish === 'length' || reply.requestedMaxTokens !== reply.maxTokens) && (
                            <p className="wb-hint">
                              {reply.finish === 'length'
                                ? `The reply reached its ${reply.maxTokens.toLocaleString()}-token limit. Ask to continue or adjust Max output tokens in the model menu.`
                                : `The available context allowed up to ${reply.maxTokens.toLocaleString()} output tokens.`}
                            </p>
                          )}
                          {j.error && <ErrorNote error={j.error} />}
                          {['chat', 'vision'].includes(j.operation) && ['completed', 'failed'].includes(j.state) && (
                            <ReplyRouting job={j} decision={reply?.routing} models={availableModels}
                              needsVision={j.operation === 'vision' || reply?.routing?.category === 'vision' ||
                                detail.jobs.slice(0,index).some(prev => prev.state === 'completed' && prev.operation === 'vision')}
                              onRated={rated => setDetail(current => current && ({ ...current,
                                jobs: current.jobs.map(item => item.id === rated.id ? rated : item) }))}
                              onRegenerate={(model,key) => regenerate(detail.id,j.id,model,key)} />
                          )}

                          <div className={isPower ? 'wb-turn-actions' : 'wb-turn-calm-actions'}>
                            {isActive(j) && (
                              <button
                                type="button"
                                className="wb-btn wb-btn-danger wb-btn-xs"
                                onClick={() => void cancel(j.id)}
                              >
                                <Stop size={13} weight="fill" />
                                <span>Stop</span>
                              </button>
                            )}
                            {j.output && <CopyButton text={j.output} label="Copy" size="xs" />}
                            <button
                              type="button"
                              className="wb-btn wb-btn-ghost wb-btn-xs"
                              onClick={() => {
                                setPrompt(j.prompt);
                                promptRef.current?.focus();
                              }}
                            >
                              <PencilSimple size={13} />
                              <span>Edit</span>
                            </button>
                            {j.state === 'completed' && (
                              <button
                                type="button"
                                className="wb-btn wb-btn-ghost wb-btn-xs"
                                onClick={() => void branchFrom(detail.id, j.id)}
                              >
                                <GitBranch size={13} />
                                <span>Branch</span>
                              </button>
                            )}
                            {(j.operation === 'chat' || j.operation === 'vision') &&
                              j.output &&
                              !isActive(j) &&
                              (speakingId === j.id ? (
                                <button
                                  type="button"
                                  className="wb-btn wb-btn-danger wb-btn-xs"
                                  onClick={stopSpeaking}
                                >
                                  <Stop size={13} weight="fill" />
                                  <span>Stop speaking</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="wb-btn wb-btn-ghost wb-btn-xs"
                                  onClick={() => void speak(j.id)}
                                >
                                  <SpeakerHigh size={13} />
                                  <span>Read aloud</span>
                                </button>
                              ))}
                          </div>

                          {isPower && <ResultMeta result={j.result} />}
                        </article>
                      </li>
                    );
                  })}

                </ol>
              )}
            </div>
          </div>

          {/* Docked Studio Composer */}
          <div className="wb-composer">
            <div className="wb-composer-settings">
              {isPower && (
                <div className="wb-composer-top">
                  <div className="wb-segmented" role="group" aria-label="Task operation">
                    {(
                      [
                        ['chat', 'Chat', <ChatText size={13} key="c" />],
                        ['vision', 'Vision', <Eye size={13} key="v" />],
                        ['knowledge', 'Folder', <FolderSimple size={13} key="f" />],
                        ['code', 'Code', <Code size={13} key="k" />],
                      ] as const
                    ).map(([value, label, icon]) => (
                      <button
                        key={value}
                        type="button"
                        className={`wb-seg-btn${op === value ? ' active' : ''}`}
                        aria-pressed={op === value}
                        onClick={() => setOp(value)}
                      >
                        {icon}
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>

                  <div className="wb-row">
                    <ProfilePicker profile={profile} setProfile={setProfile} pinned={!!model} />

                    <button
                      type="button"
                      className={`wb-btn wb-btn-xs ${routingOpen || model ? 'wb-btn-secondary' : 'wb-btn-ghost'}`}
                      aria-expanded={routingOpen}
                      onClick={() => setRoutingOpen((v) => !v)}
                    >
                      <SlidersHorizontal size={13} />
                      <span className="wb-model-label">{model ? modelLabel : 'Model & routing'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Standard mode: removable attachment chips when image or folder is active */}
              {!isPower && op !== 'chat' && (
                <div className="wb-attach-row">
                  {op === 'vision' && (
                    <span className="wb-attach-chip">
                      <ImageIcon size={13} />
                      <span>{selectedImage ? selectedImage.name : 'Choose an image below'}</span>
                      <button
                        type="button"
                        aria-label="Remove image attachment"
                        onClick={clearAttachment}
                      >
                        <X size={11} weight="bold" />
                      </button>
                    </span>
                  )}
                  {(op === 'knowledge' || op === 'code') && (
                    <span className="wb-attach-chip">
                      {op === 'code' ? <Code size={13} /> : <FolderSimple size={13} />}
                      <span>
                        {op === 'code' ? 'Code task · ' : 'Read only · '}
                        {selectedSource ? basenameOf(selectedSource.path) : 'Choose a folder below'}
                      </span>
                      <button
                        type="button"
                        aria-label="Remove folder attachment"
                        onClick={clearAttachment}
                      >
                        <X size={11} weight="bold" />
                      </button>
                    </span>
                  )}
                </div>
              )}

              {/* Standard mode: compact inline attach picker tray */}
              {!isPower && attachOpen && op === 'chat' && (
                <div className="wb-composer-context">
                  <button
                    type="button"
                    className="wb-btn wb-btn-secondary wb-btn-xs"
                    onClick={() => setOp('vision')}
                  >
                    <ImageIcon size={13} />
                    <span>Attach image</span>
                  </button>
                  <button
                    type="button"
                    className="wb-btn wb-btn-secondary wb-btn-xs"
                    onClick={() => setOp('knowledge')}
                  >
                    <FolderSimple size={13} />
                    <span>Attach project folder</span>
                  </button>
                  <button
                    type="button"
                    className="wb-btn wb-btn-secondary wb-btn-xs"
                    onClick={() => setOp('code')}
                  >
                    <Code size={13} />
                    <span>Start code task</span>
                  </button>
                  <button
                    type="button"
                    className="wb-btn wb-btn-ghost wb-btn-xs"
                    style={{ marginLeft: 'auto' }}
                    aria-label="Close attachment options"
                    onClick={() => setAttachOpen(false)}
                  >
                    <X size={12} weight="bold" />
                  </button>
                </div>
              )}

              {op === 'vision' && (
                <div className="wb-composer-context">
                  <ImageIcon size={15} style={{ color: 'var(--accent)', flex: 'none' }} />
                  <select
                    className="wb-select"
                    style={{ flex: 1, minWidth: 180, padding: '5px 9px', fontSize: 'var(--text-small)' }}
                    value={visionAsset}
                    onChange={(e) => setVisionAsset(e.target.value)}
                    aria-label="Vision image asset"
                  >
                    <option value="">Choose an image…</option>
                    {imageAssets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="wb-btn wb-btn-secondary wb-btn-xs"
                    onClick={() =>
                      void pickAndUpload('image', setVisionAsset, setSubmitError, () => {
                        void loadOptions();
                        toast.push('Image uploaded', 'ok');
                      })
                    }
                  >
                    <UploadSimple size={13} />
                    <span>Upload image</span>
                  </button>
                </div>
              )}

              {(op === 'knowledge' || op === 'code') && (
                <div className="wb-composer-context">
                  {op === 'code' ? <Code size={15} /> : <FolderSimple size={15} />}
                  <select
                    className="wb-select"
                    style={{ flex: 1, minWidth: 200, padding: '5px 9px', fontSize: 'var(--text-small)' }}
                    value={sourceId}
                    onChange={(e) => setSourceId(e.target.value)}
                    aria-label={op === 'code' ? 'Code workspace source' : 'Folder to search'}
                  >
                    <option value="">{op === 'code' ? 'Choose a Git repository root…' : 'Choose an indexed folder…'}</option>
                    {(sources ?? []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {basenameOf(s.path)} — {s.path}
                      </option>
                    ))}
                  </select>
                  <span className="wb-hint">
                    {op === 'code' ? 'Edits a separate Git worktree and runs approved checks.' : 'Searches indexed files and cites matching passages.'}
                  </span>
                </div>
              )}

              {routingOpen && (
                <div className="wb-composer-context">
                  <label
                    className="wb-row"
                    style={{ flex: 1, minWidth: 200, gap: 8, fontSize: 'var(--text-small)' }}
                  >
                    <span style={{ color: 'var(--ink-2)', fontWeight: 550 }}>Model</span>
                    <select
                      className="wb-select"
                      style={{ flex: 1, padding: '5px 9px', fontSize: 'var(--text-small)' }}
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      aria-label="Pin model"
                    >
                      <option value="">Automatic selection</option>
                      {model && !chatModels.some(m => m.id === model) && (
                        <option value={model} disabled>{modelLabel} (incompatible)</option>
                      )}
                      {chatModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.runtime})
                        </option>
                      ))}
                    </select>
                  </label>
                  {!isPower && <ProfilePicker profile={profile} setProfile={setProfile} pinned={!!model} />}
                    <button
                      type="button"
                      className="wb-btn wb-btn-secondary wb-btn-xs"
                      disabled={previewBusy || (adjustable && !selectedLimit)}
                      onClick={() => void doPreview()}
                    >
                      <Compass size={13} />
                      <span>{previewBusy ? 'Checking…' : 'Preview route'}</span>
                    </button>
                  {adjustable && (
                    <>
                      <OutputLimitField id="wb-chat-output" value={limit} onChange={setLimit}
                        defaultLimit={defaultLimit} context={context} />
                      {limit !== 'default' && selectedLimit !== defaultLimit && (
                        <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs"
                          disabled={savingLimit || !selectedLimit} onClick={() => void saveLimit()}>
                          {savingLimit ? 'Saving…' : 'Use as default'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}

              {preview && (
                <section className="wb-route-card" aria-label="Route explanation" aria-live="polite">
                  <div className="wb-route-title">
                    <span>
                      Route:{' '}
                      {preview.chosen
                        ? `${preview.chosen.name} (${preview.chosen.runtime})`
                        : 'No eligible local model'}
                    </span>
                    <button
                      type="button"
                      className="wb-btn wb-btn-ghost wb-btn-xs"
                      aria-label="Dismiss route preview"
                      onClick={() => setPreview(null)}
                    >
                      <X size={12} weight="bold" />
                    </button>
                  </div>
                  <p style={{ margin: 0, color: 'var(--ink-2)' }}>{preview.reason}</p>
                  {preview.alternatives.length > 0 && (
                    <details className="wb-meta">
                      <summary>Alternatives ({preview.alternatives.length})</summary>
                      <ul style={{ margin: 0, padding: '8px 14px 10px 26px', fontSize: 'var(--text-meta)' }}>
                        {preview.alternatives.map((a,i) => (
                          <li key={i}>
                            <strong>{a.name}</strong> — {a.reason}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </section>
              )}
            </div>

            <textarea
              ref={promptRef}
              id="wb-prompt"
              className="wb-composer-textarea"
              rows={isPower ? 3 : 2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                op === 'vision'
                  ? 'Ask a question about this image…'
                  : op === 'code'
                    ? 'Describe the code change…'
                    : op === 'knowledge'
                      ? 'Ask about files in this folder…'
                      : 'Message Local AI Workbench…'
              }
              aria-label="Task"
              aria-describedby="wb-composer-help"
              onKeyDown={(e) => {
                if (
                  e.key !== 'Enter' ||
                  e.shiftKey ||
                  e.altKey ||
                  e.nativeEvent.isComposing ||
                  e.nativeEvent.keyCode === 229
                )
                  return;
                e.preventDefault();
                if (!e.repeat) void submit();
              }}
            />

            <div className="wb-composer-bar">
              {!isPower ? (
                <div className="wb-row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className={`wb-btn wb-btn-xs ${attachOpen || op !== 'chat' ? 'wb-btn-secondary' : 'wb-btn-ghost'}`}
                    onClick={() => setAttachOpen((v) => !v)}
                    aria-expanded={attachOpen}
                    title="Attach an image or project folder"
                  >
                    <Paperclip size={14} />
                    <span>Attach</span>
                  </button>
                  <button
                    type="button"
                    className={`wb-btn wb-btn-xs ${routingOpen || model ? 'wb-btn-secondary' : 'wb-btn-ghost'}`}
                    onClick={() => setRoutingOpen((v) => !v)}
                    aria-expanded={routingOpen}
                  >
                    <span className="wb-model-label">{modelLabel}</span>
                    <CaretDown size={11} />
                  </button>
                  <span id="wb-composer-help" className="wb-hint" style={{ marginLeft: 4 }}>
                    <kbd className="wb-kbd">Enter</kbd> to send
                  </span>
                </div>
              ) : (
                <span id="wb-composer-help" className="wb-hint">
                  <kbd className="wb-kbd">Enter</kbd> to send · <kbd className="wb-kbd">Shift+Enter</kbd>{' '}
                  for a new line
                </span>
              )}

              <div className="wb-row">
                {retryable && (
                  <button
                    type="button"
                    className="wb-btn wb-btn-secondary wb-btn-sm"
                    disabled={submitBusy}
                    onClick={() => void submit()}
                    title="Resends the unchanged payload with its original idempotency key"
                  >
                    <ArrowCounterClockwise size={14} />
                    <span>Retry</span>
                  </button>
                )}
                <button
                  type="button"
                  className="wb-btn wb-btn-primary wb-btn-sm"
                  disabled={submitBusy || !prompt.trim() || (adjustable && !selectedLimit)}
                  onClick={() => void submit()}
                >
                  <PaperPlaneTilt size={14} weight="fill" />
                  <span>{submitBusy ? 'Sending…' : 'Send'}</span>
                </button>
              </div>
            </div>

            <ErrorNote error={submitError} />
          </div>

          {!isPower && !detail && !routingOpen && !attachOpen && op === 'chat' && (
            <div className="wb-prompt-pills">
              {STARTERS.map((s) => (
                <button
                  key={s.op}
                  type="button"
                  className="wb-prompt-pill"
                  onClick={() => {
                    setOp(s.op === 'code' ? 'knowledge' : s.op);
                    if (s.op !== 'chat') setAttachOpen(true);
                    setPrompt(s.prompt);
                    promptRef.current?.focus();
                  }}
                >
                  {s.icon}
                  <span>{s.pillLabel}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
