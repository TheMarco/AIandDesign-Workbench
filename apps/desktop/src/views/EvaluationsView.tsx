import React, { useEffect, useState } from 'react';
import { ChartBar, CheckSquare, Play, Sliders } from '@phosphor-icons/react';
import { api } from '../api';
import { BlindReview, Recommendations } from '../Recommendations';
import { Empty, ErrorNote, JobFeedback, ResultMeta, SkeletonList } from '../ui';
import { errMsg, isActive, task, usePollJob, type Job, type Model } from '../types';
import {categories,categoryLabels} from '../../../../packages/contracts/routing';
import { BenchmarkNotebook } from '../BenchmarkNotebook';

function CalibrationSection(): React.JSX.Element {
  const [text, setText] = useState('');
  const [reports, setReports] = useState<Record<string, unknown>[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/calibrations')
      .then(setReports)
      .catch((e) => setError(errMsg(e)));
  }, []);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const report = await api('/calibrations', JSON.parse(text));
      setReports((prev) => [report, ...prev.filter((r) => r.id !== report.id)]);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="wb-surface wb-stack" aria-label="Probability calibration">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <Sliders size={16} />
            <span>Probability calibration</span>
          </h2>
          <p className="wb-section-desc">
            Import labeled examples with disjoint source groups and complete native or candidate probabilities.
          </p>
        </div>
        {reports.length > 0 && <span className="wb-badge wb-tabular">{reports.length} reports</span>}
      </div>

      <div className="wb-field">
        <label className="wb-label" htmlFor="wb-cal-json">Calibration dataset (JSON)</label>
        <textarea
          id="wb-cal-json"
          className="wb-textarea wb-mono"
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder='{"examples": [...]}'
        />
      </div>

      <div className="wb-row">
        <button
          type="button"
          className="wb-btn wb-btn-secondary wb-btn-sm"
          disabled={!text.trim() || busy}
          onClick={() => void submit()}
        >
          {busy ? 'Fitting…' : 'Fit and measure'}
        </button>
      </div>

      <ErrorNote error={error} />

      {reports.length > 0 && (
        <div className="wb-stack-sm">
          {reports.map((report) => (
            <ResultMeta
              key={String(report.id)}
              result={report}
              label={`Held-out calibration report · ${String(report.id).slice(0, 10)}`}
            />
          ))}
        </div>
      )}
    </section>
  );
}

const exampleChecks = [
  ['math', 'A train covers 60 miles in two hours. How many miles per hour is that? Return only the number.', '30'],
  ['programming', 'What does this Python expression evaluate to? Return only the integer. sum(i*i for i in range(5) if i % 2)', '10'],
  ['reasoning', 'Nina finishes before Sam. Sam finishes before Lee. Who is second? Return only their name.', 'Sam'],
  ['translation', 'Translate the English noun “book” into Spanish. Return one lowercase word, without an article.', 'libro'],
] as const;

