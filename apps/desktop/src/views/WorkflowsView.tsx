import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChatText,
  FlowArrow,
  Microphone,
  Play,
  Plus,
  Scales,
  SpeakerHigh,
  Trash,
} from '@phosphor-icons/react';
import { api } from '../api';
import { Empty, ErrorNote, JobFeedback, ResultMeta } from '../ui';
import { errMsg, task, usePollJob, type AssetRec, type Job } from '../types';

type WfOp = 'chat' | 'decision' | 'audio.transcribe' | 'audio.synthesize';

interface WfStep {
  operation: WfOp;
  instruction: string;
  model: string;
  question: string;
  choices: string;
  when: string;
  retries: 0 | 1;
}

function newStep(operation: WfOp): WfStep {
  return {
    operation,
    instruction: '',
    model: '',
    question: operation === 'decision' ? '…' : '',
    choices: operation === 'decision' ? 'yes\nno' : '',
    when: '',
    retries: 0,
  };
}

export function WorkflowsView(): React.JSX.Element {
  const [steps, setSteps] = useState<WfStep[]>([newStep('chat')]);
  const [goal, setGoal] = useState('');
  const [audioAsset, setAudioAsset] = useState('');
  const [assets, setAssets] = useState<AssetRec[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = usePollJob(jobId);

  useEffect(() => {
    api<AssetRec[]>('/assets')
      .then(setAssets)
      .catch(() => {});
  }, []);

  const validation =
    steps.length === 0
      ? 'Add at least one step.'
      : steps.length > 8
        ? 'Workflows support up to 8 steps.'
        : steps.some(
              (s) =>
                s.operation === 'decision' &&
                s.choices
                  .split('\n')
                  .map((c) => c.trim())
                  .filter(Boolean).length < 2,
            )
          ? 'Every decision step needs at least two choices.'
          : null;

  function patch(i: number, p: Partial<WfStep>): void {
    setSteps((prev) => prev.map((s, j) => (j === i ? { ...s, ...p } : s)));
  }

  function move(i: number, d: -1 | 1): void {
    setSteps((prev) => {
      const n = [...prev];
      [n[i], n[i + d]] = [n[i + d], n[i]];
      return n;
    });
  }

  async function submit(): Promise<void> {
    if (validation) {
      setError(validation);
      return;
    }
    if (!goal.trim()) {
      setError('Describe the workflow goal.');
      return;
    }
    const needsAudio = steps.some((s) => s.operation === 'audio.transcribe');
    if (needsAudio && !audioAsset) {
      setError('Pick an audio asset for the transcribe step.');
      return;
    }
    const apiSteps = steps.map((s) => ({
      operation: s.operation,
      ...(s.instruction.trim() ? { instruction: s.instruction.trim() } : {}),
      ...(s.model.trim() ? { model: s.model.trim() } : {}),
      ...(s.operation === 'decision'
        ? {
            options: {
              method: 'structured',
              question: s.question.trim() || '…',
              choices: s.choices
                .split('\n')
                .map((c) => c.trim())
                .filter(Boolean),
            },
          }
        : {}),
      ...(s.when.trim() ? { when: { equals: s.when.trim() } } : {}),
      ...(s.retries ? { retries: s.retries } : {}),
    }));
    setBusy(true);
    setError(null);
    try {
      const j = await api<Job>(
        '/jobs',
        task('workflow', goal.trim(), {
          options: { version: 1, steps: apiSteps },
          ...(needsAudio ? { assets: [audioAsset] } : {}),
        }),
      );
      setJobId(j.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const needsAudio = steps.some((s) => s.operation === 'audio.transcribe');

  return (
    <div className="wb-split-wide">
      <section className="wb-stack" aria-label="Workflow step editor">
        <div className="wb-surface wb-stack">
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-wf-goal">
              <span>Workflow goal</span>
              <span className="wb-badge wb-tabular">{steps.length} / 8 steps</span>
            </label>
            <textarea
              id="wb-wf-goal"
              className="wb-textarea"
              rows={2}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="Describe what these ordered steps should accomplish…"
            />
          </div>

          <div className="wb-row-between">
            <div className="wb-row" role="group" aria-label="Add starter step">
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-xs"
                disabled={steps.length >= 8}
                onClick={() => setSteps((prev) => [...prev, newStep('chat')])}
              >
                <Plus size={12} weight="bold" />
                <ChatText size={13} />
                <span>Text</span>
              </button>
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-xs"
                disabled={steps.length >= 8}
                onClick={() => setSteps((prev) => [...prev, newStep('decision')])}
              >
                <Plus size={12} weight="bold" />
                <Scales size={13} />
                <span>Decision</span>
              </button>
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-xs"
                disabled={steps.length >= 8}
                onClick={() => setSteps((prev) => [...prev, newStep('audio.transcribe')])}
              >
                <Plus size={12} weight="bold" />
                <Microphone size={13} />
                <span>Voice</span>
              </button>
              <button
                type="button"
                className="wb-btn wb-btn-secondary wb-btn-xs"
                disabled={steps.length >= 8}
                onClick={() => setSteps((prev) => [...prev, newStep('audio.synthesize')])}
              >
                <Plus size={12} weight="bold" />
                <SpeakerHigh size={13} />
                <span>Speak</span>
              </button>
            </div>

            <button
              type="button"
              className="wb-btn wb-btn-primary wb-btn-sm"
              disabled={busy}
              onClick={() => void submit()}
            >
              <Play size={14} weight="fill" />
              <span>{busy ? 'Running…' : 'Run workflow'}</span>
            </button>
          </div>

          {needsAudio && (
            <div className="wb-field">
              <label className="wb-label" htmlFor="wb-wf-audio">Audio asset for transcription step</label>
              <select
                id="wb-wf-audio"
                className="wb-select"
                value={audioAsset}
                onChange={(e) => setAudioAsset(e.target.value)}
                aria-label="Workflow audio asset"
              >
                <option value="">Choose an audio asset…</option>
                {(assets ?? [])
                  .filter((a) => a.mime.startsWith('audio/'))
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </div>
          )}

          {validation && <ErrorNote error={validation} />}
          <ErrorNote error={error} />
        </div>

        <ol className="wb-pipeline">
          {steps.map((s, i) => (
            <li key={i} className="wb-pipeline-step">
              <span className="wb-pipeline-num" aria-hidden="true">
                {i + 1}
              </span>
              <div className="wb-card wb-stack">
                <div className="wb-row-between">
                  <div className="wb-row">
                    <strong style={{ fontSize: 13 }}>Stage {i + 1}</strong>
                    <select
                      className="wb-select"
                      style={{ width: 'auto', padding: '4px 10px', fontSize: 12.5 }}
                      value={s.operation}
                      onChange={(e) => patch(i, newStep(e.target.value as WfOp))}
                      aria-label={`Step ${i + 1} operation`}
                    >
                      <option value="chat">chat</option>
                      <option value="decision">decision</option>
                      <option value="audio.transcribe">audio.transcribe</option>
                      <option value="audio.synthesize">audio.synthesize</option>
                    </select>
                  </div>
                  <div className="wb-row" style={{ gap: 4 }}>
                    <button
                      type="button"
                      className="wb-btn wb-btn-ghost wb-btn-icon"
                      aria-label={`Move step ${i + 1} up`}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      className="wb-btn wb-btn-ghost wb-btn-icon"
                      aria-label={`Move step ${i + 1} down`}
                      disabled={i === steps.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      type="button"
                      className="wb-btn wb-btn-ghost wb-btn-icon"
                      aria-label={`Remove step ${i + 1}`}
                      disabled={steps.length <= 1}
                      onClick={() => setSteps((prev) => prev.filter((_, j) => j !== i))}
                    >
                      <Trash size={14} />
                    </button>
                  </div>
                </div>

                <div className="wb-field">
                  <label className="wb-label" htmlFor={`wb-wf-inst-${i}`}>Instruction</label>
                  <textarea
                    id={`wb-wf-inst-${i}`}
                    className="wb-textarea"
                    rows={2}
                    value={s.instruction}
                    onChange={(e) => patch(i, { instruction: e.target.value })}
                    placeholder="Optional guidance for this stage…"
                  />
                </div>

                {s.operation === 'decision' && (
                  <div className="wb-grid-2">
                    <div className="wb-field">
                      <label className="wb-label" htmlFor={`wb-wf-q-${i}`}>Question</label>
                      <input
                        id={`wb-wf-q-${i}`}
                        className="wb-input"
                        value={s.question}
                        onChange={(e) => patch(i, { question: e.target.value })}
                      />
                    </div>
                    <div className="wb-field">
                      <label className="wb-label" htmlFor={`wb-wf-ch-${i}`}>Choices (one per line)</label>
                      <textarea
                        id={`wb-wf-ch-${i}`}
                        className="wb-textarea"
                        rows={2}
                        value={s.choices}
                        onChange={(e) => patch(i, { choices: e.target.value })}
                      />
                    </div>
                  </div>
                )}

                <div className="wb-grid-3">
                  <div className="wb-field">
                    <label className="wb-label" htmlFor={`wb-wf-m-${i}`}>Pin model</label>
                    <input
                      id={`wb-wf-m-${i}`}
                      className="wb-input wb-mono"
                      value={s.model}
                      onChange={(e) => patch(i, { model: e.target.value })}
                      placeholder="Auto"
                    />
                  </div>
                  <div className="wb-field">
                    <label className="wb-label" htmlFor={`wb-wf-w-${i}`}>Only when previous equals</label>
                    <input
                      id={`wb-wf-w-${i}`}
                      className="wb-input"
                      value={s.when}
                      onChange={(e) => patch(i, { when: e.target.value })}
                      placeholder="Optional condition"
                    />
                  </div>
                  <div className="wb-field">
                    <label className="wb-label" htmlFor={`wb-wf-r-${i}`}>Retries</label>
                    <select
                      id={`wb-wf-r-${i}`}
                      className="wb-select"
                      value={s.retries}
                      onChange={(e) => patch(i, { retries: Number(e.target.value) as 0 | 1 })}
                      aria-label={`Step ${i + 1} retries`}
                    >
                      <option value={0}>0 retries</option>
                      <option value={1}>1 retry</option>
                    </select>
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <aside className="wb-surface wb-stack" aria-label="Workflow run" aria-live="polite">
        <div className="wb-section-head">
          <h2 className="wb-section-title">
            <FlowArrow size={16} />
            <span>Pipeline run</span>
          </h2>
          {job && (
            <span className={`wb-badge ${job.state === 'completed' ? 'ok' : 'accent'}`}>
              {job.state}
            </span>
          )}
        </div>
        {!job ? (
          <Empty
            icon={<FlowArrow size={20} />}
            title="No workflow run yet"
            text="Chain text, decision, voice, and speech stages on the left, then execute them sequentially."
          />
        ) : (
          <>
            <JobFeedback job={job} markdown />
            <ResultMeta result={job.result} />
          </>
        )}
      </aside>
    </div>
  );
}
