import React, { useCallback, useEffect, useState } from 'react';
import {
  BookBookmark,
  CaretDown,
  ChatCircleDots,
  FileCode,
  FolderPlus,
  MagnifyingGlass,
  ShieldCheck,
  Trash,
} from '@phosphor-icons/react';
import { api, chooseDirectory } from '../api';
import { ProjectChecks } from '../LocalControls';
import { useWorkspaceMode } from '../theme';
import { Empty, ErrorNote, JobFeedback, SkeletonList, useToast } from '../ui';
import {
  basenameOf,
  errMsg,
  fmtDate,
  task,
  usePollJob,
  type Job,
  type KnowledgeHit,
  type KnowledgeSource,
} from '../types';

export function KnowledgeView(): React.JSX.Element {
  const { isPower } = useWorkspaceMode();
  const [answerId, setAnswerId] = useState<string | null>(null);
  const answer = usePollJob(answerId);
  const [sources, setSources] = useState<KnowledgeSource[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [hits, setHits] = useState<KnowledgeHit[] | null>(null);
  const [searchBusy, setSearchBusy] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      setSources(await api<KnowledgeSource[]>('/knowledge'));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function add(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const path = await chooseDirectory();
      if (path) {
        await api('/knowledge/add', { path });
        toast.push(`Indexed ${basenameOf(path)}`, 'ok');
      }
      await load();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string): Promise<void> {
    setError(null);
    try {
      await api('/knowledge/remove', { id });
      setSourceId(current => current === id ? '' : current);
      setHits(null);
      await load();
      toast.push('Knowledge source removed');
    } catch (e) {
      setError(errMsg(e));
    }
  }

  async function search(): Promise<void> {
    if (!query.trim()) {
      setError('Enter a search query.');
      return;
    }
    setSearchBusy(true);
    setError(null);
    try {
      setHits(
        await api<KnowledgeHit[]>('/knowledge/search', {
          query: query.trim(),
          ...(sourceId ? { sourceId } : {}),
        }),
      );
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSearchBusy(false);
    }
  }

  async function answerWith(id: string): Promise<void> {
    setError(null);
    try {
      const run = await api<Job>(
        '/jobs',
        task('knowledge', query.trim() || 'Answer from the selected source.', {
          options: { sourceId: id },
        }),
      );
      setAnswerId(run.id);
    } catch (e) {
      setError(errMsg(e));
    }
  }

  return (
    <div className="wb-split-wide">
      <section className="wb-stack-lg" aria-label="Knowledge sources">
        <div className="wb-surface wb-stack">
          <div className="wb-section-head">
            <div>
              <h2 className="wb-section-title">
                <BookBookmark size={16} />
                <span>Indexed folders</span>
              </h2>
              <p className="wb-section-desc">
                Grant specific project or document folders for local retrieval and scoped coding worktrees.
              </p>
            </div>
            <button
              type="button"
              className="wb-btn wb-btn-primary wb-btn-sm"
              disabled={busy}
              onClick={() => void add()}
            >
              <FolderPlus size={15} weight="bold" />
              <span>{busy ? 'Indexing…' : 'Add folder…'}</span>
            </button>
          </div>

          <ErrorNote error={error} />

          {answer && (
            <div className="wb-card wb-stack-sm">
              <div className="wb-section-title" style={{ fontSize: 13 }}>Grounded answer</div>
              <JobFeedback job={answer} markdown />
            </div>
          )}

          {!sources ? (
            <SkeletonList count={2} />
          ) : sources.length === 0 ? (
            <Empty
              icon={<FolderPlus size={20} />}
              title="No workspace folders indexed"
              text="Add a specific project or notes directory to search it locally and ground answers with citations."
              action={
                <button
                  type="button"
                  className="wb-btn wb-btn-secondary wb-btn-sm"
                  disabled={busy}
                  onClick={() => void add()}
                >
                  Add folder…
                </button>
              }
            />
          ) : (
            <ul className="wb-list">
              {sources.map((s) => (
                <li key={s.id} className="wb-card wb-stack-sm">
                  <div className="wb-row-between">
                    <div style={{ minWidth: 0 }}>
                      <div className="wb-row" style={{ gap: 8 }}>
                        <strong style={{ fontSize: 14 }}>{basenameOf(s.path)}</strong>
                        <span className="wb-badge wb-tabular">{s.files} files</span>
                      </div>
                      <div
                        className="wb-mono wb-muted"
                        style={{ fontSize: 11.75, marginTop: 3, wordBreak: 'break-all' }}
                      >
                        {s.path}
                      </div>
                    </div>
                    <time className="wb-muted" style={{ fontSize: 11.5 }} dateTime={s.updated}>
                      {fmtDate(s.updated)}
                    </time>
                  </div>
                  <div className="wb-row" style={{ paddingTop: 4 }}>
                    <button
                      type="button"
                      className="wb-btn wb-btn-secondary wb-btn-xs"
                      onClick={() => void answerWith(s.id)}
                    >
                      <ChatCircleDots size={13} />
                      <span>Ask with this source</span>
                    </button>
                    <button
                      type="button"
                      className="wb-btn wb-btn-danger wb-btn-xs"
                      onClick={() => void remove(s.id)}
                    >
                      <Trash size={13} />
                      <span>Remove</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {isPower ? (
          <ProjectChecks sources={sources || []} />
        ) : (
          <details className="wb-disclosure">
            <summary>
              <span className="wb-row" style={{ gap: 7 }}>
                <ShieldCheck size={15} />
                <span>Developer: Approved project check commands</span>
              </span>
              <CaretDown size={12} />
            </summary>
            <div className="wb-disclosure-body" style={{ padding: 0, border: 'none' }}>
              <ProjectChecks sources={sources || []} />
            </div>
          </details>
        )}
      </section>

      <aside className="wb-surface wb-stack" aria-label="Knowledge search">
        <div className="wb-section-head">
          <h2 className="wb-section-title">
            <MagnifyingGlass size={16} />
            <span>Search index</span>
          </h2>
          {hits && <span className="wb-badge wb-tabular">{hits.length} matches</span>}
        </div>

        <form
          className="wb-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-know-q">Query</label>
            <input
              id="wb-know-q"
              className="wb-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search code, notes, or ask a question…"
            />
          </div>
          <div className="wb-field">
            <label className="wb-label" htmlFor="wb-know-src">Scope</label>
            <select
              id="wb-know-src"
              className="wb-select"
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
            >
              <option value="">All indexed sources</option>
              {(sources ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {basenameOf(s.path)} — {s.path}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="wb-btn wb-btn-primary wb-btn-sm"
            disabled={searchBusy || !query.trim()}
          >
            <MagnifyingGlass size={14} weight="bold" />
            <span>{searchBusy ? 'Searching…' : 'Search'}</span>
          </button>
        </form>

        {!hits ? (
          <Empty
            compact
            icon={<FileCode size={18} />}
            text="Run a local index search to preview anchored file matches without invoking a model."
          />
        ) : hits.length === 0 ? (
          <Empty compact text="No matches found in the selected scope." />
        ) : (
          <ol className="wb-list">
            {hits.map((h) => (
              <li key={h.hash} className="wb-card wb-stack-sm" style={{ padding: 11 }}>
                <div className="wb-mono" style={{ fontSize: 11.75, fontWeight: 600, color: 'var(--accent)', wordBreak: 'break-all' }}>
                  {h.path}:{h.line}
                </div>
                <pre className="wb-output" style={{ maxHeight: 140, padding: '8px 10px' }}>
                  {h.text}
                </pre>
              </li>
            ))}
          </ol>
        )}
      </aside>
    </div>
  );
}
