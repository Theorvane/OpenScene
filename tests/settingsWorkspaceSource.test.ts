import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const SETTINGS_SOURCE_URL = new URL('../src/renderer/src/SettingsWorkspace.tsx', import.meta.url);

describe('Settings workspace source contract', () => {
  it('organizes settings into the requested local-first sections and reads only safe FFmpeg readiness', async () => {
    const source = await readFile(SETTINGS_SOURCE_URL, 'utf8');

    for (const heading of ['Appearance', 'Local Tools', 'AI Provider Accounts', 'Edit Agent', 'Data & Privacy']) {
      expect(source).toContain(`title: '${heading}'`);
    }
    expect(source).toContain('window.videoTool.getFfmpegRuntimeStatus');
    // Voice/video generation models are managed inside their workspaces now;
    // Settings keeps only the chat-model surfaces.
    expect(source).not.toContain('AiDomainModelSelector domain="voice-generation"');
    expect(source).not.toContain('AiDomainModelSelector domain="video-generation"');
    expect(source).toContain('Primary LLM model');
    expect(source).toContain('Whisper.cpp');
    expect(source).not.toContain("title: 'Video'");
    expect(source).not.toMatch(/executablePath|argv|args:/);
  });

  it('keeps provider credentials write-only through the connect dialog and safe storage IPC', async () => {
    const [source, dialog] = await Promise.all([
      readFile(SETTINGS_SOURCE_URL, 'utf8'),
      readFile(new URL('../src/renderer/src/ProviderConnectDialog.tsx', import.meta.url), 'utf8')
    ]);

    expect(source).toContain('window.videoTool.providerAccounts');
    expect(source).toContain("{ kind: 'remove', id: account.id }");
    expect(source).not.toContain('value={providerConfig[field.keyName]');
    expect(source).not.toContain('updateProviderConfig({ [field.keyName]');
    expect(dialog).toContain('type="password"');
    expect(dialog).toContain('API key is required');
    expect(dialog).toContain('never shown again');
    expect(dialog).not.toContain('localStorage');
  });

  it('splits providers into Connected and Popular lists with a connect dialog', async () => {
    const source = await readFile(SETTINGS_SOURCE_URL, 'utf8');

    expect(source).toContain("from '../../shared/llmProviders'");
    expect(source).toContain('Saved providers');
    expect(source).toContain('Popular providers');
    expect(source).toContain('settings-list__row');
    expect(source).toContain('ProviderConnectDialog');
    expect(source).toContain('+ Add account');
    expect(source).toContain('<OllamaProviderSettings />');
    expect(source).not.toContain('Media providers');
    expect(source).not.toContain('MEDIA_PROVIDERS.map');
    // OpenAI stays one unified entry, now advertising both login methods.
    expect(source).not.toContain('OPENAI_CODEX_PROVIDER');
    expect(source).not.toContain('Sign in — not supported yet');
  });

  it('uses provider accounts as the activation surface', async () => {
    const source = await readFile(SETTINGS_SOURCE_URL, 'utf8');

    expect(source).toContain('settings-provider-account');
    expect(source).toContain('linked ? t("Active") : t("Not connected")');
    expect(source).toContain('Use account');
    expect(source).not.toContain('setModelVisibility');
    expect(source).not.toContain("case 'models':");
  });

  it('exposes the full catalog behind popular defaults, a Show all providers list, and render caps', async () => {
    const source = await readFile(SETTINGS_SOURCE_URL, 'utf8');

    expect(source).toContain('POPULAR_LLM_PROVIDER_IDS');
    expect(source).toContain('Show all providers');
    expect(source).toContain('Search providers');
    expect(source).toContain('matchedOtherProviders.slice(0, 40)');
  });

  it('uses stateful section buttons with an active labeled content region', async () => {
    const source = await readFile(SETTINGS_SOURCE_URL, 'utf8');

    expect(source).toContain('activeSectionId');
    expect(source).toContain('onSectionChange(section.id)');
    expect(source).toContain('aria-pressed={section.id === activeSectionId}');
    expect(source).toContain('aria-controls="settings-active-section"');
    expect(source).toContain('id="settings-active-section"');
    expect(source).toContain('role="region"');
    expect(source).not.toMatch(/<a key=\{section\.title\} href=/);
  });

  it('exposes a replay setup action from Data & Privacy', async () => {
    const source = await readFile(SETTINGS_SOURCE_URL, 'utf8');

    expect(source).toContain('onReplayFirstRunOnboarding');
    expect(source).toContain('Replay setup');
    expect(source).toContain('Data & Privacy');
  });
});
