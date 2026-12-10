import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  CheckCircle,
  ClockCounterClockwise,
  CopySimple,
  MagnifyingGlass,
  Queue,
  Stop,
  WarningOctagon,
  X,
} from '@phosphor-icons/react';
import { api } from '../api';
import { CopyButton, Empty, ErrorNote, JobFeedback, ResultMeta, SkeletonList, useToast } from '../ui';
import { assetOf, errMsg, isActive, type Job } from '../types';

export type RunFilter = 'all' | 'queue' | 'outputs' | 'issues';

export function RunsView({
  initial = 'all',
  waitingIds = [],
}: {
  initial?: RunFilter;
  waitingIds?: string[];
}): React.JSX.Element {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [older, setOlder] = useState<Job[]>([]);
  const [end, setEnd] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [group, setGroup] = useState<RunFilter>(initial);

  const load = useCallback(async () => {
    try {
      setJobs(await api<Job[]>('/jobs'));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(load, 1800);
    return () => clearInterval(timer);
  }, [load]);

  const recent = jobs || [];
  const loaded = new Map(recent.map((j) => [j.id, j]));
  for (const j of older) if (!loaded.has(j.id)) loaded.set(j.id, j);

  const cursor = older.at(-1)?.id || recent[199]?.id;

  async function loadOlder() {
    if (!cursor) return;
    setLoadingOlder(true);
    try {
      const page = await api<Job[]>('/jobs?before=' + encodeURIComponent(cursor));
      setOlder((previous) => [...previous, ...page]);
      setEnd(page.length < 200);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoadingOlder(false);
    }
  }

  const allValues = Array.from(loaded.values());
  const groups: {
    id: RunFilter;
    label: string;
    icon: React.ReactNode;
    match: (job: Job) => boolean;
  }[] = [
    { id: 'all', label: 'All runs', icon: <ClockCounterClockwise size={13} />, match: () => true },
    { id: 'queue', label: 'Queue', icon: <Queue size={13} />, match: isActive },
    {
      id: 'outputs',
      label: 'Outputs',
      icon: <CheckCircle size={13} />,
      match: (j) => j.state === 'completed' && Boolean(j.output || assetOf(j)),
    },
    {
      id: 'issues',
      label: 'Issues',
      icon: <WarningOctagon size={13} />,
      match: (j) => ['failed', 'interrupted', 'cancelled', 'canceled'].includes(j.state),
    },
  ];

  const category = groups.find((g) => g.id === group)!;
  const needle = filter.trim().toLowerCase();
  const shown = allValues.filter(
    (j) =>
      category.match(j) &&
      [j.operation, j.state, j.prompt, j.phase, j.model]
        .join(' ')
        .toLowerCase()
        .includes(needle),
  );

  if (group === 'queue') {
    const rank = (j: Job) =>
      j.state !== 'queued'
        ? -1
        : waitingIds.includes(j.id)
          ? waitingIds.indexOf(j.id)
          : Infinity;
    shown.sort((a, b) => rank(a) - rank(b) || a.created.localeCompare(b.created));
  }

  return (
    <section className="wb-stack" aria-label="Runs">
      <div className="wb-toolbar">
        <div className="wb-segmented" role="group" aria-label="Run filters">
          {groups.map((g) => (
            <button
              key={g.id}
              type="button"
              className="wb-seg-btn"
              aria-pressed={group === g.id}
              onClick={() => setGroup(g.id)}
            >
              {g.icon}
              <span>{g.label}</span>
              {jobs && <span className="wb-seg-count">{allValues.filter(g.match).length}</span>}
            </button>
          ))}
        </div>

        <div className="wb-row" style={{ flex: 1, justifyContent: 'flex-end', minWidth: 220 }}>
          <div className="wb-search-wrap" style={{ maxWidth: 320 }}>
            <MagnifyingGlass size={14} className="wb-search-icon" aria-hidden="true" />
            <input
              className="wb-input"
              type="search"
              aria-label="Find a run"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search prompt, model, or state…"
            />
            {filter && (
              <button
                type="button"
                className="wb-search-clear"
                aria-label="Clear filter"
                onClick={() => setFilter('')}
              >
                <X size={12} weight="bold" />
              </button>
            )}
          </div>
          <button
            type="button"
            className="wb-btn wb-btn-secondary wb-btn-sm"
            onClick={() => void load()}
          >
            <ArrowsClockwise size={14} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <ErrorNote error={error} />

      {!jobs ? (
        <SkeletonList count={4} />
      ) : !shown.length ? (
        <Empty
          icon={<ClockCounterClockwise size={20} />}
          title={
            needle
              ? 'No matching runs'
              : group === 'queue'
                ? 'Queue is clear'
                : group === 'outputs'
                  ? 'No completed outputs yet'
                  : group === 'issues'
                    ? 'No failed or interrupted runs'
                    : 'No runs recorded yet'
          }
          text={
            needle
              ? 'Try clearing your search query or switching filter tabs.'
              : group === 'queue'
                ? 'Finished work appears under Outputs. Submit a task in Workbench or Media to start a run.'
                : 'Completed tasks and media renders are durably stored here with full provenance.'
          }
        />
      ) : (
        <ol className="wb-list">
          {shown.map((j) => (
            <RunRow
              key={j.id}
              job={j}
              position={group === 'queue' ? waitingIds.indexOf(j.id) + 1 : 0}
              onChanged={load}
            />
          ))}
        </ol>
      )}

      {group !== 'queue' && cursor && !end && (
        <div className="wb-row" style={{ justifyContent: 'center', marginTop: 8 }}>
          <button
            type="button"
            className="wb-btn wb-btn-secondary wb-btn-sm"
            disabled={loadingOlder}
            onClick={() => void loadOlder()}
          >
            {loadingOlder ? 'Loading older runs…' : 'Load older runs'}
          </button>
        </div>
      )}
    </section>
  );
}

function RunRow({
  job,
  position,
  onChanged,
}: {
  job: Job;
  position: number;
  onChanged: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cloned, setCloned] = useState(false);
  const toast = useToast();

  async function action(name: 'cancel' | 'clone') {
    setError(null);
    setBusy(true);
    try {
      await api(`/jobs/${job.id}/${name}`, {});
      if (name === 'clone') {
        setCloned(true);
        toast.push('Run cloned and submitted', 'ok');
      } else {
        toast.push('Stop requested');
      }
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const asset = assetOf(job);

  return (
    <li className="wb-card wb-run-card" data-state={job.state}>
      <div className="wb-row-between">
        <p className="wb-run-prompt">{job.prompt || job.operation}</p>
        {position > 0 && job.state === 'queued' && (
          <span className="wb-badge warn wb-tabular">Queue #{position}</span>
        )}
      </div>

      <JobFeedback job={job} markdown={job.operation === 'chat' || job.operation === 'vision' || job.operation === 'knowledge'} />

      <div className="wb-row">
        {isActive(job) && (
          <button
            type="button"
            className="wb-btn wb-btn-danger wb-btn-xs"
            disabled={busy}
            onClick={() => void action('cancel')}
          >
            <Stop size={13} weight="fill" />
            <span>Stop</span>
          </button>
        )}
        {job.output && (!asset || job.output !== 'Artifact created.') && (
          <CopyButton text={job.output} label="Copy text" size="xs" />
        )}
        <button
          type="button"
          className="wb-btn wb-btn-ghost wb-btn-xs"
          disabled={busy}
          onClick={() => void action('clone')}
        >
          <CopySimple size={13} />
          <span>Clone as new</span>
        </button>
        {cloned && (
          <span className="wb-badge ok" role="status">
            New run submitted
          </span>
        )}
      </div>

      <ResultMeta result={job.result} />
      <ErrorNote error={error} />
    </li>
  );
}
