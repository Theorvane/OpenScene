import { THEMES, type ThemeId } from '@theorvane/design-system/themes';
export { THEMES };
export type { ThemeId };
export const THEME_FAMILY_STORAGE_KEY = 'window-loom-theme-family';
export function parseThemeFamily(value: string | null): ThemeId | null {
  return THEMES.find(theme => theme.id === value)?.id ?? null;
}
import palettes from '../styles/theme-palettes.json';
import family from '../styles/theorvane-tokens.json';

export const THEME_STORAGE_KEY = 'window-loom-theme';
export const THEME_PRESET_STORAGE_KEY = 'window-loom-theme-preset';

export type ThemeMode = 'light' | 'dark';
export type ThemePreference = ThemeMode | 'system';

export type ThemePresetId = 'dark-zinc' | 'daylight-glass' | 'midnight-neon' | 'obsidian-pro';

export interface ThemePresetVariant {
  readonly accentColor: string;
  readonly bgPreview: string;
}

export interface ThemePreset {
  readonly id: ThemePresetId;
  readonly label: string;
  readonly description: string;
  readonly light: ThemePresetVariant;
  readonly dark: ThemePresetVariant;
}

export const THEME_PRESETS: readonly ThemePreset[] = (['dark-zinc', 'daylight-glass', 'midnight-neon', 'obsidian-pro'] as const).map(id => {
  const preset = palettes.presets[id];
  const preview = (mode: ThemeMode): ThemePresetVariant => id === 'obsidian-pro'
    ? { accentColor: family.semantic[mode].accent.$value.hex.toLowerCase(), bgPreview: family.semantic[mode].bg.$value.hex.toLowerCase() }
    : { accentColor: preset[mode].primary, bgPreview: preset[mode].background };
  return { id, label: preset.label, description: preset.description, light: preview('light'), dark: preview('dark') };
});

export function parseThemePreference(storedTheme: string | null | undefined): ThemePreference {
  switch (storedTheme) {
    case 'light':
    case 'dark':
      return storedTheme;
    default:
      return 'system';
  }
}

export function parseThemePreset(storedPreset: string | null | undefined, defaultMode: ThemeMode): ThemePresetId {
  switch (storedPreset) {
    case 'dark-zinc':
    case 'daylight-glass':
    case 'midnight-neon':
    case 'obsidian-pro':
      return storedPreset;
    default:
      return 'obsidian-pro';
  }
}

export function resolveThemeMode(preference: ThemePreference, systemMode: ThemeMode): ThemeMode {
  switch (preference) {
    case 'light':
    case 'dark':
      return preference;
    case 'system':
      return systemMode;
  }
}

export function toggleThemeMode(mode: ThemeMode): ThemeMode {
  switch (mode) {
    case 'light':
      return 'dark';
    case 'dark':
      return 'light';
  }
}

export function resolveThemePreset(presetId: ThemePresetId, _mode?: ThemeMode): ThemePresetId {
  const presetConfig = THEME_PRESETS.find((p) => p.id === presetId);
  if (presetConfig !== undefined) {
    return presetId;
  }
  return 'dark-zinc';
}
