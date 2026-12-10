import React, { useEffect, useState } from 'react';
import { ArrowCounterClockwise, Check, Eye, Scales, Trophy } from '@phosphor-icons/react';
import { api } from './api';
import { Empty, ErrorNote, MarkdownContent, StatusNotice, useToast } from './ui';
import { errMsg, friendlyModelName } from './types';

type Row = {
  model: string;
  fingerprint: string;
  samples: number;
  accuracy: number;
  meanMs: number;
};

export function Recommendations({ refresh }: { refresh?: string }) {
  const [report, setReport] = useState<{ current: string; previous: string[]; models: Row[] }>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();

  const load = () =>
    api('/recommendations')
      .then((res) => {
        setReport(res);
        setError(null);
      })
      .catch((e) => setError(errMsg(e)));

  useEffect(() => {
    void load();
  }, [refresh]);

  async function act(path: string, data: unknown, label: string) {
    setBusy(path);
    try {
      await api(path, data);
      await load();
      setError(null);
      toast.push(label, 'ok');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="wb-surface wb-stack" aria-label="Routing evidence">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <Trophy size={16} />
            <span>Routing evidence</span>
          </h2>
          <p className="wb-section-desc">
            Measured exact-match accuracy and latency from local comparisons on this Mac.
          </p>
        </div>
        {!!report?.previous.length && (
          <button
            type="button"
            className="wb-btn wb-btn-secondary wb-btn-sm"
            disabled={busy !== null}
            onClick={() => void act('/recommendations/rollback', {}, 'Restored previous preference')}
          >
            <ArrowCounterClockwise size={14} />
            <span>Restore previous preference</span>
          </button>
        )}
      </div>

      <ErrorNote error={error} />

      {report && !report.models.length ? (
        <Empty
          compact
          icon={<Trophy size={18} />}
          text="Run a comparison to measure accuracy and response time across your installed models."
        />
      ) : (
        <ul className="wb-list">
          {report?.models.map((r) => {
            const pct = Math.round(r.accuracy * 100);
            const preferred = report.current === r.model;
            return (
              <li key={r.fingerprint} className="wb-card wb-stack-sm">
                <div className="wb-row-between">
                  <div className="wb-row" style={{ gap: 8 }}>
                    <strong>{friendlyModelName(r.model)}</strong>
                    {preferred && <span className="wb-badge ok">Preferred for chat</span>}
                  </div>
                  <button
                    type="button"
                    className={`wb-btn wb-btn-sm ${preferred ? 'wb-btn-ghost' : 'wb-btn-secondary'}`}
                    disabled={preferred || busy !== null}
                    onClick={() =>
                      void act(
                        '/recommendations/apply',
                        { model: r.model, fingerprint: r.fingerprint },
                        `Set ${friendlyModelName(r.model)} as preferred for chat`,
                      )
                    }
                  >
                    {preferred ? <Check size={14} weight="bold" /> : null}
                    <span>{preferred ? 'Preferred' : 'Use for chat'}</span>
                  </button>
                </div>
                <div className="wb-row wb-tabular" style={{ gap: 14, fontSize: 12.25, color: 'var(--ink-2)' }}>
                  <span>
                    <strong style={{ color: 'var(--ink)' }}>{pct}%</strong> exact matches
                  </span>
                  <span>
                    <strong style={{ color: 'var(--ink)' }}>{(r.meanMs / 1000).toFixed(1)} s</strong> average
                  </span>
                  <span className="wb-muted">{r.samples} {r.samples === 1 ? 'case' : 'cases'}</span>
                </div>
                <div className="wb-dist-track">
                  <div className="wb-dist-fill" style={{ width: `${pct}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function BlindReview({ job }: { job: any }) {
  const [revealed, setRevealed] = useState(false);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  const rows = (job?.result?.results || [])
    .filter((r: any) => r.id)
    .sort((a: any, b: any) => a.id.localeCompare(b.id));

  if (rows.length < 2) return null;

  return (
    <section className="wb-surface wb-stack" aria-label="Blind review">
      <div className="wb-section-head">
        <div>
          <h2 className="wb-section-title">
            <Scales size={16} />
            <span>Blind review</span>
          </h2>
          <p className="wb-section-desc">
            {revealed
              ? 'Model identities revealed after recording your preference.'
              : 'Model identities are hidden until you vote for the stronger response.'}
          </p>
        </div>
        {revealed && (
          <span className="wb-badge ok">
            <Eye size={13} /> Revealed
          </span>
        )}
      </div>

      <div className="wb-grid-2">
        {rows.map((r: any, i: number) => {
          const isWinner = chosenId === r.id;
          return (
            <article
              key={r.id}
              className="wb-card wb-stack"
              style={isWinner ? { borderColor: 'var(--accent)', boxShadow: '0 0 0 2px var(--accent-soft)' } : undefined}
            >
              <div className="wb-row-between">
                <strong style={{ fontSize: 13.5 }}>
                  {revealed ? friendlyModelName(r.model) : `Answer ${i + 1}`}
                </strong>
                {isWinner && <span className="wb-badge accent">Selected</span>}
              </div>
              <div style={{ maxHeight: 280, overflowY: 'auto' }}>
                <MarkdownContent text={r.output || '(no output)'} />
              </div>
              <div style={{ marginTop: 'auto', paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                <button
                  type="button"
                  className={`wb-btn wb-btn-sm ${isWinner ? 'wb-btn-primary' : 'wb-btn-secondary'}`}
                  disabled={revealed}
                  onClick={async () => {
                    try {
                      await api('/evaluations/preference', { jobId: job.id, resultId: r.id });
                      setChosenId(r.id);
                      setRevealed(true);
                      setMessage('Preference saved and model identities revealed.');
                      setError(null);
                      toast.push('Blind review preference saved', 'ok');
                    } catch (e) {
                      setError(errMsg(e));
                    }
                  }}
                >
                  <Check size={14} weight="bold" />
                  <span>{isWinner ? 'Preferred answer' : 'Prefer this answer'}</span>
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <StatusNotice text={message} tone="ok" />
      <ErrorNote error={error} />
    </section>
  );
}
