import { SpeechGenerationSettings } from './SpeechGenerationSettings';
import { translate, useI18n } from './i18n';
import type { ProviderAccount, ProviderAccountAction } from '../../shared/providerAccounts';
import { useAiDomainModel } from './AiDomainModelContext';
import { OllamaProviderSettings } from './OllamaProviderSettings';
import { useEffect, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';

import type { LocalFfmpegRuntimeStatus } from '../../shared/exportTypes';
import type { WhisperCppRuntimeStatus } from '../../shared/transcription';
import { AgentExtensionSettings } from './AgentExtensionSettings';
import { LLM_PROVIDERS, POPULAR_LLM_PROVIDER_IDS, isProviderConnected, type LlmProviderInfo } from '../../shared/llmProviders';
import { useChatGptAuth } from './ChatGptAuthContext';
import { TimelineShortcutMap } from './editor/TimelineEditorLayoutControls';
import { useEditorShortcutPreference } from './editor/useEditorShortcutPreference';
import { useLlmModel } from './LlmProviderContext';
import { ProviderConnectDialog, type ProviderOAuthMethod } from './ProviderConnectDialog';
import { THEMES, THEME_PRESETS } from './theme';
import { useTheme } from './ThemeProvider';
import { Button, Input } from '../components/ui';
import { MetadataList, StatusCard } from './ui';
import { classNames } from './ui/classNames';
import { UpdatesSettings } from './UpdatesSettings';
import { EditorLayoutSettings } from './EditorLayoutSettings';
import { LocalChatRuntimeSettings, PROVIDER_LOCAL_RUNTIMES } from './LocalChatRuntimeSettings';
import { PublishingAccountsSettings } from './PublishingAccountsSettings';
import { VideoGenerationSettings } from './VideoGenerationSettings';
const SETTINGS_GROUPS = ['Workspace', 'AI', 'System'] as const;

const SETTINGS_SECTIONS = [
  { id: 'language', group: 'Workspace', title: 'Language', description: 'Display language, Korean, English, 한국어, 영어.' },
  { id: 'appearance', group: 'Workspace', title: 'Appearance', description: 'Theme mode and command desk presets.' },
  { id: 'editor-layout', group: 'Workspace', title: 'Editor Layout', description: 'Show editing tools and resize the timeline preview.' },
  { id: 'local-tools', group: 'System', title: 'Local Tools', description: 'Local runtime readiness for desktop capture, narration, and final export.' },
  { id: 'publishing', group: 'Workspace', title: 'Publishing Accounts', description: 'Connect YouTube, TikTok, or Instagram to deliver exported videos.' },
  { id: 'providers', group: 'AI', title: 'AI Provider Accounts', description: 'Connect OpenAI, Anthropic, other AI providers, and Ollama.' },
  { id: 'speech-generation', group: 'AI', title: 'Voice generation APIs', description: 'Connect OpenAI and ElevenLabs to create narration.' },
  { id: 'video-generation', group: 'AI', title: 'Video generation APIs', description: 'Connect Google Flow (Flow credits), Seedance, Runway, and Luma for the generation canvas.' },
  { id: 'agent-extensions', group: 'AI', title: 'Agent Extensions', description: 'Import editing skills and register MCP servers.' },
  { id: 'edit-agent', group: 'AI', title: 'Edit Agent', description: 'Model choice shared by every editing view.' },
  { id: 'shortcuts', group: 'Workspace', title: 'Shortcuts', description: 'Timeline editor keyboard shortcut remapping.' },
  { id: 'updates', group: 'System', title: 'Updates', description: 'Installed version and how new releases reach this build.' },
  { id: 'data-privacy', group: 'System', title: 'Data & Privacy', description: 'Local storage, provider authorization, and deletion expectations.' }
] as const;

type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
export type SettingsSectionId = SettingsSection['id'];

type ModelTestState =
  | { readonly status: 'idle' }
  | { readonly status: 'running' }
  | { readonly status: 'success'; readonly completion: string }
  | { readonly status: 'error'; readonly error: string };

type FfmpegStatusState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly value: LocalFfmpegRuntimeStatus }
  | { readonly status: 'error'; readonly error: string };

