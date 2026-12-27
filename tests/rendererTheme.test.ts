import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { parseThemePreference, resolveThemeMode, toggleThemeMode } from '../src/renderer/src/theme';

const paletteStyles = readFileSync(new URL('../src/renderer/styles/theme-palettes.css', import.meta.url), 'utf8');
const roleStyles = readFileSync(new URL('../src/renderer/styles/design-roles.css', import.meta.url), 'utf8');
const rendererStyles = paletteStyles + '\n' + roleStyles + '\n' + readFileSync(new URL('../src/renderer/src/styles.css', import.meta.url), 'utf8');
const desktopNavigationStyles = readFileSync(new URL('../src/renderer/src/desktopNavigation.css', import.meta.url), 'utf8');
const uiTokens = readFileSync(new URL('../src/renderer/styles/ui-tokens.css', import.meta.url), 'utf8');
const appShellSource = readFileSync(new URL('../src/renderer/src/AppShell.tsx', import.meta.url), 'utf8');
const settingsWorkspaceSource = readFileSync(new URL('../src/renderer/src/SettingsWorkspace.tsx', import.meta.url), 'utf8');
const minimumNormalTextContrast = 4.5;
const minimumDistinctSemanticColorDistance = 64;
const minimumDistinctSurfaceColorDistance = 80;
const commandDeskPresetTokens = [
  '--background: #f7f3ec;', '--foreground: #302b24;', '--card: #fffdf9;', '--primary: #5c4931;'
] as const;

const commandDeskSurfaceSelectors = [
  '.app-shell',
  '.app-workspace-panel-stack',
  '.editor-program-region',
  '.project-rail',
  '.asset-bin',
  '.timeline-panel',
  '.inspector-panel',
  '.editor-preview-frame',
  '.timeline-track__lane',
  '.timeline-clip'
] as const;

const themeModes = ['light', 'dark'] as const;

type ThemeMode = (typeof themeModes)[number];
type ContrastTokenCase = [mode: ThemeMode, foregroundToken: string, backgroundToken: string];

interface RgbColor {
  blue: number;
  green: number;
  red: number;
}

const neutralSemanticTokens = [
  '--background',
  '--foreground',
  '--card',
  '--primary',
  '--secondary',
  '--muted',
  '--accent',
  '--destructive',
  '--success',
  '--warning',
  '--info',
  '--border',
  '--input',
  '--ring'
] as const;

const guardedDesignSurfaceFiles = [
  '../DESIGN.md',
  '../src/renderer/src/styles.css',
  '../src/renderer/src/AppShell.tsx',
  '../src/renderer/src/App.tsx',
  '../src/renderer/src/AgentChatPanel.tsx',
  '../src/renderer/src/SettingsWorkspace.tsx',
  '../src/renderer/src/theme.ts'
] as const;

const forbiddenThirdPartyBrandPatterns = [
  /cohere/i,
  /hermes/i
] as const;

const mutedForegroundContrastCases = themeModes.flatMap((mode) => [
  [mode, '--muted-foreground', '--card'],
  [mode, '--muted-foreground', '--muted'],
  [mode, '--muted-foreground', '--secondary']
] satisfies ContrastTokenCase[]);

const faintMetadataContrastCases = themeModes.flatMap((mode) => [
  [mode, '--color-faint', '--card'],
  [mode, '--color-faint', '--muted']
] satisfies ContrastTokenCase[]);

function getThemeTokenBlock(mode: ThemeMode): string {
  const selector = mode === 'light' ? ':root' : ':root\\[data-theme="dark"\\]';
  const block = new RegExp(`^${selector}\\s*\\{([\\s\\S]*?)^\\}`, 'm').exec(rendererStyles);

  if (block?.[1] === undefined) {
    throw new Error(`${mode} theme token block was not found.`);
  }

  return block[1];
}

function getThemeCustomPropertyValue(mode: ThemeMode, name: string): string {
  const pattern = new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm');
  const declaration = pattern.exec(getThemeTokenBlock(mode)) ?? pattern.exec(roleStyles);

  if (declaration?.[1] === undefined) {
    throw new Error(`${name} declaration was not found in ${mode} theme.`);
  }

  return declaration[1].trim();
}