export function EvaluationsView(): React.JSX.Element {
  const [models, setModels] = useState<Model[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [showAllModels, setShowAllModels] = useState(false);
  const [modelFilter, setModelFilter] = useState('');
  const [prompt, setPrompt] = useState('');
  const [category, setCategory] = useState('');
  const [expected, setExpected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = usePollJob(jobId);

  useEffect(() => {
    api<Model[]>('/models')
      .then(setModels)
      .catch(() => {});
  }, []);

  async function submit(): Promise<void> {
    if (!prompt.trim() || !expected.trim()) {
      setError('Enter both the task prompt and the expected answer.');
      return;
    }
    if (picked.length === 0) {
      setError('Pick at least one model to compare.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const j = await api<Job>(
        '/jobs',
        task('evaluation', prompt.trim(), {
          options: { models: picked, expected: expected.trim(), category: category || undefined },
        }),
      );
      setJobId(j.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const list = models ?? [];
  const chatModels = list.filter((m) => m.operations.includes('chat'));
  const baseModels = showAllModels || chatModels.length === 0 ? list : chatModels;
  const visibleModels = baseModels.filter((m) =>
    `${m.name} ${m.runtime}`.toLowerCase().includes(modelFilter.trim().toLowerCase()),
  );
  const available = visibleModels.filter((m) => m.available);

  return (
    <div className="wb-stack-lg">
      <div className="wb-row">
        <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm"
          onClick={() => document.getElementById('wb-performance-notebook')?.focus()}>Performance notebook</button>
      </div>
      <div className="wb-split-wide">
        <section className="wb-surface wb-stack" aria-label="Run a comparison">
          <div className="wb-section-head">
            <div>
              <h2 className="wb-section-title">
                <ChartBar size={16} />
                <span>Run a comparison</span>
              </h2>
              <p className="wb-section-desc">
                Evaluate multiple local models on the same prompt and reference answer to collect routing evidence.
              </p>
            </div>
          </div>

          {!prompt && !expected && (
            <div className="wb-row">
              <span className="wb-hint">Try an example</span>
              {exampleChecks.map(([topic,question,answer])=>(
                <button key={topic} type="button" className="wb-btn wb-btn-secondary wb-btn-xs"
                  onClick={()=>{setCategory(topic);setPrompt(question);setExpected(answer)}}>
                  {categoryLabels[topic]}
                </button>
              ))}
            </div>
          )}
          <label className="wb-field">
            <span className="wb-label">Routing category</span>
            <select className="wb-select" value={category} onChange={e=>setCategory(e.target.value)}>
              <option value="">Detect from prompt</option>
              {categories.filter(c=>c!=='vision').map(c=><option key={c} value={c}>{categoryLabels[c]}</option>)}
            </select>
          </label>
          <div className="wb-grid-2">
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-eval-prompt">Task prompt</label>
              <textarea
                id="wb-eval-prompt"
                className="wb-textarea"
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="What is two plus three? Reply with the number only."
              />
            </div>
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-eval-expected">Expected answer</label>
              <textarea
                id="wb-eval-expected"
                className="wb-textarea"
                rows={3}
                value={expected}
                onChange={(e) => setExpected(e.target.value)}
                placeholder="5"
              />
            </div>
          </div>

          <div className="wb-field">
            <div className="wb-label">
              <span>Models to compare ({picked.length} selected)</span>
              <div className="wb-row">
                {chatModels.length > 0 && chatModels.length < list.length && (
                  <button
                    type="button"
                    className="wb-btn wb-btn-ghost wb-btn-xs"
                    onClick={() => setShowAllModels((v) => !v)}
                  >
                    {showAllModels ? 'Chat models only' : `Show all (${list.length})`}
                  </button>
                )}
                {available.length > 0 && (
                  <button
                    type="button"
                    className="wb-btn wb-btn-ghost wb-btn-xs"
                    onClick={() => setPicked(available.map((m) => m.id))}
                  >
                    <CheckSquare size={13} />
                    <span>Select visible</span>
                  </button>
                )}
                {picked.length > 0 && (
                  <button
                    type="button"
                    className="wb-btn wb-btn-ghost wb-btn-xs"
                    onClick={() => setPicked([])}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {list.length > 6 && (
              <input
                className="wb-input"
                type="search"
                aria-label="Filter comparison models"
                placeholder="Filter models by name or runtime…"
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
                style={{ paddingTop: 6, paddingBottom: 6, fontSize: 'var(--text-small)' }}
              />
            )}

            {!models ? (
              <SkeletonList count={2} />
            ) : visibleModels.length === 0 ? (
              <Empty compact text="No models match this filter." />
            ) : (
              <div
                className="wb-grid-2"
                style={{ maxHeight: 280, overflowY: 'auto', paddingRight: 4 }}
              >
                {visibleModels.map((m) => {
                  const checked = picked.includes(m.id);
                  return (
                    <label
                      key={m.id}
                      className="wb-check-card"
                      style={checked ? { borderColor: 'var(--accent)', background: 'var(--accent-soft)' } : undefined}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setPicked((prev) =>
                            e.target.checked ? [...prev, m.id] : prev.filter((p) => p !== m.id),
                          )
                        }
                      />
                      <span style={{ minWidth: 0 }}>
                        <span className="wb-check-card-title">{m.name}</span>
                        <span className="wb-check-card-sub">
                          {m.runtime} · {m.available ? 'Available' : 'Unavailable'}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="wb-row">
            <button
              type="button"
              className="wb-btn wb-btn-primary"
              disabled={busy}
              onClick={() => void submit()}
            >
              <Play size={14} weight="fill" />
              <span>{busy ? 'Running comparison…' : 'Run comparison'}</span>
            </button>
          </div>
          <ErrorNote error={error} />
        </section>

        <aside className="wb-surface wb-stack" aria-label="Comparison results" aria-live="polite">
          <div className="wb-section-head">
            <h2 className="wb-section-title">Results</h2>
            {job && (
              <span className={`wb-badge ${job.state === 'completed' ? 'ok' : 'accent'}`}>
                {job.state}
              </span>
            )}
          </div>
          {!job ? (
            <Empty
              icon={<ChartBar size={20} />}
              title="No comparison run yet"
              text="Pick models on the left and run a prompt to inspect outputs side by side."
            />
          ) : (
            <>
              <JobFeedback job={job} />
              <ResultMeta result={job.result} />
            </>
          )}
        </aside>
      </div>

      <BlindReview key={job?.id} job={job} />

      <BenchmarkNotebook active={job ? isActive(job) : false} />

      <div className="wb-grid-2">
        <Recommendations refresh={job?.state} />
        <CalibrationSection />
      </div>
    </div>
  );
}
