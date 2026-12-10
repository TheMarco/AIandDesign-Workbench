import { useCallback, useEffect, useState } from 'react';
import { ArrowsClockwise, X } from '@phosphor-icons/react';
import { api } from './api';
import { errMsg } from './types';
import { ErrorNote } from './ui';
import type { StudioScreen } from './UserGuide';

interface SetupInfo {
  totalBytes: number;
  availableBytes: number;
  budgetBytes: number;
  modelDirectory: string;
  voiceReady: boolean;
  chatReady: boolean;
  lmConnected: boolean;
  llamaInstalled: boolean;
}

function gib(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
}

function ReadyBadge({ ready, readyText = 'Ready', notText = 'Not yet' }: { ready: boolean; readyText?: string; notText?: string }): React.JSX.Element {
  return <span className={`wb-badge ${ready ? 'ok' : 'warn'}`}>{ready ? readyText : notText}</span>;
}

export function SetupPanel({
  onScreen,
  onTopic,
  onDismiss,
}: {
  onScreen: (screen: StudioScreen) => void;
  onTopic: (id: string) => void;
  onDismiss: () => void;
}): React.JSX.Element {
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setInfo(await api<SetupInfo>('/setup'));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function refresh(): Promise<void> {
    setRefreshing(true);
    setError(null);
    try {
      await api('/runtimes/inspect', {});
      await load();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section className="wb-surface" aria-labelledby="setup-panel-title" aria-label="First-run setup">
      <div className="wb-row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h2 id="setup-panel-title" style={{ margin: 0 }}>Set up Workbench</h2>
          <p className="wb-hint" style={{ margin: '4px 0 0' }}>
            Pick one path to your first local result. Choose the models you want to install.
          </p>
        </div>
        <button
          type="button"
          className="wb-btn wb-btn-ghost wb-btn-sm"
          onClick={onDismiss}
          aria-label="Dismiss setup panel"
        >
          <X size={14} weight="bold" />
          <span>Dismiss</span>
        </button>
      </div>

      {loading ? (
        <p className="wb-hint" role="status">Checking this Mac…</p>
      ) : error && !info ? (
        <div>
          <ErrorNote error={error} />
          <div className="wb-row" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-sm"
              onClick={() => void refresh()}
              disabled={refreshing}
            >
              <ArrowsClockwise size={14} />
              <span>{refreshing ? 'Retrying…' : 'Retry'}</span>
            </button>
          </div>
        </div>
      ) : (
        <div>
          <div className="wb-row" style={{ marginTop: 8 }} aria-label="Setup status">
            <ReadyBadge ready={Boolean(info?.chatReady)} readyText="Chat model found" notText="Chat model needed" />
            <ReadyBadge ready={Boolean(info?.voiceReady)} readyText="System voice available" notText="System voice unavailable" />
            <ReadyBadge
              ready={Boolean(info?.lmConnected)}
              readyText="LM Studio connected"
              notText="LM Studio off"
            />
            <ReadyBadge
              ready={Boolean(info?.llamaInstalled)}
              readyText="Standalone chat runner found"
              notText="Standalone chat runner missing"
            />
          </div>
          <p className="wb-hint wb-tabular" style={{ margin: '8px 0 0' }}>
            Memory {gib(info?.availableBytes ?? NaN)} available of {gib(info?.totalBytes ?? NaN)} ·
            model budget {gib(info?.budgetBytes ?? NaN)} · folder {info?.modelDirectory || '—'}
          </p>
          {info && !info.llamaInstalled && (
            <p className="wb-hint" style={{ margin: '4px 0 0' }}>
              For standalone chat, install llama.cpp and choose a GGUF model.
              The standalone chat guide walks through both.
            </p>
          )}
          {error && <ErrorNote error={error} />}

          <div className="wb-row" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-btn-sm"
              onClick={() => void refresh()}
              disabled={refreshing}
            >
              <ArrowsClockwise size={14} />
              <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
            </button>
          </div>
        </div>
      )}
      <ol className="wb-setup-paths" style={{ margin: '12px 0 0', paddingLeft: 20 }}>
        <li>
          <strong>Speak a sentence.</strong> Built-in macOS voices, no download.{' '}
          <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs" onClick={() => onScreen('media')}>
            Media
          </button>{' '}
          <span className="wb-hint">then Speak.</span>
        </li>
        <li>
          <strong>Chat with LM Studio.</strong> Fastest if LM Studio already runs.{' '}
          <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs" onClick={() => onTopic('connect-lm-studio-for-chat')}>
            Guide
          </button>{' '}
          <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs" onClick={() => onScreen('connections')}>
            Connections
          </button>{' '}
          <span className="wb-hint">to inspect.</span>
        </li>
        <li>
          <strong>Chat without LM Studio.</strong> Install the runner, then pick a starter GGUF.{' '}
          <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs" onClick={() => onTopic('run-text-models-without-lm-studio')}>
            Guide
          </button>{' '}
          <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs" onClick={() => onScreen('models')}>
            Models
          </button>
        </li>
        <li>
          <strong>Images, music, transcription.</strong> Needs a media engine download.{' '}
          <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs" onClick={() => onScreen('models')}>
            Models
          </button>{' '}
          <button type="button" className="wb-btn wb-btn-secondary wb-btn-xs" onClick={() => onTopic('install-or-reconnect-a-media-engine')}>
            Guide
          </button>
        </li>
      </ol>
    </section>
  );
}
