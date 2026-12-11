import React from 'react';
import { DEFAULT_OUTPUT_TOKENS, type OutputLimit } from '../../../packages/contracts/output-limit';

export function parseOutputLimit(value: string): OutputLimit | undefined {
  if (value === 'max') return 'max';
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

export function OutputLimitField({ id, value, onChange, defaultLimit, context }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  defaultLimit?: OutputLimit;
  context?: number;
}) {
  const mode = value === 'default' || value === 'max' ? value : 'custom';
  const invalid = mode === 'custom' && parseOutputLimit(value) === undefined;
  const label = defaultLimit === undefined ? 'Default max output tokens' : 'Max output tokens';
  const help = id + '-help';
  return (
    <div className="wb-output-limit">
      <div className="wb-row">
        <label htmlFor={id} className="wb-label">{label}</label>
        <select id={id} className="wb-select" value={mode} aria-describedby={help}
          onChange={e => onChange(e.target.value === 'custom'
            ? String(typeof defaultLimit === 'number' ? defaultLimit : DEFAULT_OUTPUT_TOKENS)
            : e.target.value)}>
          {defaultLimit !== undefined && (
            <option value="default">Default ({defaultLimit === 'max' ? 'model maximum' : defaultLimit.toLocaleString()})</option>
          )}
          <option value="max">Model maximum</option>
          <option value="custom">Custom</option>
        </select>
        {mode === 'custom' && (
          <input className="wb-input wb-mono wb-tabular" type="number" min={1} step={1}
            aria-label="Custom output tokens" aria-invalid={invalid} aria-describedby={help}
            value={value} onChange={e => onChange(e.target.value)} />
        )}
      </div>
      <p id={help} className="wb-hint" aria-live="polite">
        {invalid ? 'Enter a whole number of at least 1 token.' : (
          <>Reasoning and the reply share this limit. Model maximum uses the space left after input, history and images.
            {context ? ' Context up to ' + context.toLocaleString() + ' tokens.' : ''} Available memory can reduce it.</>
        )}
      </p>
    </div>
  );
}
