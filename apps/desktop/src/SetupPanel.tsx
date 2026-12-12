import { useCallback, useEffect, useState } from 'react';
import { ArrowsClockwise, CheckCircle, CloudArrowDown, Sparkle, WarningCircle, X } from '@phosphor-icons/react';
import { api } from './api';
import { errMsg } from './types';
import { ErrorNote } from './ui';
import type { StudioScreen } from './UserGuide';

interface SetupInfo {
  chip?: string;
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

function ReadyBadge({
  ready,
  readyText = 'Ready',
  notText = 'Not yet',
}: {
  ready: boolean;
  readyText?: string;
  notText?: string;
}): React.JSX.Element {
  return (
    <span className={`wb-badge ${ready ? 'ok' : 'warn'}`}>
      {ready ? <CheckCircle size={12} weight="fill" /> : <WarningCircle size={12} weight="fill" />}
      <span>{ready ? readyText : notText}</span>
    </span>
  );
}

export function SetupPanel({
  onScreen,
  onTopic,
  onTaskSetup,
  onSpeech,
  onDismiss,
}: {
  onScreen: (screen: StudioScreen) => void;
  onTopic: (id: string) => void;
  onSpeech: () => void;
  onTaskSetup: (preset: 'everything' | 'recommended' | 'custom') => void;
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
    <section
      className="wb-surface wb-stack"
      style={{ padding: '15px 18px' }}
      aria-labelledby="setup-panel-title"
      aria-label="First-run setup"
    >
      <div className="wb-row-between" style={{ alignItems: 'flex-start' }}>
        <div>
          <h2 id="setup-panel-title" className="wb-section-title" style={{ margin: 0 }}>
            <Sparkle size={15} style={{ color: 'var(--accent)' }} />
            <span>Quick setup</span>
          </h2>
          <p className="wb-hint" style={{ marginTop: 3 }}>
            Start with tools that fit this Mac. You’ll see the download size and location before installing.
          </p>
        </div>
        <button
          type="button"
          className="wb-btn wb-btn-ghost wb-btn-xs"
          onClick={onDismiss}
          aria-label="Dismiss setup panel"
        >
          <X size={13} weight="bold" />
          <span>Dismiss</span>
        </button>
      </div>

      {loading ? (
        <p className="wb-hint" role="status">
          Checking this Mac…
        </p>
      ) : error && !info ? (
        <div className="wb-stack-sm">
          <ErrorNote error={error} />
          <div className="wb-row">
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-xs"
              onClick={() => void refresh()}
              disabled={refreshing}
            >
              <ArrowsClockwise size={13} />
              <span>{refreshing ? 'Retrying…' : 'Retry'}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="wb-stack-sm">
          <div className="wb-row" aria-label="Setup status">
            <ReadyBadge
              ready={Boolean(info?.chatReady)}
              readyText="Chat model ready"
              notText="Chat model needed"
            />
            <ReadyBadge
              ready={Boolean(info?.voiceReady)}
              readyText="macOS voices ready"
              notText="Voice unavailable"
            />
            {info?.lmConnected && <ReadyBadge ready readyText="LM Studio connected" />}
          </div>

          <div className="wb-row" style={{ paddingTop: 2 }}>
            <button type="button" className="wb-btn wb-btn-primary wb-btn-sm" onClick={() => onTaskSetup('recommended')}>
              <CloudArrowDown size={17} />
              <span>Recommended for your Mac</span>
            </button>
            <button type="button" className="wb-btn wb-btn-secondary wb-btn-sm" onClick={() => onTaskSetup('everything')}>
              Download everything…
            </button>
            <button type="button" className="wb-btn wb-btn-ghost wb-btn-sm" onClick={() => onTaskSetup('custom')}>
              Customize
            </button>
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-sm"
              onClick={onSpeech}
            >
              Try macOS speech
            </button>
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-btn-sm"
              onClick={() => onTopic('connect-lm-studio-for-chat')}
            >
              LM Studio guide
            </button>
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-btn-xs"
              style={{ marginLeft: 'auto' }}
              onClick={() => void refresh()}
              disabled={refreshing}
              title="Re-scan local runtimes"
            >
              <ArrowsClockwise size={13} />
              <span>{refreshing ? 'Checking…' : 'Refresh'}</span>
            </button>
          </div>

          <p className="wb-hint wb-tabular">
            {info?.chip && info.chip + ' · '}{gib(info?.availableBytes ?? NaN)} free of {gib(info?.totalBytes ?? NaN)} · model budget{' '}
            {gib(info?.budgetBytes ?? NaN)}
          </p>
          {error && <ErrorNote error={error} />}
        </div>
      )}
    </section>
  );
}