function getThemeHexCustomProperty(mode: ThemeMode, name: string): string {
  const value = getThemeCustomPropertyValue(mode, name);
  const reference = /^var\((--[a-z0-9-]+)\)$/.exec(value)?.[1];
  if (reference) return getThemeHexCustomProperty(mode, reference);
  const hexValue = /^#[0-9a-fA-F]{6}$/.exec(value)?.[0];

  if (hexValue === undefined) {
    throw new Error(`${name} in ${mode} theme was not a static hex declaration.`);
  }

  return hexValue;
}

function getResolvedThemeHexCustomProperty(mode: ThemeMode, name: string): string {
  const value = getThemeCustomPropertyValue(mode, name);
  const hexValue = /^#[0-9a-fA-F]{6}$/.exec(value)?.[0];
  if (hexValue !== undefined) return hexValue;

  const referencedToken = /^var\((--[a-z0-9-]+)\)$/.exec(value)?.[1];
  if (referencedToken !== undefined) return getThemeHexCustomProperty(mode, referencedToken);

  throw new Error(`${name} in ${mode} theme could not be resolved to a static hex declaration.`);
}

function parseHexColor(hexColor: string): RgbColor {
  return {
    red: Number.parseInt(hexColor.slice(1, 3), 16),
    green: Number.parseInt(hexColor.slice(3, 5), 16),
    blue: Number.parseInt(hexColor.slice(5, 7), 16)
  };
}

function getColorChroma(hexColor: string): number {
  const { blue, green, red } = parseHexColor(hexColor);

  return Math.max(red, green, blue) - Math.min(red, green, blue);
}

function getRgbDistance(firstHexColor: string, secondHexColor: string): number {
  const firstColor = parseHexColor(firstHexColor);
  const secondColor = parseHexColor(secondHexColor);

  return Math.hypot(
    firstColor.red - secondColor.red,
    firstColor.green - secondColor.green,
    firstColor.blue - secondColor.blue
  );
}

function getLinearColorChannel(channel: number): number {
  const normalizedChannel = channel / 255;

  return normalizedChannel <= 0.03928 ? normalizedChannel / 12.92 : ((normalizedChannel + 0.055) / 1.055) ** 2.4;
}

function getRelativeLuminance(hexColor: string): number {
  const { blue, green, red } = parseHexColor(hexColor);

  return 0.2126 * getLinearColorChannel(red) + 0.7152 * getLinearColorChannel(green) + 0.0722 * getLinearColorChannel(blue);
}

function getContrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = getRelativeLuminance(foreground);
  const backgroundLuminance = getRelativeLuminance(background);
  const lighterLuminance = Math.max(foregroundLuminance, backgroundLuminance);
  const darkerLuminance = Math.min(foregroundLuminance, backgroundLuminance);

  return (lighterLuminance + 0.05) / (darkerLuminance + 0.05);
}

