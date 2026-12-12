import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type ThemePreference = 'system' | 'light' | 'dark';
export type TextSize = 'default' | 'large' | 'larger';
export type WorkspaceMode = 'standard' | 'power';

const STORAGE_KEY = 'workbench-color-scheme';
const TEXT_SIZE_KEY = 'workbench-text-size';
const MODE_KEY = 'workbench-ui-mode';

function readTextSize(): TextSize {
  try {
    const size = localStorage.getItem(TEXT_SIZE_KEY);
    if (size === 'large' || size === 'larger') return size;
  } catch {
    /* Use the default in private browser sessions. */
  }
  return 'default';
}

function readStoredPreference(): ThemePreference {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'light' || val === 'dark') return val;
  } catch {
    /* localStorage may be unavailable */
  }
  return 'system';
}

function readStoredMode(): WorkspaceMode {
  try {
    const val = localStorage.getItem(MODE_KEY);
    if (val === 'power' || val === 'standard') return val;
  } catch {
    /* ignore */
  }
  return 'standard';
}

function getSystemScheme(): 'light' | 'dark' {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyThemePreference(pref: ThemePreference): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  const value = pref === 'system' ? 'light dark' : pref;
  if (meta) {
    meta.content = value;
  } else {
    const el = document.createElement('meta');
    el.name = 'color-scheme';
    el.content = value;
    document.head.appendChild(el);
  }
  document.documentElement.dataset.theme = pref === 'system' ? getSystemScheme() : pref;
}

export function initTheme(): void {
  document.documentElement.dataset.textSize = readTextSize();
  applyThemePreference(readStoredPreference());
}

export function useTheme() {
  const [textSize, setTextSizeState] = useState<TextSize>(readTextSize);
  const [preference, setPreferenceState] = useState<ThemePreference>(readStoredPreference);
  const [systemScheme, setSystemScheme] = useState<'light' | 'dark'>(getSystemScheme);

  const setTextSize = (size: TextSize) => {
    setTextSizeState(size);
    document.documentElement.dataset.textSize = size;
    try {
      localStorage.setItem(TEXT_SIZE_KEY, size);
    } catch {
      /* Keep the in-memory selection. */
    }
  };

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    try {
      if (next === 'system') localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore storage failures */
    }
    applyThemePreference(next);
  }, []);

  const toggleQuick = useCallback(() => {
    const rendered = preference === 'system' ? systemScheme : preference;
    const target: 'light' | 'dark' = rendered === 'dark' ? 'light' : 'dark';
    if (target === systemScheme) {
      setPreference('system');
    } else {
      setPreference(target);
    }
  }, [preference, systemScheme, setPreference]);

  useEffect(() => {
    applyThemePreference(preference);
  }, [preference, systemScheme]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      const next = mq.matches ? 'dark' : 'light';
      setSystemScheme(next);
      if (readStoredPreference() === 'system') {
        document.documentElement.dataset.theme = next;
      }
    };
    mq.addEventListener('change', onChange);
    const onStorage = (e: StorageEvent) => {
      if (e.key === TEXT_SIZE_KEY) {
        const size = readTextSize();
        setTextSizeState(size);
        document.documentElement.dataset.textSize = size;
      }
      if (e.key === STORAGE_KEY) {
        const next = readStoredPreference();
        setPreferenceState(next);
        applyThemePreference(next);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      mq.removeEventListener('change', onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const resolved: 'light' | 'dark' = preference === 'system' ? systemScheme : preference;
  return { preference, setPreference, resolved, systemScheme, toggleQuick, textSize, setTextSize };
}

// ---- Standard vs. Power User Progressive Disclosure Context ----
interface WorkspaceModeCtx {
  mode: WorkspaceMode;
  isPower: boolean;
  setMode: (next: WorkspaceMode) => void;
  toggleMode: () => void;
}

const WorkspaceModeContext = createContext<WorkspaceModeCtx>({
  mode: 'standard',
  isPower: false,
  setMode: () => {},
  toggleMode: () => {},
});

export function WorkspaceModeProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const [mode, setModeState] = useState<WorkspaceMode>(readStoredMode);

  const setMode = useCallback((next: WorkspaceMode) => {
    setModeState(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      /* ignore */
    }
  }, []);

  const toggleMode = useCallback(() => {
    setModeState((prev) => {
      const next: WorkspaceMode = prev === 'power' ? 'standard' : 'power';
      try {
        localStorage.setItem(MODE_KEY, next);
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === MODE_KEY) setModeState(readStoredMode());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  return React.createElement(
    WorkspaceModeContext.Provider,
    { value: { mode, isPower: mode === 'power', setMode, toggleMode } },
    children,
  );
}

export function useWorkspaceMode(): WorkspaceModeCtx {
  return useContext(WorkspaceModeContext);
}

/**
 * Light-dismiss fallback for <dialog closedby="any"> in engines (like WebKit/Safari)
 * where HTMLDialogElement.prototype.closedBy is not yet implemented.
 */
export function useDialogLightDismiss(
  dialogRef: React.RefObject<HTMLDialogElement | null>,
  open: boolean,
  onRequestClose?: () => void,
): void {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return;
    if ('closedBy' in HTMLDialogElement.prototype) return;

    const onClick = (event: MouseEvent) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (inside) return;
      if (onRequestClose) onRequestClose();
      else dialog.close();
    };
    dialog.addEventListener('click', onClick);
    return () => dialog.removeEventListener('click', onClick);
  }, [dialogRef, open, onRequestClose]);
}
