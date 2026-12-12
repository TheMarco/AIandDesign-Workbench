import workbenchMark from './assets/workbench-mark.png';
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { Marked } from 'marked';
import {
  Check,
  Code,
  Copy,
  Info,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { RunActivity } from './RunActivity';
import { MediaOutput } from './MediaOutput';
import { assetOf, copyText, type Job } from './types';

// Tab enters the active choice. Arrow keys move and select within the group.
export function navigateChoices(event: React.KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  const choices = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(
    'button[role="radio"]:enabled, button[role="tab"]:enabled',
  ));
  const index = choices.findIndex((choice) => choice === event.target);
  if (index < 0) return;

  let next: number;
  switch (event.key) {
    case 'ArrowLeft':
    case 'ArrowUp':
      next = (index + choices.length - 1) % choices.length;
      break;
    case 'ArrowRight':
    case 'ArrowDown':
      next = (index + 1) % choices.length;
      break;
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = choices.length - 1;
      break;
    default:
      return;
  }
  event.preventDefault();
  choices[next].focus();
  choices[next].click();
}

// ---- Safe Markdown renderer for untrusted model outputs ----
function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const safeMarkdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html(token) {
      return escapeHtml(token.text);
    },
    link(token) {
      const href = (token.href || '').trim();
      const safe =
        /^https?:\/\//i.test(href) ||
        /^mailto:/i.test(href) ||
        href.startsWith('#') ||
        href.startsWith('/');
      const text = this.parser.parseInline(token.tokens);
      if (!safe) return text;
      const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : '';
      const targetAttr = /^https?:\/\//i.test(href)
        ? ' target="_blank" rel="noopener noreferrer"'
        : '';
      return `<a href="${escapeHtml(href)}"${titleAttr}${targetAttr}>${text}</a>`;
    },
    image(token) {
      return escapeHtml(token.text || token.href || '');
    },
  },
});

