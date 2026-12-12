import { useEffect, useId, useRef, useState, type ReactNode } from "react";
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

export function opLabel(op: string): string {
  return (
    OPERATION_LABELS[op] ??
    op.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

export function statusKeyOf(state: string): string {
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

export function statusLabelOf(key: string): string {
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

interface InsightStage {
  at?: string | null;
  role?: string | null;
  model?: string | null;
  name?: string | null;
  runtime?: string | null;
  requestedModel?: string | null;
  requestedOptions?: Record<string, unknown> | null;
  effectiveOptions?: Record<string, unknown> | null;
}

interface InsightMemorySample {
  at?: string | null;
  availableBytes?: number | null;
  reservedBytes?: number | null;
  headroomBytes?: number | null;
  pressure?: string | null;
  swapBytes?: number | null;
}

interface InsightPerfSample {
  at?: string | null;
  model?: string | null;
  runtime?: string | null;
  fingerprint?: string | null;
  runtimeBuild?: string | null;
  profile?: string | null;
  elapsedMs?: number | null;
  firstTokenMs?: number | null;
  promptTokens?: number | null;
  generationTokens?: number | null;
  promptTokensPerSecond?: number | null;
  generationTokensPerSecond?: number | null;
  peakSystemUsedBytes?: number | null;
  warm?: boolean | null;
  matched?: boolean | null;
  finish?: string | null;
}

interface InsightsResponse {
  stages?: InsightStage[] | null;
  memory?: InsightMemorySample[] | null;
  performance?: InsightPerfSample[] | null;
}

const UNAVAILABLE = "Unavailable";

const OPTION_LABELS: Record<string, string> = {
  num_ctx: "Context length",
  n_ctx: "Context length",
  num_predict: "Max tokens",
  max_tokens: "Max tokens",
  temperature: "Temperature",
  top_p: "Top-p",
  top_k: "Top-k",
  repeat_penalty: "Repeat penalty",
  seed: "Seed",
  num_thread: "Threads",
  threads: "Threads",
  n_gpu_layers: "GPU layers",
  gpu_layers: "GPU layers",
  num_batch: "Batch size",
  profile: "Profile",
};

function optionLabel(key: string): string {
  return (
    OPTION_LABELS[key] ??
    key
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[._-]+/g, " ")
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

function fmtOptValue(v: unknown): string {
  if (v === null || v === undefined) return UNAVAILABLE;
  if (typeof v === "boolean") return v ? "On" : "Off";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return UNAVAILABLE;
    return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
  }
  if (typeof v === "string") return v.trim() ? v : UNAVAILABLE;
  try {
    return JSON.stringify(v);
  } catch {
    return UNAVAILABLE;
  }
}

function fmtBytesShort(n: unknown): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return UNAVAILABLE;
  if (n < 1024) return `${Math.round(n)} B`;
  const u = ["KiB", "MiB", "GiB", "TiB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${u[i]}`;
}

function fmtMs(n: unknown): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return UNAVAILABLE;
  if (n < 1000) return `${Math.round(n)} ms`;
  return `${(n / 1000).toFixed(2)} s`;
}

function fmtTps(n: unknown): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return UNAVAILABLE;
  return `${(Math.round(n * 10) / 10).toFixed(1)} tok/s`;
}

function fmtTokens(n: unknown): string {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? String(Math.round(n)) : UNAVAILABLE;
}

function stageKey(s: InsightStage, i: number): string {
  return `${s.at ?? ""}|${s.role ?? ""}|${s.model ?? ""}|${s.name ?? ""}|${i}`;
}

function sortedStages(stages: InsightStage[]): InsightStage[] {
  return [...stages].sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? "")));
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

function optionRows(stage: InsightStage): { key: string; label: string; requested: string; effective: string; same: boolean }[] {
  // The task API uses maxTokens, while the runtime reports max_tokens.
  const normalize = ({ maxTokens, ...options }: Record<string, unknown>) =>
    maxTokens === undefined ? options : { max_tokens: maxTokens, ...options };
  const req = normalize(stage.requestedOptions ?? {});
  const eff = normalize(stage.effectiveOptions ?? {});
  const keys = Array.from(new Set([...Object.keys(req), ...Object.keys(eff)])).sort((a, b) =>
    optionLabel(a).localeCompare(optionLabel(b)),
  );
  return keys.map((key) => {
    const requested = fmtOptValue(req[key]);
    const effective = fmtOptValue(eff[key]);
    return { key, label: optionLabel(key), requested, effective, same: requested === effective };
  });
}

