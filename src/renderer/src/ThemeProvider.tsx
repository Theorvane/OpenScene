import { applyTheme } from '@theorvane/design-system/themes';
import { THEME_FAMILY_STORAGE_KEY, parseThemeFamily, type ThemeId } from './theme';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';

import {
  parseThemePreference,
  parseThemePreset,
  resolveThemeMode,
  resolveThemePreset,
  THEME_PRESET_STORAGE_KEY,
  THEME_PRESETS,
  THEME_STORAGE_KEY,
  toggleThemeMode,
  type ThemeMode,
  type ThemePreference,
  type ThemePresetId
} from './theme';

const DARK_THEME_QUERY = '(prefers-color-scheme: dark)';

type ThemeContextValue = {
  readonly family: ThemeId | null;
  readonly setFamily: (family: ThemeId) => void;
  readonly mode: ThemeMode;
  readonly preference: ThemePreference;
  readonly preset: ThemePresetId;
  readonly toggleTheme: () => void;
  readonly setPreset: (preset: ThemePresetId) => void;
  readonly setPreference: (preference: ThemePreference) => void;
};

type ThemeProviderProps = {
  readonly children: ReactNode;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isDomStorageError(error: unknown): boolean {
  return typeof DOMException !== 'undefined' && error instanceof DOMException;
}

function getSystemThemeMode(): ThemeMode {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia(DARK_THEME_QUERY).matches ? 'dark' : 'light';
}

function getStoredThemePreference(): ThemePreference {
  if (typeof window === 'undefined') return 'system';

  try {
    return parseThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch (error) {
    if (isDomStorageError(error)) return 'system';
    throw error;
  }
}

function getStoredThemePreset(defaultMode: ThemeMode): ThemePresetId {
  if (typeof window === 'undefined') return 'obsidian-pro';

  try {
    return parseThemePreset(window.localStorage.getItem(THEME_PRESET_STORAGE_KEY), defaultMode);
  } catch (error) {
    if (isDomStorageError(error)) return 'obsidian-pro';
    throw error;
  }
}

function persistThemePreference(preference: ThemePreference): void {
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch (error) {
    if (!isDomStorageError(error)) throw error;
  }
}

function persistThemePreset(preset: ThemePresetId): void {
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.setItem(THEME_PRESET_STORAGE_KEY, preset);
  } catch (error) {
    if (!isDomStorageError(error)) throw error;
  }
}

function getStoredFamily(): ThemeId | null {
  if (typeof window === 'undefined') return 'theorvane';
  try {
    const saved = parseThemeFamily(window.localStorage.getItem(THEME_FAMILY_STORAGE_KEY));
    if (saved) return saved;
    const legacy = window.localStorage.getItem(THEME_PRESET_STORAGE_KEY);
    return legacy && legacy !== 'obsidian-pro' && ['dark-zinc', 'daylight-glass', 'midnight-neon'].includes(legacy) ? null : 'theorvane';
  } catch (error) {
    if (isDomStorageError(error)) return 'theorvane';
    throw error;
  }
}

function applyDocumentTheme(mode: ThemeMode, preset: ThemePresetId, family: ThemeId | null): void {
  if (typeof document === 'undefined') return;

  const root = document.documentElement;
  root.dataset.themeMode = mode;
  if (family) applyTheme(root, family, mode);
  else {
    root.dataset.theme = mode;
    root.classList.toggle('dark', mode === 'dark');
  }
  root.dataset.preset = preset;
  root.style.colorScheme = mode;
  window.videoTool?.setWindowCaptionTheme?.(mode);
}

export function bootstrapRendererTheme(): void {
  const preference = getStoredThemePreference();
  const systemMode = getSystemThemeMode();
  const mode = resolveThemeMode(preference, systemMode);
  const storedPreset = getStoredThemePreset(mode);
  const effectivePreset = resolveThemePreset(storedPreset, mode);
  applyDocumentTheme(mode, effectivePreset, getStoredFamily());
}

export function ThemeProvider({ children }: ThemeProviderProps): ReactElement {
  const [family, setFamilyState] = useState<ThemeId | null>(getStoredFamily);
  const setFamily = useCallback((next: ThemeId): void => {
    setFamilyState(next);
    try { window.localStorage.setItem(THEME_FAMILY_STORAGE_KEY, next); } catch (error) { if (!isDomStorageError(error)) throw error; }
  }, []);
  const [preference, setPreferenceState] = useState<ThemePreference>(() => getStoredThemePreference());
  const [systemMode, setSystemMode] = useState<ThemeMode>(() => getSystemThemeMode());
  const mode = resolveThemeMode(preference, systemMode);
  const [presetState, setPresetState] = useState<ThemePresetId>(() => getStoredThemePreset(mode));

  const effectivePreset = resolveThemePreset(presetState, mode);

  useLayoutEffect(() => {
    applyDocumentTheme(mode, effectivePreset, family);
  }, [mode, effectivePreset, family]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;

    const mediaQueryList = window.matchMedia(DARK_THEME_QUERY);
    const handleSystemThemeChange = (event: MediaQueryListEvent): void => {
      const nextSystemMode = event.matches ? 'dark' : 'light';
      setSystemMode(nextSystemMode);
    };

    mediaQueryList.addEventListener('change', handleSystemThemeChange);
    return () => mediaQueryList.removeEventListener('change', handleSystemThemeChange);
  }, []);

  const toggleTheme = useCallback((): void => {
    setPreferenceState((currentPreference) => {
      const nextMode = toggleThemeMode(resolveThemeMode(currentPreference, systemMode));
      persistThemePreference(nextMode);
      setPresetState((currentPreset) => {
        const nextPreset = resolveThemePreset(currentPreset, nextMode);
        persistThemePreset(nextPreset);
        return nextPreset;
      });
      return nextMode;
    });
  }, [systemMode]);

  const setPreset = useCallback((nextPreset: ThemePresetId): void => {
    setPresetState(nextPreset);
    persistThemePreset(nextPreset);
  }, []);

  const setPreference = useCallback(
    (nextPreference: ThemePreference): void => {
      setPreferenceState(nextPreference);
      persistThemePreference(nextPreference);
      const nextMode = resolveThemeMode(nextPreference, systemMode);
      setPresetState((currentPreset) => {
        const validPreset = resolveThemePreset(currentPreset, nextMode);
        persistThemePreset(validPreset);
        return validPreset;
      });
    },
    [systemMode]
  );

  const value = useMemo<ThemeContextValue>(
    () => ({ family, setFamily, mode, preference, preset: effectivePreset, toggleTheme, setPreset, setPreference }),
    [family, setFamily, mode, preference, effectivePreset, toggleTheme, setPreset, setPreference]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (context === null) {
    throw new Error('useTheme must be used within ThemeProvider.');
  }
  return context;
}