export function MarkdownContent({ text }: { text: string }): React.JSX.Element {
  const html = useMemo(() => {
    try {
      return safeMarkdown.parse(text, { async: false }) as string;
    } catch {
      return `<pre>${escapeHtml(text)}</pre>`;
    }
  }, [text]);

  return (
    <div
      className="wb-markdown"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

// ---- Toast notifications ----
interface ToastItem {
  id: string;
  text: string;
  tone: 'default' | 'ok' | 'danger';
}

interface ToastCtx {
  push: (text: string, tone?: ToastItem['tone']) => void;
}

const ToastContext = createContext<ToastCtx>({ push: () => {} });

export function ToastProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (text: string, tone: ToastItem['tone'] = 'default') => {
      const id = crypto.randomUUID();
      setItems((prev) => [...prev.slice(-3), { id, text, tone }]);
      window.setTimeout(() => dismiss(id), 3200);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div className="wb-toasts" aria-live="polite" aria-atomic="false">
        {items.map((item) => (
          <div key={item.id} className={`wb-toast wb-toast-${item.tone}`} role="status">
            <span className="wb-toast-text">{item.text}</span>
            <button
              type="button"
              className="wb-toast-close"
              aria-label="Dismiss notification"
              onClick={() => dismiss(item.id)}
            >
              <X size={13} weight="bold" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

// ---- Brand Mark (matches native macOS app icon dual-wave geometry) ----
export function BrandMark({ size = 24 }: { size?: number }): React.JSX.Element {
  return (
    <img className="wb-mark" src={workbenchMark} width={size} height={size} alt="" aria-hidden="true" />
  );
}

// ---- Tactile Copy Button ----
export function CopyButton({
  text,
  label = 'Copy',
  copiedLabel = 'Copied',
  size = 'sm',
  variant = 'ghost',
}: {
  text: string;
  label?: string;
  copiedLabel?: string;
  size?: 'xs' | 'sm';
  variant?: 'ghost' | 'secondary';
}): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  async function onCopy(): Promise<void> {
    const ok = await copyText(text);
    if (ok) {
      setCopied(true);
      toast.push(`${copiedLabel} to clipboard`, 'ok');
      window.setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <button
      type="button"
      className={`wb-btn wb-btn-${variant} wb-btn-${size}`}
      onClick={() => void onCopy()}
    >
      {copied ? <Check size={14} weight="bold" /> : <Copy size={14} weight="regular" />}
      <span>{copied ? copiedLabel : label}</span>
    </button>
  );
}

// ---- Feedback banners ----
export function ErrorNote({ error }: { error: string | null }): React.JSX.Element | null {
  if (!error) return null;
  return (
    <div className="wb-alert wb-alert-danger" role="alert">
      <WarningCircle size={16} weight="fill" className="wb-alert-icon" aria-hidden="true" />
      <div className="wb-alert-body">{error}</div>
    </div>
  );
}

export function StatusNotice({
  text,
  tone = 'info',
}: {
  text: string | null;
  tone?: 'info' | 'ok' | 'warn';
}): React.JSX.Element | null {
  if (!text) return null;
  return (
    <div className={`wb-alert wb-alert-${tone}`} role="status">
      <Info size={16} weight="fill" className="wb-alert-icon" aria-hidden="true" />
      <div className="wb-alert-body">{text}</div>
    </div>
  );
}

// ---- Empty & Loading states ----
export function Empty({
  icon,
  title,
  text,
  action,
  compact,
}: {
  icon?: React.ReactNode;
  title?: string;
  text: string;
  action?: React.ReactNode;
  compact?: boolean;
}): React.JSX.Element {
  return (
    <div className={`wb-empty${compact ? ' wb-empty-compact' : ''}`}>
      {icon && <div className="wb-empty-icon" aria-hidden="true">{icon}</div>}
      {title && <h3 className="wb-empty-title">{title}</h3>}
      <p className="wb-empty-text">{text}</p>
      {action && <div className="wb-empty-action">{action}</div>}
    </div>
  );
}

export function SkeletonList({ count = 3 }: { count?: number }): React.JSX.Element {
  return (
    <div className="wb-skeleton-list" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="wb-skeleton-card">
          <div className="wb-skeleton-line wb-skeleton-title" />
          <div className="wb-skeleton-line wb-skeleton-sub" />
        </div>
      ))}
    </div>
  );
}

// ---- Expandable JSON metadata inspector ----
export function ResultMeta({
  result,
  label = 'Result metadata',
}: {
  result: unknown;
  label?: string;
}): React.JSX.Element | null {
  if (result == null || (typeof result === 'object' && Object.keys(result as object).length === 0)) {
    return null;
  }
  const formatted = JSON.stringify(result, null, 2);
  return (
    <details className="wb-meta">
      <summary>
        <Code size={13} weight="bold" aria-hidden="true" />
        <span>{label}</span>
      </summary>
      <div className="wb-meta-body">
        <div className="wb-meta-bar">
          <span className="wb-meta-kind">JSON</span>
          <CopyButton text={formatted} label="Copy JSON" size="xs" />
        </div>
        <pre className="wb-codeblock">{formatted}</pre>
      </div>
    </details>
  );
}

// ---- Job feedback block ----
export function JobFeedback({
  job,
  markdown = false,
}: {
  job: Job;
  markdown?: boolean;
}): React.JSX.Element {
  const asset = assetOf(job);
  const hasText = Boolean(job.output && (!asset || job.output !== 'Artifact created.'));
  return (
    <section className="wb-feedback" aria-label="Run progress and output">
      <RunActivity job={job} />
      {asset && <MediaOutput assetId={asset} />}
      {hasText &&
        (markdown ? (
          <div className="wb-output-prose">
            <MarkdownContent text={job.output} />
          </div>
        ) : (
          <pre className="wb-output">{job.output}</pre>
        ))}
      {job.error && <ErrorNote error={job.error} />}
    </section>
  );
}
