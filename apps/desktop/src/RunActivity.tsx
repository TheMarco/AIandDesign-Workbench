import { useEffect, useId, useRef, useState } from "react";
import { api } from "./api";
import "./run-activity.css";

export interface RunActivityJob {
  id: string;
  operation: string;
  state: string;
  phase: string;
  created: string;
  model: string | null;
}

interface TimelineEvent {
  seq: number;
  type: string;
  at: string;
  data?: Record<string, unknown>;
}

const FINISHED = new Set([
  "done",
  "succeeded",
  "success",
  "completed",
  "complete",
  "failed",
  "error",
  "interrupted",
  "canceled",
  "cancelled",
]);

const OPERATION_LABELS: Record<string, string> = {
  chat: "Chat",
  vision: "Vision",
  decision: "Decision",
  "image.generate": "Image generation",
  "image.edit": "Image edit",
  "audio.transcribe": "Transcription",
  "audio.synthesize": "Speech",
  "audio.understand": "Audio analysis",
  "audio.music": "Music",
  "audio.sfx": "Sound effect",
  knowledge: "Knowledge",
  workflow: "Workflow",
  evaluation: "Evaluation",
  code: "Code",
};

function opLabel(op: string): string {
  return (
    OPERATION_LABELS[op] ??
    op.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

function statusKeyOf(state: string): string {
  const s = state.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (FINISHED.has(state.trim().toLowerCase())) {
    if (s === "interrupted") return "interrupted";
    if (s === "failed" || s === "error") return "failed";
    if (s === "canceled" || s === "cancelled") return "canceled";
    return "done";
  }
  if (s === "queued" || s === "pending" || s === "waiting") return "queued";
  if (s === "canceling" || s === "cancelling") return "canceling";
  if (s === "paused") return "paused";
  return "running";
}

function statusLabelOf(key: string): string {
  switch (key) {
    case "queued":
      return "Queued";
    case "running":
      return "Running";
    case "canceling":
      return "Canceling";
    case "paused":
      return "Paused";
    case "done":
      return "Done";
    case "failed":
      return "Failed";
    case "canceled":
      return "Canceled";
    default:
      return key.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

function humanPhase(phase: string, statusKey: string): string {
  const p = phase.trim();
  if (p) return p.charAt(0).toUpperCase() + p.slice(1);
  return statusLabelOf(statusKey);
}

function parseStepProgress(phase: string): { done: number; total: number } | null {
  const m = /step\s+(\d+)\s+of\s+(\d+)/i.exec(phase);
  if (!m) return null;
  const done = Number(m[1]);
  const total = Number(m[2]);
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return null;
  return { done: Math.min(done, total), total };
}

function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function formatClock(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function formatStamp(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

/** Streaming token/progress deltas carry no timeline meaning; skip them but still advance the cursor. */
function isTokenDelta(e: TimelineEvent): boolean {
  return /token|delta|prefill/i.test(e.type);
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

function nameOf(v: unknown): string | null {
  if (str(v)) return (v as string).trim();
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return str(o.name) ?? str(o.id) ?? str(o.title) ?? null;
  }
  return null;
}

function describeEvent(e: TimelineEvent): string | null {
  if (isTokenDelta(e)) return null;
  const d = e.data ?? {};
  const t = e.type.toLowerCase();

  if (t.startsWith("stage") && typeof d.index === "number") {
    const operation = str(d.operation);
    return `Step ${d.index + 1}${operation ? " · " + opLabel(operation) : ""} · ${t.split(".")[1] || "started"}`;
  }
  if (t.includes("route") || d.chosen !== undefined) {
    const chosen = nameOf(d.chosen);
    const reason = str(d.reason);
    if (chosen && reason) return `Routed to ${chosen} — ${reason}`;
    if (chosen) return `Routed to ${chosen}`;
    if (reason) return `Routing decided — ${reason}`;
    return "Routing decided";
  }
  if (t === "state" || t === "phase" || t.endsWith(".phase")) {
    const p = str(d.phase) ?? str(d.state);
    return p || "Phase changed";
  }
  if (t.includes("queue") || t.includes("queued")) return "Queued for execution";
  if (t.includes("cancel")) return "Run canceled";
  if (t === "done" || t.includes("done") || t.includes("complet") || t.includes("finish")) {
    const out = nameOf(d.output) ?? nameOf(d.asset) ?? nameOf(d.artifact);
    return out ? `Finished — output saved (${out})` : "Finished";
  }
  if (t.includes("fail") || t.includes("error")) {
    const msg = str(d.message) ?? str(d.error);
    return msg ? `Failed — ${msg}` : "Failed";
  }
  if (t.includes("stage") || t.includes("workflow")) {
    const raw = d.stage ?? d.index ?? d.step;
    const n = typeof raw === "number" ? raw + 1 : Number(raw);
    const label = str(d.label) ?? str(d.name) ?? str(d.phase);
    const stage = Number.isFinite(n) && n > 0 ? `Stage ${Math.floor(n)}` : "Workflow stage";
    return label ? `${stage}: ${label}` : stage;
  }
  if (t.includes("tool")) {
    const name = nameOf(d.tool) ?? str(d.name);
    if (t.includes("complet") || d.status === "completed") return name ? `Tool “${name}” completed` : "Tool completed";
    if (t.includes("start")) return name ? `Tool “${name}” started` : "Tool started";
    return name ? `Tool: ${name}` : "Tool event";
  }
  if (t.includes("check")) {
    const name = str(d.name) ?? str(d.check);
    const verdict = str(d.result) ?? str(d.verdict) ?? str(d.status);
    if (name && verdict) return `Check ${name}: ${verdict}`;
    if (name) return `Check: ${name}`;
    return "Check ran";
  }
  if (t.includes("output") || t.includes("artifact") || t.includes("saved")) {
    const name = nameOf(d.output) ?? nameOf(d.asset) ?? nameOf(d.artifact) ?? str(d.name);
    return name ? `Output saved (${name})` : "Output saved";
  }
  if (t.includes("load") || t.includes("model")) {
    const name = nameOf(d.model) ?? str(d.name);
    return name ? `Model ready: ${name}` : "Model loading";
  }
  const detail =
    str(d.phase) ?? str(d.message) ?? nameOf(d.name) ?? str(d.status) ?? null;
  const base = e.type.replace(/[._-]+/g, " ").trim();
  const titled = base ? base.charAt(0).toUpperCase() + base.slice(1) : "Event";
  return detail ? `${titled} — ${detail}` : titled;
}

export function RunActivity({ job }: { job: RunActivityJob }) {
  const timelineId=useId();
  const statusKey = statusKeyOf(job.state);
  const finished = FINISHED.has(job.state.trim().toLowerCase());
  const live = !finished;
  const progress = parseStepProgress(job.phase);

  const [expanded, setExpanded] = useState(false);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const cursorRef = useRef(0);
  const seenRef = useRef(new Set<number>());

  // Elapsed ticker for live jobs only.
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [live, job.id]);

  // Reset timeline when the row switches to a different job.
  useEffect(() => {
    cursorRef.current = 0;
    seenRef.current = new Set<number>();
    setEvents([]);
    setError(null);
    setLoading(false);
  }, [job.id]);

  // Paginated timeline polling, only while expanded. Finished jobs get one
  // final fetch and then polling stops. Late responses from a previous job
  // or an outdated request are discarded.
  useEffect(() => {
    if (!expanded) return;
    let cancelled = false;
    let timer = 0;
    const runId = job.id;
    let request = 0;

    const fetchPage = async () => {
      const mine = ++request;
      let more = false;
      setLoading(true);
      try {
        const raw = await api<TimelineEvent[] | { events?: TimelineEvent[] }>(
          `/jobs/${encodeURIComponent(runId)}/timeline?after=${cursorRef.current}`,
        );
        if (cancelled || mine !== request) return;
        const list = Array.isArray(raw) ? raw : Array.isArray(raw.events) ? raw.events : [];
        more = list.length === 128;
        let max = cursorRef.current;
        const fresh: TimelineEvent[] = [];
        for (const e of list) {
          if (typeof e?.seq !== "number") continue;
          if (e.seq > max) max = e.seq;
          if (seenRef.current.has(e.seq)) continue;
          seenRef.current.add(e.seq);
          if (!isTokenDelta(e)) fresh.push(e);
        }
        cursorRef.current = max;
        if (fresh.length) {
          setEvents((prev) => [...prev, ...fresh].sort((a, b) => a.seq - b.seq));
        }
        setError(null);
      } catch (err) {
        if (!cancelled && mine === request) {
          setError(err instanceof Error ? err.message : "Timeline unavailable");
        }
      } finally {
        if (!cancelled && mine === request) setLoading(false);
      }
      if (cancelled) return;
      if (!FINISHED.has(job.state.trim().toLowerCase()) || more) {
        timer = window.setTimeout(fetchPage, more ? 0 : 1800);
      }
    };

    void fetchPage();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [expanded, job.id, job.state]);

  const createdMs = new Date(job.created).getTime();
  const elapsed = Number.isNaN(createdMs) ? null : formatElapsed(now - createdMs);

  return (
    <div className="run-activity" data-state={statusKey}>
      <div className="run-activity-row">
        <span className="run-activity-dot" aria-hidden="true" />
        <div className="run-activity-main">
          <div className="run-activity-top">
            <span className="run-activity-op">{opLabel(job.operation)}</span>
            <span className="run-activity-status">{statusLabelOf(statusKey)}</span>
            {job.model ? <span className="run-activity-model" title={job.model}>{job.model.startsWith('drawthings:flux3-klein-distilled:')?'FLUX 3 Image Klein · Draw Things':job.model.replace(/^lm:/,'LM Studio · ')}</span> : null}
          </div>
          <div className="run-activity-sub">
            <span className="run-activity-phase">{humanPhase(job.phase, statusKey)}</span>
            {live && elapsed !== null ? (
              <span className="run-activity-time">· {elapsed} elapsed</span>
            ) : (
              <span className="run-activity-time">· started {formatStamp(job.created)}</span>
            )}
          </div>
          {progress ? (
            <div
              className="run-activity-progress"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.done}
              aria-label={`Step ${progress.done} of ${progress.total}`}
            >
              <div
                className="run-activity-progress-fill"
                style={{ width: `${(100 * progress.done) / progress.total}%` }}
              />
            </div>
          ) : live ? (
            <div className="run-activity-pulse" aria-hidden="true">
              <span />
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className="run-activity-toggle"
          aria-expanded={expanded}
          aria-controls={timelineId}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Hide" : "Timeline"}
        </button>
      </div>
      {expanded ? (
        <div className="run-activity-timeline" id={timelineId} role="region" aria-label="Run timeline">
          {loading && events.length === 0 ? (
            <p className="run-activity-note">Loading timeline…</p>
          ) : error && events.length === 0 ? (
            <p className="run-activity-note run-activity-error" role="alert">
              Timeline unavailable: {error}
            </p>
          ) : events.length === 0 ? (
            <p className="run-activity-note">No timeline events yet.</p>
          ) : (
            <ol className="run-activity-events">
              {events.map((e) => {
                const text = describeEvent(e);
                if (text === null) return null;
                return (
                  <li key={e.seq} className="run-activity-event">
                    <time className="run-activity-event-time" dateTime={e.at}>
                      {formatClock(e.at)}
                    </time>
                    <span className="run-activity-event-text">{text}</span>
                  </li>
                );
              })}
            </ol>
          )}
          {error && events.length > 0 ? (
            <p className="run-activity-note run-activity-error" role="alert">
              Update failed: {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
