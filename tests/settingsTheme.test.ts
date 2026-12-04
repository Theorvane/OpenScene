// @vitest-environment jsdom
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
vi.mock('../src/renderer/src/LlmProviderContext', () => ({ useLlmModel: () => ({ credentialStatus: {}, providerConfig: {}, ollama: { status: 'disconnected', models: [] }, refreshCredentialStatus: vi.fn() }) }));
vi.mock('../src/renderer/src/AiDomainModelContext', () => ({ useAiDomainModel: () => ({ models: [], selectedModel: () => ({ id: 'test' }), setSelectedModelId: vi.fn(), modelLoadErrors: [] }) }));
vi.mock('../src/renderer/src/ChatGptAuthContext', () => ({ useChatGptAuth: () => ({ state: 'idle' }) }));
const settingsPath = '../src/renderer/src/SettingsWorkspace';
const { SettingsWorkspace } = await import(settingsPath);
function SettingsFixture() {
  const [activeSectionId, onSectionChange] = useState('providers');
  return createElement(SettingsWorkspace, { activeSectionId, onSectionChange, onBack: vi.fn(), onReplayFirstRunOnboarding: vi.fn() });
}
const themePath = '../src/renderer/src/ThemeProvider';
const { ThemeProvider } = await import(themePath);
const i18nPath = '../src/renderer/src/i18n';
const { setLanguage } = await import(i18nPath);
import { THEME_PRESETS } from '../src/renderer/src/theme';
afterEach(() => { localStorage.clear(); document.body.innerHTML = ''; });
it('keeps local editing runtimes available without a generation or Chrome sign-in entry', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const open = vi.fn();
  Object.assign(window, { videoTool: { openGoogleFlowChrome: open,
    getFfmpegRuntimeStatus: async () => ({ ok: true, value: { kind: 'unavailable' } }) } });
  setLanguage('en');
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(ThemeProvider, null, createElement(SettingsWorkspace, {
      activeSectionId: 'local-tools', onSectionChange: vi.fn(), onBack: vi.fn(), onReplayFirstRunOnboarding: vi.fn()
    }))));
    expect(host.textContent).toContain('FFmpeg');
    expect(host.textContent).toContain('Whisper.cpp');
    expect(host.textContent).not.toContain('Google Flow');
    expect(host.textContent).not.toContain('Open Google Flow in Chrome');
    expect(open).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); }
});
it('applies settings navigation, theme modes and each preset through the shared controls', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, { videoTool: { getFfmpegRuntimeStatus: async () => ({ ok: true, value: { kind: 'unavailable' } }) } });
  setLanguage('en');
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const click = async (label: string) => {
    const button = [...host.querySelectorAll('button')].find(button => button.textContent === label);
    expect(button, label).toBeDefined();
    await act(async () => button!.click());
  };
  try {
    await act(async () => root.render(createElement(ThemeProvider, null, createElement(SettingsFixture))));
    await click('Appearance');
    expect(host.querySelector('nav button[aria-pressed="true"]')?.classList.contains('os-ui-button')).toBe(true);
    for (const mode of ['light', 'dark'] as const) {
      await click(mode === 'light' ? 'Light' : 'Dark');
      expect(document.documentElement.dataset.theme).toBe(mode);
      const cards = [...host.querySelectorAll<HTMLButtonElement>('.settings-preset-card')];
      for (const [index, preset] of THEME_PRESETS.entries()) {
        await act(async () => cards[index]!.click());
        expect(document.documentElement.dataset.preset).toBe(preset.id);
        expect(cards[index]!.getAttribute('aria-pressed')).toBe('true');
        const swatch = cards[index]!.querySelector<HTMLElement>('.preset-swatch')!;
        expect(swatch.style.getPropertyValue('--preset-preview-accent')).toBe(preset[mode].accentColor);
        expect(swatch.style.getPropertyValue('--preset-preview-bg')).toBe(preset[mode].bgPreview);
      }
      if (process.env.OPENSCENE_THEME_SNAPSHOTS) writeFileSync(`/tmp/openscene-settings-${mode}.html`, `<!doctype html><html data-theme="${mode}" data-preset="obsidian-pro" style="color-scheme:${mode}"><head><link rel="stylesheet" href="file://${process.cwd()}/src/renderer/src/styles.css"><link rel="stylesheet" href="file://${process.cwd()}/src/renderer/styles/ui-tokens.css"><link rel="stylesheet" href="file://${process.cwd()}/src/renderer/styles/ui-primitives.css"></head><body>${host.innerHTML}</body></html>`);
    }
  } finally { await act(async () => root.unmount()); }
});
