import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  ChatText,
  Code,
  Compass,
  Eye,
  GitBranch,
  Image as ImageIcon,
  MagnifyingGlass,
  PaperPlaneTilt,
  PencilSimple,
  Plus,
  SidebarSimple,
  SlidersHorizontal,
  SpeakerHigh,
  Stop,
  UploadSimple,
  X,
} from '@phosphor-icons/react';
import { api, assetUrl } from '../api';
import {
  CopyButton,
  Empty,
  ErrorNote,
  JobFeedback,
  MarkdownContent,
  ResultMeta,
  SkeletonList,
  useToast,
} from '../ui';
import { MediaOutput } from '../MediaOutput';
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
  desc: string;
  prompt: string;
  icon: React.ReactNode;
}[] = [
  {
    op: 'chat',
    label: 'Chat & synthesize',
    desc: 'Draft checklists, reason through problems, or summarize local notes.',
    prompt: 'Turn these notes into a clear, ordered checklist: ceramic cup, tissue paper, fragile label, customs form.',
    icon: <ChatText size={16} weight="duotone" />,
  },
  {
    op: 'vision',
    label: 'Inspect an image',
    desc: 'Describe a photo, extract visible text, or check product details locally.',
    prompt: 'Describe the main subject, materials, and lighting in this image in three concise bullet points.',
    icon: <Eye size={16} weight="duotone" />,
  },
  {
    op: 'code',
    label: 'Repository task',
    desc: 'Run a scoped coding task in an isolated Git worktree and review the patch.',
    prompt: 'Inspect this repository and summarize the entry points and test commands.',
    icon: <Code size={16} weight="duotone" />,
  },
];

