import React, { useState } from 'react';
import { CheckCircle, Play, Plus, Scales, Trash } from '@phosphor-icons/react';
import { api } from '../api';
import { Empty, ErrorNote, JobFeedback, ResultMeta } from '../ui';
import { errMsg, task, usePollJob, type Job } from '../types';

interface EvidenceItem {
  label: string;
  text: string;
}

const METHODS: { id: 'structured' | 'native' | 'candidate' | 'rules'; desc: string }[] = [
  { id: 'structured', desc: 'JSON-constrained choice via text backend' },
  { id: 'native', desc: 'Adapter logprob distribution (System One)' },
  { id: 'candidate', desc: 'Direct candidate scoring via MLX worker' },
  { id: 'rules', desc: 'Deterministic local substring match' },
];

function extractDistribution(result: unknown): { label: string; prob: number }[] | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as Record<string, unknown>;
  const raw = r.distribution ?? r.probabilities ?? r.probs;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    ([, v]) => typeof v === 'number' && Number.isFinite(v),
  ) as [string, number][];
  if (entries.length === 0) return null;
  return entries.map(([label, prob]) => ({ label, prob })).sort((a, b) => b.prob - a.prob);
}

export function DecisionsView({initialBinding}:{initialBinding?:string}): React.JSX.Element {
  const [method, setMethod] = useState<'rules' | 'structured' | 'native' | 'candidate'>('structured');
  const [evidence, setEvidence] = useState<EvidenceItem[]>([{ label: '', text: '' }]);
  const [question, setQuestion] = useState('');
  const [scale, setScale] = useState('choice');
  const [abstain, setAbstain] = useState('');
  const [choicesRaw, setChoicesRaw] = useState('');
  const [contains, setContains] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = usePollJob(jobId);

  const parsedChoices = choicesRaw
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  async function submit(): Promise<void> {
    if (!question.trim() || parsedChoices.length < 2) {
      setError('Enter a question and at least two choices (one per line).');
      return;
    }
    if (method === 'rules' && parsedChoices.length !== 2) {
      setError('Rules method needs exactly two choices (binary) plus a contains string.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const evidenceText = evidence
        .map((e) => (e.label.trim() ? `${e.label.trim()}: ${e.text.trim()}` : e.text.trim()))
        .filter(Boolean)
        .join('\n');
      const j = await api<Job>(
        '/jobs',
        task('decision', evidenceText || question.trim(), {
          model:initialBinding,
          options: {
            method,
            type: scale,
            ...(abstain ? { abstain } : {}),
            question: question.trim(),
            choices: parsedChoices,
            ...(method === 'rules' ? { contains } : {}),
          },
        }),
      );
      setJobId(j.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const distribution = job ? extractDistribution(job.result) : null;

  return (
    <div className="wb-split-wide">
      <section className="wb-surface wb-stack" aria-label="Decision editor">
        <div className="wb-field">
          <span className="wb-label">Decision method</span>
          <div className="wb-method-grid" role="radiogroup" aria-label="Decision method">
            {METHODS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={method === m.id}
                className={`wb-method-card${method === m.id ? ' active' : ''}`}
                onClick={() => setMethod(m.id)}
              >
                <span className="wb-method-name">{m.id}</span>
                <span className="wb-method-desc">{m.desc}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="wb-field">
          <div className="wb-label">
            <span>Input evidence (sent as task prompt)</span>
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-xs"
              onClick={() => setEvidence((prev) => [...prev, { label: '', text: '' }])}
            >
              <Plus size={13} weight="bold" />
              <span>Add evidence</span>
            </button>
          </div>
          <ol className="wb-list">
            {evidence.map((e, i) => (
              <li key={i} className="wb-row" style={{ flexWrap: 'nowrap' }}>
                <input
                  className="wb-input"
                  style={{ width: 140, flex: 'none' }}
                  aria-label={`Evidence ${i + 1} label`}
                  value={e.label}
                  placeholder="Label"
                  onChange={(ev) =>
                    setEvidence((prev) =>
                      prev.map((p, j) => (j === i ? { ...p, label: ev.target.value } : p)),
                    )
                  }
                />
                <input
                  className="wb-input"
                  style={{ flex: 1 }}
                  aria-label={`Evidence ${i + 1} text`}
                  value={e.text}
                  placeholder="Observation or retrieved context…"
                  onChange={(ev) =>
                    setEvidence((prev) =>
                      prev.map((p, j) => (j === i ? { ...p, text: ev.target.value } : p)),
                    )
                  }
                />
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost wb-btn-icon"
                  aria-label={`Remove evidence ${i + 1}`}
                  disabled={evidence.length <= 1}
                  onClick={() => setEvidence((prev) => prev.filter((_, j) => j !== i))}
                >
                  <Trash size={14} />
                </button>
              </li>
            ))}
          </ol>
        </div>

        <div className="wb-field">
          <label className="wb-label" htmlFor="wb-dec-q">Question</label>
          <textarea
            id="wb-dec-q"
            className="wb-textarea"
            rows={2}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Which category best fits this evidence?"
          />
        </div>

        <div className="wb-grid-2">
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-dec-scale">Scale</label>
            <select
              id="wb-dec-scale"
              className="wb-select"
              value={scale}
              onChange={(e) => setScale(e.target.value)}
            >
              <option value="choice">Choice</option>
              <option value="boolean">Boolean</option>
              <option value="ordinal">Ordered scale</option>
            </select>
          </div>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-dec-abstain">Abstention choice</label>
            <select
              id="wb-dec-abstain"
              className="wb-select"
              value={abstain}
              onChange={(e) => setAbstain(e.target.value)}
            >
              <option value="">None</option>
              {parsedChoices.map((s, i) => (
                <option key={i} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="wb-field">
          <label className="wb-label" htmlFor="wb-dec-choices">
            <span>Choices (one per line)</span>
            <span className="wb-muted wb-tabular">{parsedChoices.length} choices</span>
          </label>
          <textarea
            id="wb-dec-choices"
            className="wb-textarea"
            rows={4}
            value={choicesRaw}
            onChange={(e) => setChoicesRaw(e.target.value)}
            placeholder={'Approve\nNeeds revision\nReject'}
          />
          {parsedChoices.length > 0 && (
            <div className="wb-row" style={{ marginTop: 4 }}>
              {parsedChoices.map((c, idx) => (
                <span key={idx} className={`wb-badge${abstain === c ? ' warn' : ''}`}>
                  {c}
                  {abstain === c ? ' (abstain)' : ''}
                </span>
              ))}
            </div>
          )}
        </div>

        {method === 'rules' && (
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-dec-contains">Contains (binary match)</label>
            <input
              id="wb-dec-contains"
              className="wb-input wb-mono"
              value={contains}
              onChange={(e) => setContains(e.target.value)}
              placeholder="Exact substring to match in evidence…"
            />
          </div>
        )}

        <div className="wb-row-between">
          <p className="wb-hint">Only adapter-returned distributions are shown — never estimated.</p>
          <button
            type="button"
            className="wb-btn wb-btn-primary"
            disabled={busy}
            onClick={() => void submit()}
          >
            <Play size={14} weight="fill" />
            <span>{busy ? 'Evaluating…' : 'Run decision'}</span>
          </button>
        </div>

        <ErrorNote error={error} />
      </section>

      <aside className="wb-surface wb-stack" aria-label="Decision results" aria-live="polite">
        <div className="wb-section-head">
          <h2 className="wb-section-title">
            <Scales size={16} />
            <span>Results</span>
          </h2>
          {job && (
            <span className={`wb-badge ${job.state === 'completed' ? 'ok' : 'accent'}`}>
              {job.state}
            </span>
          )}
        </div>

        {!job ? (
          <Empty
            icon={<CheckCircle size={20} />}
            title="Ready to evaluate"
            text="Configure your evidence, question, and candidate choices on the left, then run the decision."
          />
        ) : (
          <>
            {distribution && (
              <div className="wb-dist-bars" aria-label="Adapter probability distribution">
                <div style={{ fontSize: 'var(--text-meta)', fontWeight: 600, color: 'var(--ink-3)', marginBottom: 2 }}>
                  Adapter probability distribution
                </div>
                {distribution.map((item) => {
                  const pct = Math.max(0, Math.min(100, item.prob * 100));
                  return (
                    <div key={item.label} className="wb-dist-row">
                      <div className="wb-dist-label">
                        <span>{item.label}</span>
                        <span className="wb-mono wb-tabular">{pct.toFixed(1)}%</span>
                      </div>
                      <div className="wb-dist-track">
                        <div className="wb-dist-fill" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <JobFeedback job={job} />
            <ResultMeta result={job.result} />
          </>
        )}
      </aside>
    </div>
  );
}
