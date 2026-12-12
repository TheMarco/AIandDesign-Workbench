import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ArrowsClockwise,
  CaretRight,
  CaretUp,
  CaretDoubleDown,
  CaretDoubleUp,
  CheckCircle,
  ClockCounterClockwise,
  CopySimple,
  MagnifyingGlass,
  Queue,
  Selection,
  Stop,
  Trash,
  WarningOctagon,
  X,
} from '@phosphor-icons/react';
import { api } from '../api';
import { MediaOutput } from '../MediaOutput';
import { opLabel, RunActivity, statusKeyOf, statusLabelOf } from '../RunActivity';
import { useDialogLightDismiss } from '../theme';
import { CopyButton, Empty, ErrorNote, MarkdownContent, ResultMeta, SkeletonList, useToast } from '../ui';
import { assetOf, errMsg, fmtRelative, friendlyModelName, isActive, type Job } from '../types';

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
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Job[]>([]);
  // An earlier poll or "Load older" request can finish after a deletion.
  const removed = useRef(new Set<string>());
  const toast = useToast();
  // Keep disclosure state across polling, reordering and temporary filters.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  function setRowsOpen(rows: Job[], open: boolean) {
    setExpanded((previous) => {
      const next = new Set(previous);
      for (const row of rows) {
        if (open) next.add(row.id);
        else next.delete(row.id);
      }
      return next;
    });
  }

  const load = useCallback(async () => {
    try {
      const latest = await api<Job[]>('/jobs');
      setJobs(latest.filter((job) => !removed.current.has(job.id)));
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
      setOlder((previous) => [...previous, ...page.filter((job) => !removed.current.has(job.id))]);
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

  const openCount = shown.filter((job) => expanded.has(job.id)).length;
  const finished = shown.filter((job) => !isActive(job));
  const selected = finished.filter((job) => selection?.has(job.id));

  async function deleteEntries() {
    const ids = pendingDelete.map((job) => job.id);
    await api('/activity/delete', { ids });
    ids.forEach((id) => removed.current.add(id));
    const keep = (job: Job) => !removed.current.has(job.id);
    setJobs((previous) => previous?.filter(keep) ?? null);
    setOlder((previous) => previous.filter(keep));
    setRowsOpen(pendingDelete, false);
    setPendingDelete([]);
    setSelection(null);
    toast.push(ids.length === 1 ? 'Run deleted from Activity' : `${ids.length} runs deleted from Activity`, 'ok');
    void load();
  }

  return (
    <section className="wb-stack" aria-label="Runs">
      <div className="wb-toolbar wb-runs-toolbar">
        <div className="wb-segmented" role="group" aria-label="Run filters">
          {groups.map((g) => (
            <button
              key={g.id}
              type="button"
              className="wb-seg-btn"
              aria-pressed={group === g.id}
              onClick={() => { setGroup(g.id); setSelection(null); }}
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
              onChange={(e) => { setFilter(e.target.value); setSelection(null); }}
              placeholder="Search runs…"
            />
            {filter && (
              <button
                type="button"
                className="wb-search-clear"
                aria-label="Clear filter"
                onClick={() => { setFilter(''); setSelection(null); }}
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

      {selection ? (
        <div className="wb-row-between wb-run-list-controls">
          <label className="wb-run-select">
            <input
              type="checkbox"
              aria-label="Select all visible finished runs"
              ref={(box) => { if (box) box.indeterminate = selected.length > 0 && selected.length < finished.length; }}
              checked={finished.length > 0 && selected.length === finished.length}
              onChange={(e) => setSelection(new Set(e.target.checked ? finished.map((j) => j.id) : []))}
            />
            Select all finished ({selected.length} of {finished.length})
          </label>
          <div className="wb-row">
            <button type="button" className="wb-btn wb-btn-ghost wb-btn-sm" onClick={() => setSelection(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="wb-btn wb-btn-danger wb-btn-sm"
              disabled={!selected.length}
              onClick={() => setPendingDelete(selected)}
            >
              <Trash aria-hidden="true" /> Delete selected
            </button>
          </div>
        </div>
      ) : shown.length > 1 && (
        <div className="wb-row-between wb-run-list-controls">
          <span className="wb-muted wb-text-small wb-tabular">{shown.length} runs</span>
          <div className="wb-row">
            {finished.length > 1 && (
              <button
                type="button"
                className="wb-btn wb-btn-ghost wb-btn-xs"
                onClick={() => setSelection(new Set())}
              >
                <Selection aria-hidden="true" /> Select
              </button>
            )}
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-btn-xs"
              disabled={openCount === shown.length}
              onClick={() => setRowsOpen(shown, true)}
            >
              <CaretDoubleDown aria-hidden="true" /> Expand all
            </button>
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-btn-xs"
              disabled={openCount === 0}
              onClick={() => setRowsOpen(shown, false)}
            >
              <CaretDoubleUp aria-hidden="true" /> Collapse all
            </button>
          </div>
        </div>
      )}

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
                    : 'No runs in Activity'
          }
          text={
            needle
              ? 'Try clearing your search query or switching filter tabs.'
              : group === 'queue'
                ? 'Finished work appears under Outputs. Submit a task in Workbench or Media to start a run.'
                : 'New runs will appear here. You can still find saved conversations in Chat and generated files in media history.'
          }
        />
      ) : (
        <ol className="wb-list">
          {shown.map((j) => (
            <RunRow
              key={j.id}
              job={j}
              selected={selection?.has(j.id)}
              onSelect={(checked) => {
                const next = new Set(selection);
                if (checked) next.add(j.id);
                else next.delete(j.id);
                setSelection(next);
              }}
              onDelete={() => setPendingDelete([j])}
              open={expanded.has(j.id)}
              onOpenChange={(open) => setRowsOpen([j], open)}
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
      {pendingDelete.length > 0 && (
        <DeleteActivityDialog
          entries={pendingDelete}
          onCancel={() => setPendingDelete([])}
          onConfirm={deleteEntries}
        />
      )}
    </section>
  );
}

function DeleteActivityDialog({ entries, onCancel, onConfirm }: {
  entries: Job[];
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const description = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDialogLightDismiss(ref, !busy);
  useEffect(() => { ref.current?.showModal(); }, []);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <dialog ref={ref} className="wb-dialog wb-delete-activity" aria-labelledby={heading}
      aria-describedby={description} onCancel={(e) => { if (busy) e.preventDefault(); }}
      onClose={onCancel} {...({ closedby: busy ? 'none' : 'any' } as Record<string, string>)}>
      <header className="wb-dialog-head">
        <h2 id={heading}>Delete {entries.length === 1 ? 'this run' : `${entries.length} runs`} from Activity?</h2>
      </header>
      <div className="wb-dialog-body wb-stack">
        <ul className="wb-delete-preview">
          {entries.map((job) => <li key={job.id}>{job.prompt?.trim().slice(0, 160) || opLabel(job.operation)}</li>)}
        </ul>
        <p id={description}>
          This permanently removes {entries.length === 1 ? 'the entry' : 'these entries'} from Activity.
          Chats, generated files, and the underlying run records stay on this Mac.
        </p>
        <ErrorNote error={error} />
        <div className="wb-row">
          <button autoFocus type="button" className="wb-btn wb-btn-secondary" disabled={busy} onClick={() => ref.current?.close()}>
            Cancel
          </button>
          <button type="button" className="wb-btn wb-btn-danger" disabled={busy} onClick={() => void confirm()}>
            <Trash aria-hidden="true" /> {busy ? 'Deleting…' : 'Delete from Activity'}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function RunSection({
  label, initiallyOpen = true, children,
}: {
  label: string;
  initiallyOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const id = useId();
  return (
    <div className="wb-run-section">
      <button
        type="button"
        className="wb-run-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <CaretRight aria-hidden="true" weight="bold" />
        {label}
      </button>
      <div id={id} hidden={!open} className="wb-run-content">
        {open && children}
      </div>
    </div>
  );
}

function RunRow({
  job,
  selected,
  onSelect,
  onDelete,
  open,
  onOpenChange,
  position,
  onChanged,
}: {
  job: Job;
  selected?: boolean;
  onSelect: (checked: boolean) => void;
  onDelete: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  position: number;
  onChanged: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cloned, setCloned] = useState(false);
  const toast = useToast();
  const toggle = useRef<HTMLButtonElement>(null);
  const bodyId = useId();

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
  const hasText = job.output && (!asset || job.output !== 'Artifact created.');
  const markdown = ['chat', 'vision', 'knowledge'].includes(job.operation);
  const status = statusKeyOf(job.state);
  const active = isActive(job);
  const operation = opLabel(job.operation);
  const title = job.prompt?.trim() || operation;
  const preview = title.length > 160 ? `${title.slice(0, 160)}…` : title;
  const badge = status === 'done' ? 'ok' : active ? (status === 'running' ? 'accent' : 'warn') : 'bad';

  return (
    <li className="wb-card wb-run-card" data-state={job.state} data-selected={selected}>
      <div className="wb-run-header">
        {!active && selected !== undefined && (
          <label className="wb-run-select">
            <input type="checkbox" aria-label={`Select run: ${preview}`} checked={selected}
              onChange={(e) => onSelect(e.target.checked)} />
          </label>
        )}
        <button
          ref={toggle}
          type="button"
          className="wb-run-toggle wb-run-summary"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => onOpenChange(!open)}
        >
          <CaretRight aria-hidden="true" weight="bold" />
          <span className="wb-run-heading">
            <span className="wb-run-title">{preview}</span>
            <span className="wb-run-byline">
              <span>{operation}</span>
              {active && job.phase && job.phase !== job.state && <span>{job.phase}</span>}
              {job.model && <span title={job.model}>{friendlyModelName(job.model)}</span>}
              <time dateTime={job.created} title={new Date(job.created).toLocaleString()}>
                {fmtRelative(job.created)}
              </time>
            </span>
          </span>
          <span className={`wb-badge wb-tabular ${badge}`}>
            {position > 0 && status === 'queued' ? `Queue #${position}` : statusLabelOf(status)}
          </span>
        </button>
        {active ? (
          <button
            type="button"
            className="wb-btn wb-btn-danger wb-btn-xs"
            disabled={busy}
            onClick={() => void action('cancel')}
          >
            <Stop size={13} weight="fill" />
            <span>Stop</span>
          </button>
        ) : selected === undefined && (
          <button type="button" className="wb-btn wb-btn-icon wb-btn-ghost wb-run-delete"
            disabled={busy} title="Delete from Activity" aria-label={`Delete from Activity: ${preview}`}
            onClick={onDelete}>
            <Trash size={17} aria-hidden="true" />
          </button>
        )}
      </div>
      <div id={bodyId} hidden={!open}>
        {open && (
          <div className="wb-run-body wb-stack-sm">
            <RunActivity job={job} />
            {job.prompt && (
              <RunSection label="Full prompt" initiallyOpen={false}>
                <p className="wb-run-prompt">{job.prompt}</p>
              </RunSection>
            )}
            {job.error && (
              <RunSection label="Error details">
                <ErrorNote error={job.error} />
              </RunSection>
            )}
            {asset && (
              <RunSection label={job.operation.startsWith('image.') ? 'Image' : 'Attachment'}>
                <MediaOutput assetId={asset} />
              </RunSection>
            )}
            {hasText && (
              <RunSection label={markdown ? 'Answer' : 'Text output'}>
                {markdown ? <MarkdownContent text={job.output} /> : <pre className="wb-output">{job.output}</pre>}
              </RunSection>
            )}
            <ResultMeta result={job.result} />
            <div className="wb-row">
              {hasText && <CopyButton text={job.output} label="Copy text" size="xs" />}
              <button
                type="button"
                className="wb-btn wb-btn-ghost wb-btn-xs"
                disabled={busy}
                onClick={() => void action('clone')}
              >
                <CopySimple size={13} />
                <span>Clone as new</span>
              </button>
              {cloned && <span className="wb-badge ok" role="status">New run submitted</span>}
              <button
                type="button"
                className="wb-btn wb-btn-ghost wb-btn-xs wb-run-close"
                onClick={() => {
                  onOpenChange(false);
                  toggle.current?.focus({ preventScroll: true });
                  toggle.current?.scrollIntoView({ block: 'nearest' });
                }}
              >
                <CaretUp weight="bold" aria-hidden="true" /> Collapse run
              </button>
            </div>
          </div>
        )}
      </div>
      <ErrorNote error={error} />
    </li>
  );
}