describe('renderer theme contract', () => {
  it.each(['light', 'dark'])('keeps the default %s palette readable', (mode) => {
    const selector = `:root[data-preset="obsidian-pro"][data-theme="${mode}"] {`;
    const block = rendererStyles.slice(rendererStyles.lastIndexOf(selector)).split('}')[0]!;
    const color = (name: string): string => {
      const value = new RegExp(`${name}:\\s*([^;]+);`, 'i').exec(block)?.[1]?.trim();
      if (value === undefined) throw new Error(`Missing ${name} in the ${mode} preset`);
      const reference = /^var\((--[a-z0-9-]+)\)$/.exec(value)?.[1];
      return reference ? color(reference) : value;
    };
    expect(getContrastRatio(color('--foreground'), color('--card'))).toBeGreaterThanOrEqual(minimumNormalTextContrast);
    expect(getContrastRatio(color('--primary-foreground'), color('--primary'))).toBeGreaterThanOrEqual(minimumNormalTextContrast);
    expect(getContrastRatio(color('--muted-foreground'), color('--card'))).toBeGreaterThanOrEqual(minimumNormalTextContrast);
  });

  it('keeps desktop shell colors behind semantic tokens with definitions', () => {
    expect(desktopNavigationStyles).not.toMatch(/#[a-f\d]{3,8}\b|\b(?:rgb|hsl)a?\(/i);
    const referencedTokens = new Set([...desktopNavigationStyles.matchAll(/var\((--os-[\w-]+)\)/g)].map(match => match[1]));
    expect(referencedTokens.size).toBeGreaterThan(10);
    for (const token of referencedTokens) {
      expect(uiTokens).toContain(`${token}:`);
    }
  });

  it.each([
    ['light' as const],
    ['dark' as const]
  ])('Given stored %s, When parsed, Then it stays explicit', (storedTheme) => {
    const preference = parseThemePreference(storedTheme);

    expect(preference).toBe(storedTheme);
  });

  it.each([null, undefined, 'sepia'])('Given missing or invalid stored value, When parsed, Then it falls back to system', (storedTheme) => {
    const preference = parseThemePreference(storedTheme);

    expect(preference).toBe('system');
  });

  it('Given system preference and current OS theme, When resolved, Then it mirrors the OS', () => {
    const resolvedLight = resolveThemeMode('system', 'light');
    const resolvedDark = resolveThemeMode('system', 'dark');

    expect(resolvedLight).toBe('light');
    expect(resolvedDark).toBe('dark');
  });

  it('Given light and dark modes, When toggled, Then the opposite explicit mode is returned', () => {
    const toggledToDark = toggleThemeMode('light');
    const toggledToLight = toggleThemeMode('dark');

    expect(toggledToDark).toBe('dark');
    expect(toggledToLight).toBe('light');
  });

  it('Given light theme status-card normal text, When contrast is computed, Then it meets WCAG AA normal text contrast', () => {
    const normalStatusText = getThemeHexCustomProperty('light', '--status-normal');
    const statusSurface = getThemeHexCustomProperty('light', '--muted');
    const contrastRatio = getContrastRatio(normalStatusText, statusSurface);

    expect(contrastRatio).toBeGreaterThanOrEqual(minimumNormalTextContrast);
  });

  it.each(themeModes)('keeps the owner-approved Signal Magenta / Pink roles in %s mode', mode => {
    const expected = mode === 'light'
      ? { '--primary': '#c8135b', '--tv-accent-hover': '#b00f50', '--tv-accent-fg': '#ffffff', '--tv-accent-mark': '#ea1c6f', '--tv-ring': '#ea1c6f', '--tv-accent-soft': '#fff0f6', '--tv-accent-soft-fg': '#b00f50' }
      : { '--primary': '#ff4d94', '--tv-accent-hover': '#ff6ea8', '--tv-accent-fg': '#141416', '--tv-accent-mark': '#ff4d94', '--tv-ring': '#ff4d94', '--tv-accent-soft': '#2a121d', '--tv-accent-soft-fg': '#ff8ab8' };
    for (const [role, color] of Object.entries(expected)) expect(getThemeHexCustomProperty(mode, role), role).toBe(color);
  });

  it.each(themeModes)('keeps %s selection backgrounds quiet and their labels readable', mode => {
    const accent = getThemeHexCustomProperty(mode, '--accent');
    expect(getContrastRatio(getThemeHexCustomProperty(mode, '--foreground'), accent)).toBeGreaterThanOrEqual(minimumNormalTextContrast);
    expect(getRgbDistance(accent, getThemeHexCustomProperty(mode, '--card'))).toBeLessThan(minimumDistinctSemanticColorDistance);
  });

  it.each(themeModes)('Given %s theme primary foreground tokens, When contrast is computed, Then it meets WCAG AA normal text contrast', (mode) => {
    const primary = getThemeHexCustomProperty(mode, '--primary');
    const primaryForeground = getThemeHexCustomProperty(mode, '--primary-foreground');
    const contrastRatio = getContrastRatio(primaryForeground, primary);

    expect(contrastRatio).toBeGreaterThanOrEqual(minimumNormalTextContrast);
  });

  it.each(themeModes)('Given %s theme base foreground on card, When contrast is computed, Then normal text meets WCAG AA contrast', (mode) => {
    const foreground = getResolvedThemeHexCustomProperty(mode, '--foreground');
    const card = getThemeHexCustomProperty(mode, '--card');
    const contrastRatio = getContrastRatio(foreground, card);

    expect(contrastRatio).toBeGreaterThanOrEqual(minimumNormalTextContrast);
  });

  it('Given light theme accent foreground tokens, When contrast is computed, Then normal accent text meets WCAG AA contrast', () => {
    const accent = getThemeHexCustomProperty('light', '--accent');
    const accentForeground = getThemeHexCustomProperty('light', '--accent-foreground');
    const contrastRatio = getContrastRatio(accentForeground, accent);

    expect(contrastRatio).toBeGreaterThanOrEqual(minimumNormalTextContrast);
  });

  it.each(mutedForegroundContrastCases)(
    'Given %s theme muted foreground on %s, When contrast is computed against %s, Then it meets WCAG AA normal text contrast',
    (mode, foregroundToken, backgroundToken) => {
      const foreground = getThemeHexCustomProperty(mode, foregroundToken);
      const background = getThemeHexCustomProperty(mode, backgroundToken);
      const contrastRatio = getContrastRatio(foreground, background);

      expect(contrastRatio).toBeGreaterThanOrEqual(minimumNormalTextContrast);
    }
  );

  it.each(faintMetadataContrastCases)(
    'Given %s theme faint metadata token on %s, When contrast is computed against %s, Then it meets WCAG AA normal text contrast',
    (mode, foregroundToken, backgroundToken) => {
      const foreground = getThemeHexCustomProperty(mode, foregroundToken);
      const background = getThemeHexCustomProperty(mode, backgroundToken);
      const contrastRatio = getContrastRatio(foreground, background);

      expect(contrastRatio).toBeGreaterThanOrEqual(minimumNormalTextContrast);
    }
  );

  it.each(neutralSemanticTokens)('Given the renderer theme CSS, When %s is checked, Then the neutral semantic token exists', (token) => {
    expect(rendererStyles).toMatch(new RegExp(`${token}:\\s*[^;]+;`));
  });

  it('Given Issue #63 reference design language, When the default light preset is checked, Then it keeps the warm command desk identity', () => {
    const daylightPresetBlock = /:root\[data-preset="daylight-glass"\]\[data-theme="light"\]\s*\{([\s\S]*?)\}/.exec(
      rendererStyles
    )?.[1];

    expect(daylightPresetBlock).toBeDefined();
    for (const token of commandDeskPresetTokens) {
      expect(daylightPresetBlock).toContain(token);
    }
  });

  it('Given Issue #63 reference design language, When renderer CSS surfaces are checked, Then editor classes are flat card panels with hairline borders', () => {
    for (const selector of commandDeskSurfaceSelectors) {
      expect(rendererStyles).toContain(selector);
    }

    expect(rendererStyles).toMatch(
      /\.project-rail,\s*\.asset-bin,\s*\.timeline-panel,\s*\.inspector-panel\s*\{[\s\S]*?border: 1px solid var\(--border\);[\s\S]*?background: var\(--card\);/
    );
    expect(rendererStyles).not.toContain('linear-gradient(to bottom, #2b2e4a 0%, #171822 100%)');
    expect(rendererStyles).not.toContain('linear-gradient(to bottom, #103126 0%, #091c16 100%)');
    expect(rendererStyles).not.toMatch(/linear-gradient\(135deg,\s*rgba\(255, 255, 255, 0\.9\),\s*rgba\((238, 242, 255|236, 253, 245)/);
    expect(rendererStyles).not.toContain('backdrop-filter: blur(18px)');
    expect(rendererStyles).toMatch(/\.timeline-clip\s*\{[\s\S]*?color-mix\(in srgb, var\(--os-ui-nav-indicator\) 18%, var\(--os-ui-surface\)\)/);
    expect(rendererStyles).toMatch(/\.timeline-clip--audio\s*\{[\s\S]*?color-mix\(in srgb, var\(--os-ui-ok\) 16%, var\(--os-ui-surface\)\)/);
  });

  it('Given Issue #61 distinct operating environments, When root theme tokens are compared, Then light and dark surfaces are structurally different', () => {
    const comparedTokens = ['--background', '--card', '--muted', '--border', '--input'] as const;

    for (const token of comparedTokens) {
      const lightColor = getResolvedThemeHexCustomProperty('light', token);
      const darkColor = getResolvedThemeHexCustomProperty('dark', token);

      expect(getRgbDistance(lightColor, darkColor)).toBeGreaterThanOrEqual(minimumDistinctSurfaceColorDistance);
    }

    expect(getThemeCustomPropertyValue('light', '--shadow-panel')).not.toBe(getThemeCustomPropertyValue('dark', '--shadow-panel'));
    expect(getResolvedThemeHexCustomProperty('light', '--surface-control')).not.toBe(getResolvedThemeHexCustomProperty('dark', '--surface-control'));
  });

  it('Given Issue #84 slim titlebar, When theme controls are checked, Then they live only in Settings Appearance', () => {
    expect(appShellSource).not.toContain('ThemeSelector');
    expect(appShellSource).not.toContain('stage-pill');
    expect(settingsWorkspaceSource).toContain('aria-label={t("Theme mode")}');
    expect(settingsWorkspaceSource).toContain('aria-pressed={item.id === preset}');
    expect(settingsWorkspaceSource).not.toContain('style={{ background: item.accentColor }}');
    expect(rendererStyles).not.toContain('.theme-preset-popover');
    expect(rendererStyles).toContain('.settings-preset-card[aria-pressed="true"]');
    expect(rendererStyles).toContain('.preset-swatch--daylight-glass');
    expect(rendererStyles).toContain('.preset-swatch--dark-zinc');
  });

  it('uses one focus border around a fixed-height chat composer', () => {
    expect(rendererStyles).toMatch(/\.agent-chat-prompt-card:focus-within\s*\{[^}]*border-color:\s*var\(--os-ui-focus-ring\);/);
    expect(rendererStyles).toMatch(/\.agent-chat-prompt-card__textarea\s*\{[^}]*block-size:\s*var\(--os-shell-chat-input-height\);[^}]*border:\s*0;[^}]*resize:\s*none;[^}]*overflow-y:\s*auto;/);
  });

  it('Given the persistent agent chat rail, When renderer CSS is checked, Then the log and question card scroll inside a viewport-bounded panel', () => {
    expect(rendererStyles).toMatch(/@media \(max-width:\s*1120px\)\s*\{[\s\S]*?body\s*\{[\s\S]*?overflow:\s*hidden;[\s\S]*?\.app-shell\s*\{[\s\S]*?height:\s*100vh;[\s\S]*?min-height:\s*0;[\s\S]*?overflow:\s*hidden;[\s\S]*?#root\s*\{[\s\S]*?height:\s*100vh;/);
    expect(rendererStyles).toMatch(/\.app-shell__body\s*\{[\s\S]*?height:\s*100%;[\s\S]*?max-height:\s*100%;[\s\S]*?overflow:\s*hidden;/);
    expect(rendererStyles).toMatch(/\.agent-chat-panel-shell\s*\{[\s\S]*?align-self:\s*stretch;[\s\S]*?height:\s*100%;[\s\S]*?max-height:\s*100%;[\s\S]*?overflow:\s*hidden;/);
    expect(rendererStyles).toMatch(/\.agent-chat-panel\s*\{[\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;[\s\S]*?max-height:\s*100%;[\s\S]*?overflow:\s*hidden;/);
    expect(rendererStyles).toMatch(/\.agent-chat-log\s*\{[\s\S]*?min-height:\s*0;[\s\S]*?overflow-y:\s*auto;/);
  });

  it('Given sidebar-free workspace panels, When renderer CSS is checked, Then obsolete workspace nav styles are absent', () => {
    expect(rendererStyles).toContain('.app-workspace-panel-stack');
    expect(rendererStyles).toContain('.visually-hidden');
    expect(rendererStyles).not.toContain('.workspace-nav');
    expect(rendererStyles).not.toContain('nav[aria-label="Application workspaces"]');
  });

  it.each(guardedDesignSurfaceFiles)('Given %s, When brand source text is checked, Then third-party brand copy is absent', (filePath) => {
    const sourceText = readFileSync(new URL(filePath, import.meta.url), 'utf8');

    for (const pattern of forbiddenThirdPartyBrandPatterns) {
      expect(sourceText).not.toMatch(pattern);
    }
  });
});

it('uses shared theme controls throughout settings and theme-derived primitive states', () => {
  for (const file of ['SettingsWorkspace', 'UpdatesSettings', 'ProjectSettingsDialog']) {
    const source = readFileSync(new URL(`../src/renderer/src/${file}.tsx`, import.meta.url), 'utf8');
    expect(source).toMatch(/import \{[^}]*Button[^}]*\} from '\.\.\/components\/ui'/);
    expect(source).not.toMatch(/import \{[^}]*Button[^}]*\} from '\.\/ui'/);
  }
  const primitives = readFileSync(new URL('../src/renderer/styles/ui-primitives.css', import.meta.url), 'utf8');
  expect(primitives).not.toMatch(/rgba?\(/);
  expect(settingsWorkspaceSource).toContain('item[mode].accentColor');
  expect(settingsWorkspaceSource).toContain('item[mode].bgPreview');
});

it('reserves macOS traffic-light space only once for desktop titlebar tabs', () => {
  expect(rendererStyles).toContain(':root[data-platform="darwin"] .product-chrome:not(.desktop-shell__chrome)');
  expect(desktopNavigationStyles).toContain('--chrome-leading-inset: 86px');
});

it('keeps titlebar content height independent of its bottom divider', () => {
  expect(desktopNavigationStyles).toMatch(/\.desktop-shell > \.desktop-shell__chrome\s*\{[^}]*box-sizing: content-box/s);
  expect(desktopNavigationStyles).toMatch(/\.desktop-shell__chrome-content\s*\{[^}]*block-size: var\(--chrome-height\)/s);
});

it('uses the same sidebar surface and selection border in settings and the project explorer', () => {
  const settingsNav = /\.settings-workspace__nav\s*\{([^}]+)\}/s.exec(rendererStyles)?.[1];
  expect(settingsNav).toContain('background: var(--os-ui-sidebar-surface)');
  expect(desktopNavigationStyles).toMatch(/\.desktop-sidebar\s*\{[^}]*background: var\(--os-ui-sidebar-surface\)/s);
  const selected = /\.settings-workspace__nav-group \.os-ui-button\[aria-pressed="true"\][^{]*\{([^}]+)\}/s.exec(rendererStyles)?.[1];
  expect(selected).toContain('border-color: var(--os-ui-border)');
});

it('keeps Command Desk dark foreground and inset surfaces from inheriting the light palette', () => {
  const block = /:root\[data-preset="daylight-glass"\]\[data-theme="dark"\]\s*\{([^}]+)\}/s.exec(rendererStyles)?.[1] ?? '';
  const value = (name: string) => new RegExp(`${name}: (#[a-f0-9]+);`).exec(block)?.[1] ?? '';
  expect(getContrastRatio(value('--foreground'), value('--card'))).toBeGreaterThanOrEqual(4.5);
  expect(getRelativeLuminance(value('--canvas'))).toBeLessThan(getRelativeLuminance(value('--card')));
});

it('keeps active editor, analysis, project and export chrome on shared theme roles', () => {
  expect(rendererStyles).not.toContain('--text-muted, #9aa0aa');
  expect(rendererStyles).not.toContain('background: #253044');
  expect(rendererStyles).not.toContain('--workspace-accent: #');
  expect(desktopNavigationStyles).toContain('background: var(--os-ui-sidebar-surface)');
  const analysis = readFileSync(new URL('../src/renderer/components/workspace/rea-video-analysis.css', import.meta.url), 'utf8');
  expect(analysis).not.toContain('--os-text-primary');
  expect(analysis).toContain('var(--os-ui-fg)');
  const shortsExport = readFileSync(new URL('../src/renderer/src/editor/shorts/ShortsBatchExportPanel.tsx', import.meta.url), 'utf8');
  expect(shortsExport).not.toContain('--danger, #ef4444');
  expect(shortsExport).toContain('var(--os-ui-danger)');
});

it('preserves selected navigation and project colors during pointer feedback', () => {
  const primitives = readFileSync(new URL('../src/renderer/styles/ui-primitives.css', import.meta.url), 'utf8');
  expect(primitives).toContain('[aria-pressed="true"]):is(:hover, :active)');
  expect(rendererStyles).toContain('.projects-home__project.projects-home__project--active:is(:hover, :focus-visible)');
});