type SettingsWorkspaceProps = {
  readonly onReplayFirstRunOnboarding: () => void;
  readonly onBack: () => void;
  readonly activeSectionId: SettingsSectionId;
  readonly onSectionChange: (sectionId: SettingsSectionId) => void;
  readonly visible?: boolean;
};

// Cloud LLM provider rows derive from the shared provider
// registry for the editing assistant.
const CLOUD_PROVIDERS: readonly LlmProviderInfo[] = LLM_PROVIDERS.filter(
  (provider) => provider.auth === 'api-key' && provider.credentialKey !== undefined && provider.adapter !== 'media'
);

function getSettingsSection(sectionId: SettingsSectionId): SettingsSection {
  return SETTINGS_SECTIONS.find((section) => section.id === sectionId) ?? SETTINGS_SECTIONS[0];
}

function ffmpegStatusText(state: FfmpegStatusState): { readonly tone: 'neutral' | 'success' | 'warning' | 'danger'; readonly text: string } {
  switch (state.status) {
    case 'loading':
      return { tone: 'warning', text: 'Checking local FFmpeg readiness.' };
    case 'error':
      return { tone: 'danger', text: state.error };
    case 'ready':
      switch (state.value.kind) {
        case 'configured':
          return { tone: 'success', text: 'Configured FFmpeg runtime is available for local MP4 export.' };
        case 'system':
          return { tone: 'success', text: 'System FFmpeg runtime is available for local MP4 export.' };
        case 'unavailable':
          return { tone: 'danger', text: state.value.reason };
      }
  }
}