function MemoryChart({ samples }: { samples: InsightMemorySample[] }): ReactNode {
  const pts = samples.filter(
    (s) => typeof s.availableBytes === "number" || typeof s.headroomBytes === "number",
  );
  if (pts.length === 0) return null;
  const W = 280;
  const H = 64;
  const max = Math.max(
    1,
    ...pts.flatMap((s) => [
      typeof s.availableBytes === "number" && Number.isFinite(s.availableBytes) ? s.availableBytes : 0,
      typeof s.headroomBytes === "number" && Number.isFinite(s.headroomBytes) ? s.headroomBytes : 0,
    ]),
  );
  const xy = (i: number, v: number | null | undefined): [number, number] | null => {
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
    const x = pts.length === 1 ? W / 2 : (i / (pts.length - 1)) * (W - 8) + 4;
    const y = H - 6 - (v / max) * (H - 14);
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  };
  // Build continuous subpaths per series (breaks on missing values).
  const path = (pick: (s: InsightMemorySample) => number | null | undefined): string => {
    const parts: string[] = [];
    let open = false;
    pts.forEach((s, i) => {
      const p = xy(i, pick(s));
      if (!p) {
        open = false;
        return;
      }
      parts.push(`${open ? "L" : "M"}${p[0]},${p[1]}`);
      open = true;
    });
    return parts.join(" ");
  };
  return (
    <svg
      className="run-insights-chart"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Memory history: available from ${fmtBytesShort(pts[0].availableBytes)} to ${fmtBytesShort(pts[pts.length - 1].availableBytes)}, headroom from ${fmtBytesShort(pts[0].headroomBytes)} to ${fmtBytesShort(pts[pts.length - 1].headroomBytes)}. Full values follow in the table.`}
    >
      <path d={path((s) => s.availableBytes)} className="run-insights-series-available" fill="none" />
      <path d={path((s) => s.headroomBytes)} className="run-insights-series-headroom" fill="none" />
    </svg>
  );
}

function RunInsights({ jobId, active }: { jobId: string; active: boolean }): ReactNode {
  const [data, setData] = useState<InsightsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unsupported, setUnsupported] = useState(false);

  // Fetch once when opened; keep polling only while the run is active and
  // the insights panel stays mounted (visible). Legacy jobs without the
  // endpoint get one attempt and then a static "unavailable" note.
  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const fetchOnce = async () => {
      setLoading(true);
      try {
        const raw = await api<InsightsResponse>(`/jobs/${encodeURIComponent(jobId)}/insights`);
        if (cancelled) return;
        setData(raw ?? {});
        setError(null);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (/404/.test(msg)) {
          setUnsupported(true);
        } else {
          setError(msg);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void fetchOnce();
    if (active) {
      timer = window.setTimeout(function tick() {
        if (cancelled || unsupported) return;
        void fetchOnce().finally(() => {
          if (!cancelled && !unsupported) timer = window.setTimeout(tick, 2500);
        });
      }, 2500);
    }
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [jobId, active, unsupported]);

  if (unsupported) {
    return <p className="run-activity-note">Run insights are unavailable for this run.</p>;
  }
  if (loading && !data) {
    return <p className="run-activity-note">Loading run insights…</p>;
  }
  if (error && !data) {
    return (
      <p className="run-activity-note run-activity-error" role="alert">
        Insights unavailable: {error}
      </p>
    );
  }
  const stages = Array.isArray(data?.stages) ? sortedStages(data.stages as InsightStage[]) : [];
  const memory = Array.isArray(data?.memory) ? (data.memory as InsightMemorySample[]) : [];
  const performance = Array.isArray(data?.performance) ? (data.performance as InsightPerfSample[]) : [];
  if (!stages.length && !memory.length && !performance.length) {
    return <p className="run-activity-note">No run insights reported yet.</p>;
  }
  const current = stages.length ? stages[stages.length - 1] : null;
  const past = stages.length > 1 ? stages.slice(0, -1) : [];
  const latestPerf = performance.length ? performance[performance.length - 1] : null;
  const latestMem = memory.length ? memory[memory.length - 1] : null;
  const currentRole = str(current?.role) ?? UNAVAILABLE;
  const currentModel = str(current?.name) ?? str(current?.model) ?? UNAVAILABLE;
  const currentRuntime = str(current?.runtime);

  return (
    <div className="run-insights">
      {current ? (
        <div className="run-insights-current">
          <span className="run-insights-kicker">{active?'Current stage':'Final stage'}</span>
          <p className="run-insights-active">
            {currentRole} · {currentModel}
            {currentRuntime ? <span className="run-insights-dim"> · {currentRuntime}</span> : null}
          </p>
          <dl className="run-insights-dl">
            <div>
              <dt>Requested model</dt>
              <dd>{str(current.requestedModel) ?? UNAVAILABLE}</dd>
            </div>
            <div>
              <dt>Stage model</dt>
              <dd>{currentModel}</dd>
            </div>
          </dl>
          {optionRows(current).length > 0 ? (
            <table className="run-insights-table">
              <caption>Requested vs effective options (latest stage)</caption>
              <thead>
                <tr>
                  <th scope="col">Option</th>
                  <th scope="col">Requested</th>
                  <th scope="col">Effective</th>
                </tr>
              </thead>
              <tbody>
                {optionRows(current).map((r) => (
                  <tr key={r.key}>
                    <th scope="row">{r.label}</th>
                    <td>{r.requested}</td>
                    <td>
                      {r.effective}
                      {r.same ? <span className="run-insights-dim"> · same</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="run-activity-note">No requested/effective options reported for this stage.</p>
          )}
        </div>
      ) : null}

      {past.length > 0 ? (
        <details className="run-insights-past">
          <summary>
            Past stages <span className="run-insights-dim">({past.length})</span>
          </summary>
          <ol className="run-insights-past-list">
            {past.map((s, i) => (
              <li key={stageKey(s, i)}>
                <span className="run-insights-dim">{str(s.at) ? formatClock(s.at as string) : "—"}</span>{" "}
                {str(s.role) ?? UNAVAILABLE} · {str(s.model) ?? str(s.name) ?? UNAVAILABLE}
                {str(s.runtime) ? <span className="run-insights-dim"> · {s.runtime}</span> : null}
              </li>
            ))}
          </ol>
        </details>
      ) : null}

      {memory.length > 0 ? (
        <div className="run-insights-block">
          <h4 className="run-insights-h">Memory</h4>
          {latestMem ? (
            <p className="run-insights-line">
              Available {fmtBytesShort(latestMem.availableBytes)} · headroom{" "}
              {fmtBytesShort(latestMem.headroomBytes)} · reserved growth{" "}
              {fmtBytesShort(latestMem.reservedBytes)} · swap {fmtBytesShort(latestMem.swapBytes)}
              {str(latestMem.pressure) ? ` · pressure ${latestMem.pressure}` : ""}
            </p>
          ) : null}
          <MemoryChart samples={memory} />
          <div className="run-insights-legend" aria-hidden="true">
            <span className="run-insights-swatch available" /> available
            <span className="run-insights-swatch headroom" /> headroom
          </div>
          <details className="run-insights-past">
            <summary>
              History <span className="run-insights-dim">({memory.length} samples)</span>
            </summary>
            <table className="run-insights-table">
              <caption>Sampled memory history, oldest first</caption>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Available</th>
                  <th scope="col">Headroom</th>
                  <th scope="col">Reserved growth</th>
                  <th scope="col">Swap</th>
                  <th scope="col">Pressure</th>
                </tr>
              </thead>
              <tbody>
                {memory.map((m, i) => (
                  <tr key={`${m.at ?? ""}-${i}`}>
                    <td>{str(m.at) ? formatClock(m.at as string) : "—"}</td>
                    <td>{fmtBytesShort(m.availableBytes)}</td>
                    <td>{fmtBytesShort(m.headroomBytes)}</td>
                    <td>{fmtBytesShort(m.reservedBytes)}</td>
                    <td>{fmtBytesShort(m.swapBytes)}</td>
                    <td>{str(m.pressure) ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </div>
      ) : null}

      {performance.length > 0 && latestPerf ? (
        <div className="run-insights-block">
          <h4 className="run-insights-h">Performance</h4>
          <dl className="run-insights-dl run-insights-grid">
            <div>
              <dt>Latency</dt>
              <dd>{fmtMs(latestPerf.elapsedMs)}</dd>
            </div>
            <div>
              <dt>Time to first token</dt>
              <dd>{fmtMs(latestPerf.firstTokenMs)}</dd>
            </div>
            <div>
              <dt>Prompt throughput</dt>
              <dd>{fmtTps(latestPerf.promptTokensPerSecond)}</dd>
            </div>
            <div>
              <dt>Decode throughput</dt>
              <dd>{fmtTps(latestPerf.generationTokensPerSecond)}</dd>
            </div>
            <div>
              <dt>Tokens</dt>
              <dd>
                {fmtTokens(latestPerf.promptTokens)} prompt · {fmtTokens(latestPerf.generationTokens)} generated
              </dd>
            </div>
            <div>
              <dt>Peak sampled system memory</dt>
              <dd>{fmtBytesShort(latestPerf.peakSystemUsedBytes)}</dd>
            </div>
            <div>
              <dt>Cache</dt>
              <dd>
                {typeof latestPerf.warm === "boolean" ? (latestPerf.warm ? "Warm" : "Cold") : UNAVAILABLE}
              </dd>
            </div>
            <div>
              <dt>Matched</dt>
              <dd>
                {typeof latestPerf.matched === "boolean" ? (latestPerf.matched ? "Yes" : "No") : UNAVAILABLE}
              </dd>
            </div>
            <div>
              <dt>Finish</dt>
              <dd>{str(latestPerf.finish) ?? UNAVAILABLE}</dd>
            </div>
            <div>
              <dt>Profile</dt>
              <dd>{str(latestPerf.profile) ?? UNAVAILABLE}</dd>
            </div>
            <div>
              <dt>Runtime build</dt>
              <dd>{str(latestPerf.runtimeBuild) ?? UNAVAILABLE}</dd>
            </div>
            <div>
              <dt>Fingerprint</dt>
              <dd>{str(latestPerf.fingerprint) ?? UNAVAILABLE}</dd>
            </div>
          </dl>
          {performance.length > 1 ? (
            <details className="run-insights-past">
              <summary>
                Past samples <span className="run-insights-dim">({performance.length - 1})</span>
              </summary>
              <ol className="run-insights-past-list">
                {performance.slice(0, -1).map((p, i) => (
                  <li key={`${p.at ?? ""}-${i}`}>
                    <span className="run-insights-dim">{str(p.at) ? formatClock(p.at as string) : "—"}</span>{" "}
                    {fmtMs(p.elapsedMs)} · TTFT {fmtMs(p.firstTokenMs)} ·{" "}
                    {fmtTps(p.generationTokensPerSecond)} decode
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p className="run-activity-note run-activity-error" role="alert">
          Update failed: {error}
        </p>
      ) : null}
    </div>
  );
}

export function RunActivity({ job }: { job: RunActivityJob }) {
  const timelineId=useId();
  const insightsId=useId();
  const statusKey = statusKeyOf(job.state);
  const finished = FINISHED.has(job.state.trim().toLowerCase());
  const live = !finished;
  const progress = parseStepProgress(job.phase);

  const [expanded, setExpanded] = useState(false);
  const [showInsights, setShowInsights] = useState(false);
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
        <div className="run-activity-actions">
          <button
            type="button"
            className="run-activity-toggle"
            aria-expanded={expanded}
            aria-controls={timelineId}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "Hide" : "Timeline"}
          </button>
          <button
            type="button"
            className="run-activity-toggle"
            aria-expanded={showInsights}
            aria-controls={insightsId}
            onClick={() => setShowInsights((v) => !v)}
          >
            {showInsights ? "Hide insights" : "Insights"}
          </button>
        </div>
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
      {showInsights ? (
        <div className="run-activity-timeline" id={insightsId} role="region" aria-label="Run insights">
          <RunInsights key={job.id} jobId={job.id} active={live} />
        </div>
      ) : null}
    </div>
  );
}