export function WorkbenchView({ onJobsChanged, initialBinding, initialVision, setupPanel }: {
  initialVision?: boolean;
  initialBinding?: string;
  onJobsChanged: () => void;
  setupPanel: React.ReactNode;
}): React.JSX.Element {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [sessionFilter, setSessionFilter] = useState('');
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [op, setOp] = useState<'chat' | 'vision' | 'code'>(initialVision?'vision':'chat');
  const [profile, setProfile] = useState<Profile>('auto');
  const [model, setModel] = useState(initialBinding??'');
  const [visionAsset, setVisionAsset] = useState('');
  const [codeSource, setCodeSource] = useState('');
  const [preview, setPreview] = useState<RoutePreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [trackId, setTrackId] = useState<string | null>(null);
  const [models, setModels] = useState<Model[] | null>(null);
  const [assets, setAssets] = useState<AssetRec[] | null>(null);
  const [sources, setSources] = useState<KnowledgeSource[] | null>(null);
  const [retryable, setRetryable] = useState(false);
  const [routingOpen, setRoutingOpen] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(() => !window.matchMedia('(max-width: 900px)').matches);

  const lastAttempt = useRef<{ fp: string; key: string } | null>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(false);
  const live = usePollJob(trackId);
  const toast = useToast();

  const loadSessions = useCallback(async () => {
    try {
      setSessions(await api<Session[]>('/sessions'));
      setLoadError(null);
    } catch (e) {
      setLoadError(errMsg(e));
    }
  }, []);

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
    void loadSessions();
    void loadOptions();
  }, [loadSessions, loadOptions]);

  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!live || isActive(live)) return;
    void loadSessions();
    onJobsChanged();
    if (live.sessionId && openedFor.current !== live.id) {
      openedFor.current = live.id;
      api<SessionDetail>(`/sessions/${live.sessionId}`)
        .then((next) => {
          setDetail(next);
        })
        .catch(() => {});
    }
  }, [live, loadSessions, onJobsChanged]);

  const scrollToLatest = useCallback(() => {
    const viewport = viewportRef.current;
    if (viewport && followLatest.current) viewport.scrollTop = viewport.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(scrollToLatest);
    observer.observe(viewportRef.current!);
    observer.observe(threadRef.current!);
    return () => observer.disconnect();
  }, [scrollToLatest]);

  useLayoutEffect(scrollToLatest, [detail, trackId, scrollToLatest]);

  const setupVisible = Boolean(setupPanel);
  useLayoutEffect(() => {
    if (setupVisible && viewportRef.current) {
      followLatest.current = false;
      viewportRef.current.scrollTop = 0;
    }
  }, [setupVisible]);

  // Read aloud state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  function stopSpeaking(): void {
    const el = audioRef.current;
    audioRef.current = null;
    if (el) {
      try {
        el.pause();
      } catch {
        /* already stopped */
      }
      el.removeAttribute('src');
    }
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
    stopSpeaking();
    try {
      const session = await api<SessionDetail>(`/sessions/${id}`);
      followLatest.current = true;
      setDetail(session);
      setTrackId(null);
      setSubmitError(null);
    } catch (e) {
      setSubmitError(errMsg(e));
    }
  }

  function newChat(): void {
    stopSpeaking();
    followLatest.current = false;
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
    setDetail(null);
    setTrackId(null);
    openedFor.current = null;
    setPrompt('');
    setPreview(null);
    setSubmitError(null);
    setRetryable(false);
    promptRef.current?.focus();
  }

  async function branchFrom(sessionId: string, throughJob: string): Promise<void> {
    stopSpeaking();
    setSubmitError(null);
    try {
      const s = await api<{ id: string; title: string; updated: string }>(
        `/sessions/${sessionId}/branch`,
        { throughJob },
      );
      openedFor.current = null;
      setTrackId(null);
      await loadSessions();
      const session = await api<SessionDetail>(`/sessions/${s.id}`);
      followLatest.current = true;
      setDetail(session);
      toast.push('Branched into a new session', 'ok');
    } catch (e) {
      setSubmitError(errMsg(e));
    }
  }

  function buildTask(): TaskBody | null {
    const p = prompt.trim();
    if (!p) {
      setSubmitError('Enter a task before submitting.');
      return null;
    }
    if (op === 'vision' && !visionAsset) {
      setSubmitError('Pick or upload an image asset for the vision task.');
      return null;
    }
    if (op === 'code' && !codeSource) {
      setSubmitError('Pick a workspace source for the code task.');
      return null;
    }
    const fields = {
      profile,
      model: model || undefined,
      sessionId: detail?.id,
      ...(op === 'vision' ? { assets: [visionAsset] } : {}),
      ...(op === 'code' ? { options: { sourceId: codeSource } } : {}),
    };
    const fp = JSON.stringify({ op, p, ...fields });
    const prev = lastAttempt.current;
    const idempotencyKey = prev && prev.fp === fp ? prev.key : crypto.randomUUID();
    lastAttempt.current = { fp, key: idempotencyKey };
    return { idempotencyKey, operation: op, prompt: p, assets: [], options: {}, ...fields };
  }

  async function doPreview(): Promise<void> {
    const body = buildTask();
    if (!body) return;
    setPreviewBusy(true);
    setSubmitError(null);
    try {
      setPreview(await api<RoutePreview>('/route/preview', body));
      setRoutingOpen(true);
    } catch (e) {
      setSubmitError(errMsg(e));
    } finally {
      setPreviewBusy(false);
    }
  }

  async function submit(): Promise<void> {
    if (submitBusy || !prompt.trim()) return;
    const body = buildTask();
    if (!body) return;
    stopSpeaking();
    setSubmitBusy(true);
    setSubmitError(null);
    setRetryable(false);
    try {
      const j = await api<Job>('/jobs', body);
      lastAttempt.current = null;
      followLatest.current = true;
      setTrackId(j.id);
      openedFor.current = null;
      setPrompt('');
      onJobsChanged();
    } catch (e) {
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
    setSubmitError(null);
    try {
      const started = await api<Job>(`/jobs/${jobId}/speak`, {
        idempotencyKey: crypto.randomUUID(),
      });
      setSpeakingId(jobId);
      let asset: string | null = null;
      for (let i = 0; i < 60; i++) {
        const j = await api<Job>(`/jobs/${started.id}`);
        if (!isActive(j)) {
          asset = (j.result as { assetId?: string } | null | undefined)?.assetId ?? null;
          if (!asset) throw new Error(j.error || 'No speech audio was produced.');
          break;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      if (!asset) throw new Error('Speech synthesis timed out.');
      const url = await assetUrl(asset);
      const el = new Audio(url);
      audioRef.current = el;
      el.onended = () => stopSpeaking();
      el.onerror = () => {
        stopSpeaking();
        setSubmitError('Playback failed.');
      };
      await el.play();
    } catch (e) {
      stopSpeaking();
      setSubmitError(errMsg(e));
    }
  }

  const filteredSessions = (sessions ?? []).filter((s) =>
    s.title.toLowerCase().includes(sessionFilter.trim().toLowerCase()),
  );
  const imageAssets = (assets ?? []).filter((a) => a.mime.startsWith('image/'));
  const availableModels = (models ?? []).filter((m) => m.available);

  // Avoid duplicating the tracked live job once it is already present in detail.jobs
  const showLiveCard = Boolean(live && !(detail?.jobs.some((j) => j.id === live.id)));

  return (
    <div className={`wb-studio${sessionsOpen ? '' : ' sessions-collapsed'}`}>
      {sessionsOpen && (
        <aside className="wb-sessions-pane" aria-label="Sessions">
          <div className="wb-sessions-head">
            <div className="wb-sessions-head-top">
              <span className="wb-section-title" style={{ fontSize: 13 }}>
                Sessions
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
                style={{ paddingTop: 5, paddingBottom: 5, fontSize: 12.5 }}
                type="search"
                aria-label="Filter sessions"
                placeholder="Filter sessions…"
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
              <SkeletonList count={4} />
            ) : filteredSessions.length === 0 ? (
              <Empty
                compact
                text={
                  sessionFilter
                    ? 'No sessions match that filter.'
                    : 'No sessions yet. Your first submitted task starts one.'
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

      <section className="wb-workspace-pane" aria-label="Composer and conversation">
        <div className="wb-thread-toolbar">
          <div className="wb-row" style={{ minWidth: 0, flex: 1 }}>
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-btn-xs"
              aria-expanded={sessionsOpen}
              aria-label={sessionsOpen ? 'Hide sessions' : 'Show sessions'}
              onClick={() => setSessionsOpen((v) => !v)}
            >
              <SidebarSimple size={15} />
              <span>{sessionsOpen ? 'Hide sessions' : 'Sessions'}</span>
            </button>
            <span className="wb-thread-title">
              {detail ? sessionLabel(detail.title) : 'New conversation'}
            </span>
          </div>
          <div className="wb-row">
            {detail && (
              <span className="wb-badge wb-tabular">
                {detail.jobs.length} {detail.jobs.length === 1 ? 'turn' : 'turns'}
              </span>
            )}
            {!sessionsOpen && (
              <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs" onClick={newChat}>
                <Plus size={13} weight="bold" />
                <span>New chat</span>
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
            followLatest.current = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 32;
          }}
        >
          <div className="wb-thread-stage" ref={threadRef}>
            {setupPanel}
            {!detail && !showLiveCard ? (
              <div className="wb-welcome">
                <div className="wb-welcome-head">
                  <h2 className="wb-welcome-title">What are we building locally today?</h2>
                  <p className="wb-welcome-sub">
                    Run private chat, vision inspection, or isolated Git worktree coding tasks using the models installed on this Mac.
                  </p>
                </div>
                <div className="wb-starter-grid">
                  {STARTERS.map((s) => (
                    <button
                      key={s.op}
                      type="button"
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
              <ol className="wb-turns">
                {(detail?.jobs ?? []).map((j) => {
                  const asset = assetOf(j);
                  return (
                    <li key={j.id} className="wb-turn">
                      <div className="wb-turn-user">
                        <div className="wb-turn-user-meta">
                          <span style={{ textTransform: 'capitalize' }}>{j.operation}</span>
                          <span>·</span>
                          <time dateTime={j.created}>{fmtRelative(j.created)}</time>
                        </div>
                        <p className="wb-turn-user-text">{j.prompt}</p>
                      </div>

                      <article className="wb-turn-assistant">
                        <div className="wb-turn-head">
                          <div className="wb-turn-model">
                            <span>{friendlyModelName(j.model)}</span>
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
                          </div>
                          <span className="wb-muted" style={{ fontSize: 11.75 }}>
                            {j.phase}
                          </span>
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
                        {j.error && <ErrorNote error={j.error} />}

                        <div className="wb-turn-actions">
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
                            <span>Edit &amp; resend</span>
                          </button>
                          {detail && (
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

                        <ResultMeta result={j.result} />
                      </article>
                    </li>
                  );
                })}

                {showLiveCard && live && (
                  <li className="wb-turn" aria-live="polite" aria-label="Latest run">
                    <div className="wb-turn-user">
                      <div className="wb-turn-user-meta">
                        <span style={{ textTransform: 'capitalize' }}>{live.operation}</span>
                        <span>· Latest run</span>
                      </div>
                      <p className="wb-turn-user-text">{live.prompt}</p>
                    </div>
                    <article className="wb-turn-assistant">
                      <JobFeedback job={live} markdown />
                      <div className="wb-turn-actions">
                        {isActive(live) && (
                          <button
                            type="button"
                            className="wb-btn wb-btn-danger wb-btn-xs"
                            onClick={() => void cancel(live.id)}
                          >
                            <Stop size={13} weight="fill" />
                            <span>Stop</span>
                          </button>
                        )}
                        {live.output && <CopyButton text={live.output} label="Copy" size="xs" />}
                      </div>
                      <ResultMeta result={live.result} />
                    </article>
                  </li>
                )}
              </ol>
            )}
          </div>
        </div>

        {/* Docked Studio Composer */}
        <div className="wb-composer">
          <div className="wb-composer-settings">
            <div className="wb-composer-top">
              <div className="wb-segmented" role="group" aria-label="Task operation">
                {(
                  [
                    ['chat', 'Chat', <ChatText size={13} key="c" />],
                    ['vision', 'Vision', <Eye size={13} key="v" />],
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
                <label className="wb-row" style={{ gap: 6, fontSize: 12, color: 'var(--ink-2)' }}>
                  <span>Profile</span>
                  <select
                    className="wb-select"
                    style={{ width: 'auto', padding: '4px 9px', fontSize: 12.25 }}
                    value={profile}
                    onChange={(e) => setProfile(e.target.value as Profile)}
                    aria-label="Routing profile"
                  >
                    <option value="auto">Auto</option>
                    <option value="fast">Fast</option>
                    <option value="balanced">Balanced</option>
                    <option value="best">Best local</option>
                  </select>
                </label>

                <button
                  type="button"
                  className={`wb-btn wb-btn-xs ${routingOpen || model ? 'wb-btn-secondary' : 'wb-btn-ghost'}`}
                  aria-expanded={routingOpen}
                  onClick={() => setRoutingOpen((v) => !v)}
                >
                  <SlidersHorizontal size={13} />
                  <span>{model ? friendlyModelName(model) : 'Model & routing'}</span>
                </button>
              </div>
            </div>

            {op === 'vision' && (
              <div className="wb-composer-context">
                <ImageIcon size={15} style={{ color: 'var(--accent)', flex: 'none' }} />
                <select
                  className="wb-select"
                  style={{ flex: 1, minWidth: 180, padding: '5px 9px', fontSize: 12.5 }}
                  value={visionAsset}
                  onChange={(e) => setVisionAsset(e.target.value)}
                  aria-label="Vision image asset"
                >
                  <option value="">Choose an image asset…</option>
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

            {op === 'code' && (
              <div className="wb-composer-context">
                <Code size={15} style={{ color: 'var(--accent)', flex: 'none' }} />
                <select
                  className="wb-select"
                  style={{ flex: 1, minWidth: 200, padding: '5px 9px', fontSize: 12.5 }}
                  value={codeSource}
                  onChange={(e) => setCodeSource(e.target.value)}
                  aria-label="Code workspace source"
                >
                  <option value="">Choose a granted workspace source…</option>
                  {(sources ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {basenameOf(s.path)} — {s.path}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {routingOpen && (
              <div className="wb-composer-context">
                <label className="wb-row" style={{ flex: 1, minWidth: 200, gap: 8, fontSize: 12.25 }}>
                  <span style={{ color: 'var(--ink-2)', fontWeight: 550 }}>Pin model</span>
                  <select
                    className="wb-select"
                    style={{ flex: 1, padding: '5px 9px', fontSize: 12.5 }}
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    aria-label="Pin model"
                  >
                    <option value="">Auto (let coordinator route)</option>
                    {availableModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.runtime})
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="wb-btn wb-btn-secondary wb-btn-xs"
                  disabled={previewBusy}
                  onClick={() => void doPreview()}
                >
                  <Compass size={13} />
                  <span>{previewBusy ? 'Checking route…' : 'Preview route'}</span>
                </button>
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
                    <ul style={{ margin: 0, padding: '8px 14px 10px 26px', fontSize: 12 }}>
                      {preview.alternatives.map((a) => (
                        <li key={a.name}>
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
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              op === 'vision'
                ? 'Ask a question about the selected image…'
                : op === 'code'
                  ? 'Describe the code change or inspection task…'
                  : 'Ask, summarize, or instruct…'
            }
            aria-label="Task"
            aria-describedby="wb-composer-help"
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
              e.preventDefault();
              if (!e.repeat) void submit();
            }}
          />

          <div className="wb-composer-bar">
            <span id="wb-composer-help" className="wb-hint">
              <kbd className="wb-kbd">Enter</kbd> to send · <kbd className="wb-kbd">Shift+Enter</kbd> for a new line
            </span>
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
                  <span>Retry with same key</span>
                </button>
              )}
              <button
                type="button"
                className="wb-btn wb-btn-primary wb-btn-sm"
                disabled={submitBusy || !prompt.trim()}
                onClick={() => void submit()}
              >
                <PaperPlaneTilt size={14} weight="fill" />
                <span>{submitBusy ? 'Sending…' : 'Send'}</span>
              </button>
            </div>
          </div>

          <ErrorNote error={submitError} />
        </div>
      </section>
    </div>
  );
}