export function SettingsWorkspace({ onReplayFirstRunOnboarding, onBack, activeSectionId, onSectionChange, visible = true }: SettingsWorkspaceProps): ReactElement {
  const { t, language, setLanguage } = useI18n();
  const { family, setFamily, mode, preference, preset, setPreset, setPreference } = useTheme();
  const { credentialStatus, providerConfig, accountRevision, refreshCredentialStatus } = useLlmModel();
  const { models: agentModels, selectedModel: selectedAgentModel, setSelectedModelId: setAgentModel, hasConnectedProvider, modelLoadErrors } = useAiDomainModel();
  const selectedModel = selectedAgentModel('edit-agent');
  const selectedModelId = selectedModel.id;
  const setSelectedModelId = (id: string) => setAgentModel('edit-agent', id);
  const [connectTarget, setConnectTarget] = useState<LlmProviderInfo | null>(null);
  const chatGptAuth = useChatGptAuth();
  const [showAllProviders, setShowAllProviders] = useState(false);
  const [providerFilter, setProviderFilter] = useState('');
  const [accounts, setAccounts] = useState<Record<string, readonly ProviderAccount[]>>({});
  const [accountError, setAccountError] = useState('');
  const [accountBusy, setAccountBusy] = useState(false);
  const [testState, setTestState] = useState<ModelTestState>({ status: 'idle' });
  const [ffmpegState, setFfmpegState] = useState<FfmpegStatusState>({ status: 'loading' });
  const [ffmpegCheck, setFfmpegCheck] = useState(0);
  const [whisper, setWhisper] = useState<WhisperCppRuntimeStatus | null>(null);
  const [whisperError, setWhisperError] = useState('');
  const [installingRuntime, setInstallingRuntime] = useState<'ffmpeg' | 'whisper' | null>(null);
  const [installError, setInstallError] = useState('');
  const recheckRuntimes = (): void => {
    setFfmpegState({ status: 'loading' });
    setWhisper(null);
    setWhisperError('');
    setFfmpegCheck(check => check + 1);
  };
  const installRuntime = async (runtime: 'ffmpeg' | 'whisper'): Promise<void> => {
    setInstallingRuntime(runtime);
    setInstallError('');
    try {
      const response = await window.videoTool.installLocalRuntime(runtime);
      if (!response.ok) setInstallError(response.error.message);
    } catch {
      setInstallError('Could not start the local runtime installer.');
    } finally {
      recheckRuntimes();
      setInstallingRuntime(null);
    }
  };
  const { shortcutPreferences, updateShortcutPreferences } = useEditorShortcutPreference();
  const [sectionQuery, setSectionQuery] = useState('');
  const activeSection = getSettingsSection(activeSectionId);
  const query = sectionQuery.trim().toLowerCase();
  const matchingSections = SETTINGS_SECTIONS.filter((section) =>
    [section.group, section.title, section.description, translate(section.group, 'ko'), translate(section.title, 'ko')]
      .join(' ').toLowerCase().includes(query)
  );
  const ffmpegView = ffmpegStatusText(ffmpegState);

  useEffect(() => {
    let mounted = true;
    window.videoTool.getFfmpegRuntimeStatus()
      .then((response) => {
        if (!mounted) return;
        setFfmpegState(response.ok ? { status: 'ready', value: response.value } : { status: 'error', error: response.error.message });
      })
      .catch((error: unknown) => {
        if (!mounted) return;
        setFfmpegState({ status: 'error', error: error instanceof Error ? error.message : 'FFmpeg readiness could not be checked.' });
      });
    void window.videoTool.getTranscriptionRuntimeStatus?.().then(response => {
      if (!mounted) return;
      if (response.ok) setWhisper(response.value);
      else setWhisperError(response.error.message);
    }).catch(() => {
      if (mounted) setWhisperError('Whisper.cpp readiness could not be checked.');
    });
    return () => {
      mounted = false;
    };
  }, [ffmpegCheck]);

  const runModelTest = async (): Promise<void> => {
    setTestState({ status: 'running' });
    try {
      const response = await window.videoTool.executeLlmPrompt({
        modelId: selectedModelId,
        openAiAuthMode: selectedModel.openAiAuthMode ?? 'api-key',
        prompt: 'Reply with a short one-sentence greeting to confirm you are online.',
        ...(providerConfig.ollamaBaseUrl ? { ollamaBaseUrl: providerConfig.ollamaBaseUrl } : {})
      });
      if (response.ok && response.value.ok && response.value.completion) {
        setTestState({ status: 'success', completion: response.value.completion });
        return;
      }
      setTestState({ status: 'error', error: response.ok ? response.value.error ?? 'Model test failed with no error detail.' : response.error.message });
    } catch (error: unknown) {
      setTestState({ status: 'error', error: error instanceof Error ? error.message : 'Model test failed.' });
    }
  };

  useEffect(() => {
    if (activeSectionId !== 'providers' || !window.videoTool.providerAccounts) return;
    let current = true;
    const providers = [...CLOUD_PROVIDERS.map(provider => provider.id), 'chatgpt'];
    void Promise.all(providers.map(async provider => {
      const result = await window.videoTool.providerAccounts(provider, { kind: 'list' });
      return [provider, result.ok ? result.value : []] as const;
    })).then(entries => { if (current) setAccounts(Object.fromEntries(entries)); })
      .catch(() => { if (current) setAccountError('Could not load saved accounts.'); });
    return () => { current = false; };
  }, [activeSectionId, accountRevision, chatGptAuth.state]);

  const updateAccount = async (provider: string, action: ProviderAccountAction): Promise<boolean> => {
    setAccountError('');
    setAccountBusy(true);
    try {
      const result = await window.videoTool.providerAccounts(provider, action);
      if (!result.ok) {
        setAccountError(result.error.message);
        return false;
      }
      setAccounts(current => ({ ...current, [provider]: result.value }));
      if (provider === 'chatgpt') await chatGptAuth.refresh();
      await refreshCredentialStatus();
      return true;
    } catch {
      setAccountError('Could not update provider accounts.');
      return false;
    } finally {
      setAccountBusy(false);
    }
  };

  const isProviderKeyStored = (provider: LlmProviderInfo): boolean =>
    provider.credentialKey !== undefined && credentialStatus[provider.credentialKey] === true;

  /** OpenAI is one unified provider with two methods: API key and ChatGPT sign-in. */
  const isProviderLinked = (provider: LlmProviderInfo): boolean =>
    isProviderKeyStored(provider) || (provider.id === 'openai' && chatGptAuth.isConnected);

  const chatGptSignInMethod: ProviderOAuthMethod = {
    label: 'Codex device authorization',
    description: 'Sign in with ChatGPT on another device to run Codex-family models.',
    isConnected: chatGptAuth.isConnected,
    isConnecting: chatGptAuth.state === 'connecting',
    ...(chatGptAuth.deviceAuthorization === undefined ? {} : { deviceAuthorization: chatGptAuth.deviceAuthorization }),
    ...(chatGptAuth.error === undefined ? {} : { error: chatGptAuth.error }),
    onSignIn: chatGptAuth.connect,
    onCancel: chatGptAuth.cancel
  };

  const renderProviderAccount = (provider: LlmProviderInfo): ReactElement => {
    const apiAccounts = accounts[provider.id] ?? [];
    const oauthAccounts = provider.id === 'openai' ? accounts.chatgpt ?? [] : [];
    const linked = isProviderLinked(provider);
    const runtime = PROVIDER_LOCAL_RUNTIMES[provider.id];

    return (
      <div key={provider.id} className="settings-provider-account">
        <div className="settings-provider-account__heading">
          <h4>{provider.label}</h4>
          {(!runtime || linked) && <span className="settings-tag" data-active={linked}>{linked ? t("Active") : t("Not connected")}</span>}
        </div>
        <div className="settings-list">
          <div className="settings-list__row">
            <div className="settings-list__main settings-list__main--stacked">
              <span className="settings-list__name">{t("Accounts")}</span>
              {apiAccounts.length === 0 && oauthAccounts.length === 0 && (
                <span className="settings-list__note">{provider.description}</span>
              )}
            </div>
            <Button variant="default" disabled={accountBusy} onClick={() => setConnectTarget(provider)}>{t("+ Add account")}</Button>
          </div>
          {[...apiAccounts.map(account => ({ ...account, source: provider.id })),
            ...oauthAccounts.map(account => ({ ...account, source: 'chatgpt' }))].map(account => (
            <div key={`${account.source}/${account.id}`} className="settings-list__row">
              <div className="settings-list__main">
                <span className="settings-list__name">{account.label}</span>
                {provider.id === 'openai' && <span className="settings-tag">{account.source === 'chatgpt' ? 'ChatGPT' : t("API key")}</span>}
                {account.active && <span className="settings-tag">{t("Active")}</span>}
              </div>
              <div className="settings-list__actions">
                {!account.active && <Button variant="default" disabled={accountBusy} onClick={() => void updateAccount(account.source, { kind: 'select', id: account.id })}>{t("Use account")}</Button>}
                <Button variant="ghost" disabled={accountBusy} onClick={() => void updateAccount(account.source, { kind: 'remove', id: account.id })}>{t("Remove")}</Button>
              </div>
            </div>
          ))}
          {runtime && <LocalChatRuntimeSettings runtime={runtime.id} name={runtime.name} visible={visible} />}
        </div>
        {[provider.id, ...(provider.id === 'openai' ? ['chatgpt'] : [])].filter(source => modelLoadErrors?.[source]).map(source => (
          <StatusCard key={source} tone="warning">{t('Could not load {provider} models. {error}', { provider: source === 'chatgpt' ? 'ChatGPT' : provider.label, error: modelLoadErrors[source]! })}</StatusCard>
        ))}
      </div>
    );
  };

  const renderActiveSection = (): ReactNode => {
    switch (activeSectionId) {
      case 'language':
        return (
          <div className="settings-list">
            <div className="settings-list__row">
              <label className="settings-list__name" htmlFor="settings-language">{t('Display language')}</label>
              <select id="settings-language" className="settings-row-select" value={language}
                onChange={event => setLanguage(event.currentTarget.value === 'en' ? 'en' : 'ko')}>
                <option value="ko" lang="ko">한국어</option>
                <option value="en" lang="en">English</option>
              </select>
            </div>
          </div>
        );
      case 'appearance':
        return (
          <>
            <div className="settings-list">
              <div className="settings-list__row">
                <div className="settings-list__main settings-list__main--stacked">
                  <span className="settings-list__name">{t("Theme mode")}</span>
                  <span className="settings-list__note">{t('Active mode: {mode}', { mode: t(mode === 'dark' ? 'Dark' : 'Light') })}</span>
                </div>
                <div className="settings-control-row" role="group" aria-label={t("Theme mode")}>
                  <Button variant={preference === 'light' ? 'primary' : 'default'} aria-pressed={preference === 'light'} onClick={() => setPreference('light')}>{t("Light")}</Button>
                  <Button variant={preference === 'dark' ? 'primary' : 'default'} aria-pressed={preference === 'dark'} onClick={() => setPreference('dark')}>{t("Dark")}</Button>
                  <Button variant={preference === 'system' ? 'primary' : 'default'} aria-pressed={preference === 'system'} onClick={() => setPreference('system')}>{t("System")}</Button>
                </div>
              </div>
            </div>
            <div className="settings-preset-grid" role="group" aria-label={t('Color theme')}>
              {THEMES.map(item => (
                <Button key={item.id} className="settings-preset-card" type="button" aria-pressed={item.id === family} onClick={() => setFamily(item.id)}>
                  <span aria-hidden="true" className="settings-preset-card__swatch preset-swatch" style={{ '--preset-preview-accent': item.swatches[mode][2], '--preset-preview-bg': item.swatches[mode][0] } as CSSProperties} />
                  <strong>{item.label}</strong><small>{item.description}</small>
                </Button>
              ))}
            </div>
            {!family && <div className="settings-preset-grid" role="group" aria-label={t('Legacy theme presets')}>
              {THEME_PRESETS.map((item) => (
                <Button key={item.id} className="settings-preset-card" type="button" aria-pressed={item.id === preset} onClick={() => setPreset(item.id)}>
                  <span aria-hidden="true" className={classNames('settings-preset-card__swatch', 'preset-swatch', `preset-swatch--${item.id}`)}
                    style={{ '--preset-preview-accent': item[mode].accentColor, '--preset-preview-bg': item[mode].bgPreview } as CSSProperties} />
                  <strong>{item.label}</strong>
                  <small>{t(item.description)}</small>
                </Button>
              ))}
            </div>}
          </>
        );
      case 'editor-layout':
        return <EditorLayoutSettings />;
      case 'agent-extensions':
        return <AgentExtensionSettings />;
      case 'speech-generation':
        return <SpeechGenerationSettings visible={visible} />;
      case 'video-generation':
        return <VideoGenerationSettings visible={visible} />;
      case 'publishing':
        return <PublishingAccountsSettings />;
      case 'local-tools':
        return (
          <>
            <p className="settings-account-intro">{t('Installing tools may download files. Linux system packages may require administrator authorization.')}</p>
            <div className="settings-list">
              <div className="settings-list__row">
                <div className="settings-list__main settings-list__main--stacked">
                  <span className="settings-list__name">FFmpeg</span>
                  <span className="settings-list__note" role="status">{t(ffmpegView.text)}</span>
                </div>
                {ffmpegView.tone !== 'success' && <Button disabled={installingRuntime !== null || ffmpegState.status === 'loading'}
                  onClick={() => void installRuntime('ffmpeg')}>{t(installingRuntime === 'ffmpeg' ? 'Installing…' : 'Install FFmpeg')}</Button>}
              </div>
              <div className="settings-list__row">
                <div className="settings-list__main settings-list__main--stacked">
                  <span className="settings-list__name">Whisper.cpp</span>
                  <span className="settings-list__note" role="status">{t(whisperError || (whisper === null ? 'Checking Whisper.cpp readiness.'
                    : whisper.ready ? 'Local speech transcription is ready.' : whisper.reason ?? 'Whisper.cpp is unavailable.'))}</span>
                </div>
                {whisper?.ready !== true && <Button disabled={installingRuntime !== null || (whisper === null && !whisperError)}
                  onClick={() => void installRuntime('whisper')}>{t(installingRuntime === 'whisper' ? 'Installing…' : 'Install Whisper.cpp')}</Button>}
              </div>
              <div className="settings-list__row">
                <Button disabled={installingRuntime !== null || ffmpegState.status === 'loading'} onClick={recheckRuntimes}>{t('Check again')}</Button>
              </div>
            </div>
            {installError && <StatusCard tone="warning">{t(installError)}</StatusCard>}
          </>
        );
      case 'providers': {
        const hasSavedAccount = (provider: LlmProviderInfo): boolean => isProviderLinked(provider) ||
          (accounts[provider.id]?.length ?? 0) > 0 || (provider.id === 'openai' && (accounts.chatgpt?.length ?? 0) > 0);
        const connectedProviders = CLOUD_PROVIDERS.filter(hasSavedAccount);
        const popularProviders = CLOUD_PROVIDERS.filter(
          (provider) => !hasSavedAccount(provider) && POPULAR_LLM_PROVIDER_IDS.includes(provider.id)
        );
        const providerQuery = providerFilter.trim().toLowerCase();
        const otherProviders = CLOUD_PROVIDERS.filter(
          (provider) => !hasSavedAccount(provider) && !POPULAR_LLM_PROVIDER_IDS.includes(provider.id)
        );
        const matchedOtherProviders = otherProviders.filter(
          (provider) => providerQuery.length === 0 || provider.label.toLowerCase().includes(providerQuery) || provider.id.toLowerCase().includes(providerQuery)
        );
        const visibleOtherProviders = matchedOtherProviders.slice(0, 40);
        return (
          <>
            <p className="settings-account-intro">{t("Connect a provider account to make its supported models available in the chat model picker.")}</p>
            {Object.keys(modelLoadErrors ?? {}).length > 0 && (
              <Button variant="default" onClick={() => void refreshCredentialStatus().catch(() => setAccountError('Could not refresh providers.'))}>{t("Refresh model lists")}</Button>
            )}
            {accountError && <StatusCard tone="danger">{accountError}</StatusCard>}
            {connectedProviders.length > 0 && (
              <div className="settings-group">
                <h3 className="settings-subheading">{t("Saved providers")}</h3>
                {connectedProviders.map(renderProviderAccount)}
              </div>
            )}
            {popularProviders.length > 0 && (
              <div className="settings-group">
                <h3 className="settings-subheading">{t("Popular providers")}</h3>
                {popularProviders.map(renderProviderAccount)}
              </div>
            )}
            <div className="settings-group">
              <h3 className="settings-subheading">OpenCode</h3>
              <div className="settings-list">
                <LocalChatRuntimeSettings runtime="opencode" name="OpenCode CLI" visible={visible} />
              </div>
            </div>
            <OllamaProviderSettings />

            {!showAllProviders ? (
              <Button variant="ghost" className="settings-show-all" onClick={() => setShowAllProviders(true)}>
                {t('Show all providers ({count} more)', { count: otherProviders.length })}
              </Button>
            ) : (
              <div className="settings-group">
                <h3 className="settings-subheading">{t("All providers")}</h3>
                <div className="settings-model-search">
                  <Input
                    type="search"
                    aria-label={t("Search providers")}
                    placeholder={t("Search providers")}
                    value={providerFilter}
                    onChange={(event) => setProviderFilter(event.target.value)}
                    spellCheck={false}
                  />
                  {providerFilter.length > 0 && (
                    <Button variant="ghost" onClick={() => setProviderFilter('')} aria-label={t("Clear provider search")}>✕</Button>
                  )}
                </div>
                {visibleOtherProviders.length === 0
                  ? <p className="settings-list__empty" role="status">{t("No providers found.")}</p>
                  : visibleOtherProviders.map(renderProviderAccount)}
                {matchedOtherProviders.length > visibleOtherProviders.length && (
                  <p className="settings-list__note">{t('{count} more providers — refine your search.', { count: matchedOtherProviders.length - visibleOtherProviders.length })}</p>
                )}
              </div>
            )}

            <StatusCard tone="neutral">{t("API keys live in main-process safe storage, are write-only from this screen, and are never rendered back.")}</StatusCard>
            {connectTarget !== null && connectTarget.credentialKey !== undefined && (
              <ProviderConnectDialog
                provider={connectTarget}
                onConnect={(key, label) => updateAccount(connectTarget.id, { kind: 'add', key, label: label ?? '' })}
                onClose={() => setConnectTarget(null)}
                {...(connectTarget.id === 'openai' ? { oauthMethod: chatGptSignInMethod } : {})}
              />
            )}
          </>
        );
      }
      case 'edit-agent':
        return (
          <>
            <label className="field-label" htmlFor="primary-model">{t("Primary LLM model")}</label>
            <select id="primary-model" value={selectedModelId} onChange={(event) => setSelectedModelId(event.target.value)}>
              <option value="">{t(hasConnectedProvider ? '사용할 모델을 선택하세요' : '모델 제공자 연결이 필요합니다')}</option>
              {agentModels.filter(model => model.available && (isProviderConnected(model.providerId, credentialStatus) || (chatGptAuth.isConnected && model.openAiAuthMode === 'chatgpt')))
                .map(model => <option key={model.id} value={model.id}>{model.providerLabel} → {model.label}</option>)}
            </select>
            <StatusCard tone="neutral"><strong>{selectedModel.label}</strong>: {selectedModel.description}</StatusCard>
            <Button variant="default" onClick={() => void runModelTest()} disabled={!selectedModelId || testState.status === 'running'}>{testState.status === 'running' ? t("Testing...") : t("Test selected model")}</Button>
            {testState.status === 'success' && <StatusCard tone="success">{t("Model responded:")} {testState.completion}</StatusCard>}
            {testState.status === 'error' && <StatusCard tone="danger">{testState.error}</StatusCard>}
          </>
        );
      case 'shortcuts':
        return (
          <>
            <TimelineShortcutMap shortcutPreferences={shortcutPreferences} onShortcutPreferencesChange={updateShortcutPreferences} />
            <StatusCard tone="neutral">{t("Shortcut changes persist locally and apply immediately inside the Editing workspace.")}</StatusCard>
          </>
        );
      case 'updates':
        return <UpdatesSettings />;
      case 'data-privacy':
        return (
          <>
            <MetadataList items={[{ term: t('Projects'), description: t('Stored under local Electron user data.') }, { term: t('Exports'), description: t('Opened and revealed through main-process actions only.') }, { term: t('Provider secrets'), description: t('Sent to main-process safe storage instead of plain localStorage.') }]} />
            <StatusCard tone="success">{t('No account system, analytics, crash reporting, cloud upload, or hidden provider network work is implemented.')}</StatusCard>
            <Button variant="default" onClick={onReplayFirstRunOnboarding}>{t("Replay setup")}</Button>
          </>
        );
    }
  };

  return (
    <div className="settings-workspace">
      <h1 id="settings-title" className="visually-hidden">{t("Settings")}</h1>

      <nav className="settings-workspace__nav" aria-label={t("Settings categories")}>
        <Button variant="ghost" className="settings-workspace__back" onClick={onBack}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m12 6-6 6 6 6M6 12h13" />
          </svg>{t("편집으로 돌아가기")}</Button>
        <Input type="search" aria-label={t("Search settings")} placeholder={t("Search settings")} value={sectionQuery}
          onChange={(event) => setSectionQuery(event.currentTarget.value)} />
        {SETTINGS_GROUPS.map((group) => {
          const sections = matchingSections.filter((section) => section.group === group);
          if (sections.length === 0) return null;
          return (
            <div key={group} className="settings-workspace__nav-group" role="group" aria-label={t(group)}>
              <span aria-hidden="true">{t(group)}</span>
              {sections.map((section) => (
                <Button key={section.id} variant="ghost" aria-controls="settings-active-section" aria-pressed={section.id === activeSectionId}
                  onClick={() => onSectionChange(section.id)}>
                  {t(section.title)}
                </Button>
              ))}
            </div>
          );
        })}
        {matchingSections.length === 0 && <p role="status">{t("No matching settings.")}</p>}
      </nav>

      <div className="settings-workspace__body" key={activeSection.id}>
        <section id="settings-active-section" className="settings-section" role="region" aria-labelledby={`settings-section-${activeSection.id}`}>
          <h2 id={`settings-section-${activeSection.id}`}>{t(activeSection.title)}</h2>
          {renderActiveSection()}
        </section>
      </div>
    </div>
  );
}
