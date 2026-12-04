import { useI18n } from './i18n';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { createPortal } from 'react-dom';

import type { ReasoningEffort } from '../../shared/openAiAuth';
import { OPENCODE_CHAT_UNAVAILABLE } from '../../shared/agentChat';
import type { LocalChatModel, LocalChatModelRuntime, LocalChatRuntime } from '../../shared/agentChat';
import { Button, Input } from '../components/ui';
import { buildAgentModelGroups } from './agentModelPickerModel';
import { useAiDomainModel } from './AiDomainModelContext';
import { useChatGptAuth } from './ChatGptAuthContext';
import { useLlmModel } from './LlmProviderContext';

type AgentModelPickerProps = {
  /** Stored effort for the active model, or undefined for the provider default. */
  readonly reasoningEffort: ReasoningEffort | undefined;
  readonly onReasoningEffortChange: (effort: ReasoningEffort | undefined) => void;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly localChatRuntime?: LocalChatRuntime | null | undefined;
  readonly localChatModel?: LocalChatModel | null | undefined;
  readonly onLocalChatRuntimeChange?: ((runtime: LocalChatRuntime | null, model?: LocalChatModel) => void) | undefined;
  readonly runtimeLocked?: boolean;
};

const POPOVER_WIDTH_PX = 380;
const DISCOVERABLE_RUNTIMES = ['claude-code', 'agy', 'codex'] as const;
const LOCAL_CONNECTIONS = {
  opencode: { providerId: 'opencode', providerLabel: 'OpenCode', label: 'OpenCode CLI', hint: OPENCODE_CHAT_UNAVAILABLE },
  codex: { providerId: 'openai', providerLabel: 'OpenAI', label: 'Codex CLI', hint: 'Run codex login in a terminal. OpenScene project tools use the existing approval flow.' },
  'claude-code': { providerId: 'anthropic', providerLabel: 'Anthropic', label: 'Claude Code', hint: 'Install the official CLI and run claude auth login in a terminal. OpenScene project tools use the existing approval flow.' },
  agy: { providerId: 'google_gemini', providerLabel: 'Google', label: 'Antigravity CLI', hint: 'Run agy in a terminal to sign in. OpenScene project tools use the existing approval flow.' }
} as const;
const EFFORT_LABELS: Readonly<Record<string, string>> = {
  none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High',
  xhigh: 'Very high', max: 'Max', ultra: 'Ultra'
};

/**
 * Model selector for the Edit Agent prompt bar: models grouped
 * by provider, connection state per provider, and cloud models listed only once
 * their provider is connected in Settings. The popover renders through a portal
 * because the chat panel and the prompt card both clip overflow.
 */
export function AgentModelPicker({ reasoningEffort, onReasoningEffortChange, onOpenSettings, localChatRuntime = null, localChatModel = null, onLocalChatRuntimeChange, runtimeLocked = false }: AgentModelPickerProps): ReactElement {
  const { t } = useI18n();
  const { selectedModel, setSelectedModelId, models, modelsLoading, hasConnectedProvider, modelLoadErrors, refreshModels } = useAiDomainModel();
  const { credentialStatus } = useLlmModel();
  const chatGptAuth = useChatGptAuth();
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [providerId, setProviderId] = useState<string | null>(null);
  const [localModels, setLocalModels] = useState<Partial<Record<LocalChatModelRuntime, readonly LocalChatModel[]>>>({});
  const [localRevision, setLocalRevision] = useState(0);
  const [localLoading, setLocalLoading] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [anchorStyle, setAnchorStyle] = useState<CSSProperties>({});

  const activeModel = selectedModel('edit-agent');
  const activeLocalConnection = localChatRuntime ? LOCAL_CONNECTIONS[localChatRuntime] : null;
  // The variant control is offered only for models that list effort levels.
  const efforts = localChatRuntime ? localChatModel?.efforts ?? [] : activeModel.efforts ?? [];
  const modelGroups = buildAgentModelGroups({
    activeModelId: activeModel.id,
    credentialStatus,
    chatGptConnected: chatGptAuth.isConnected,
    ...(models === undefined ? {} : { linkedModelIds: models.filter(model => model.openAiAuthMode === 'chatgpt').map(model => model.id) }),
    ...(models === undefined ? {} : { models })
  });
  const localConnections = onLocalChatRuntimeChange ? Object.entries(LOCAL_CONNECTIONS) as [LocalChatRuntime, typeof LOCAL_CONNECTIONS[LocalChatRuntime]][] : [];
  const groups = [...modelGroups];
  for (const [, { providerId, providerLabel }] of localConnections) {
    if (!groups.some(group => group.providerId === providerId)) groups.push({ providerId, providerLabel, models: [] });
  }
  const term = query.trim().toLocaleLowerCase();
  const matches = (value: string): boolean => value.toLocaleLowerCase().includes(term);
  const modelsForRuntime = (runtime: LocalChatRuntime): readonly LocalChatModel[] =>
    localModels[runtime] ?? [];
  // A disconnected provider disappears immediately; fall back to All without selecting a model.
  const selectedProviderId = groups.some(group => group.providerId === providerId) ? providerId : null;
  const visibleGroups = groups.filter(group => selectedProviderId === null || group.providerId === selectedProviderId).map(group => {
    const providerMatches = matches(group.providerLabel);
    return {
      ...group,
      models: group.models.filter(model => providerMatches || matches(model.label) || matches(model.id)),
      connections: localConnections.flatMap(([runtime, connection]) => {
        if (connection.providerId !== group.providerId) return [];
        const showDefault = providerMatches || matches(connection.label);
        const models = modelsForRuntime(runtime).filter(model => showDefault || matches(model.label) || matches(model.id));
        return showDefault || models.length ? [{ runtime, connection, models, showDefault }] : [];
      })
    };
  }).filter(group => group.models.length > 0 || group.connections.length > 0);
  const effortLabel = (effort: ReasoningEffort | undefined): string =>
    effort === undefined ? t('Default') : t(EFFORT_LABELS[effort] ?? effort);

  useEffect(() => {
    if (isOpen) searchRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || typeof window.videoTool?.localChatModels !== 'function') return;
    let current = true;
    setLocalLoading(true);
    void Promise.all(DISCOVERABLE_RUNTIMES.map(async runtime => {
      try {
        const response = await window.videoTool.localChatModels(runtime);
        return [runtime, response.ok ? response.value : []] as const;
      } catch { return [runtime, []] as const; }
    })).then(results => {
      if (!current) return;
      setLocalModels(Object.fromEntries(results));
      setLocalLoading(false);
    });
    return () => { current = false; };
  }, [isOpen, localRevision]);

  // Anchor the portal popover above the trigger, clamped into the viewport.
  useLayoutEffect(() => {
    if (!isOpen) return;
    const position = (): void => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      setAnchorStyle({
        position: 'fixed',
        bottom: Math.max(8, window.innerHeight - rect.top + 8),
        left: Math.max(8, Math.min(rect.right - POPOVER_WIDTH_PX, window.innerWidth - POPOVER_WIDTH_PX - 8)),
        maxHeight: Math.max(0, rect.top - 16)
      });
    };
    position();
    window.addEventListener('resize', position);
    return () => window.removeEventListener('resize', position);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) === true || popoverRef.current?.contains(target) === true) return;
      setIsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  const popover = (
    <div
      id="agent-model-picker-popover"
      ref={popoverRef}
      className="agent-model-picker__popover"
      role="dialog"
      aria-label={t('Model selection')}
      style={anchorStyle}
    >
      <div className="agent-model-picker__providers" role="group" aria-label={t('Filter by provider')}>
        {[{ providerId: null, providerLabel: t('All') }, ...groups].map(provider => (
          <Button key={provider.providerId ?? 'all'} variant="navigation" size="sm"
            aria-pressed={selectedProviderId === provider.providerId}
            onClick={event => {
              setProviderId(provider.providerId);
              event.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest', container: 'nearest' } as ScrollIntoViewOptions & { container: 'nearest' });
            }}>
            {provider.providerLabel}
          </Button>
        ))}
      </div>
      {(hasConnectedProvider || onLocalChatRuntimeChange) && (
        <div className="agent-model-picker__refresh">
          {Object.keys(modelLoadErrors).length > 0 && <span role="status">{t('Could not refresh some model lists.')}</span>}
          <Button variant="ghost" size="sm" disabled={modelsLoading || localLoading} onClick={() => {
            if (hasConnectedProvider) refreshModels();
            setLocalRevision(value => value + 1);
          }}>
            {modelsLoading || localLoading ? t('모델 목록을 불러오는 중…') : t('Refresh models')}
          </Button>
        </div>
      )}
        <div className="agent-model-picker__filters">
          <Input ref={searchRef} value={query} onChange={event => setQuery(event.target.value)}
            aria-label={t('Search models')} placeholder={t('Search models')} />
        </div>
        <div className="agent-model-picker__models" role="group" aria-label={t('Model')}>
          {visibleGroups.length === 0 && <p className="agent-model-picker__hint" role="status">{term
            ? t('No matching models.')
            : modelsLoading ? t('모델 목록을 불러오는 중…') : t('모델 제공자 연결이 필요합니다.')}</p>}
          {visibleGroups.map(group => <section key={group.providerId} className="agent-model-picker__group" aria-label={group.providerLabel}>
          <h3 className="agent-model-picker__group-title">{group.providerLabel}</h3>
          {group.models.map(model => {
            const isActive = !localChatRuntime && model.id === activeModel.id;
            return (
              <button key={model.id} type="button" aria-pressed={isActive}
                className="agent-model-picker__option" title={model.description}
                disabled={runtimeLocked && Boolean(localChatRuntime)}
                onClick={() => { onLocalChatRuntimeChange?.(null); setSelectedModelId('edit-agent', model.id); }}>
                <span className="agent-model-picker__option-copy">
                  <span className="agent-model-picker__option-label">{model.label}</span>
                  {model.providerId === 'openai' && <small>{model.openAiAuthMode === 'chatgpt' ? t('ChatGPT sign-in for Codex') : t('API key')}</small>}
                  {model.description && <small>{model.description}</small>}
                </span>
                {isActive && <span aria-hidden="true">&#10003;</span>}
              </button>
            );
          })}
          {group.connections.flatMap(({ runtime, connection, models, showDefault }) => {
            const options = [...(showDefault && !modelsForRuntime(runtime).some(model => model.isDefault) ? [null] : []), ...models];
            return options.map(model => {
              const isActive = localChatRuntime === runtime && (localChatModel?.id ?? null) === (model?.id ?? null);
              return <button key={`${runtime}/${model?.id ?? ''}`} type="button" className="agent-model-picker__option" aria-pressed={isActive}
                disabled={runtimeLocked || runtime === 'opencode'} onClick={() => onLocalChatRuntimeChange?.(runtime, model ?? undefined)}>
                <span className="agent-model-picker__option-copy">
                  <span className="agent-model-picker__option-label">{model?.label ?? connection.label}</span>
                  <small>{model?.isDefault ? `${connection.label} · ${t('CLI default model')}` : model ? connection.label : modelsForRuntime(runtime).length ? t('CLI default model') : t(connection.hint)}</small>
                </span>
                {isActive && <span aria-hidden="true">&#10003;</span>}
              </button>;
            });
          })}
          </section>)}
        </div>
        {onOpenSettings && <div className="agent-model-picker__refresh"><Button variant="ghost" size="sm"
          onClick={() => { setIsOpen(false); onOpenSettings(); }}>{t('제공자 설정 열기')}</Button></div>}
        {(localChatRuntime || activeModel.id) && (
          <div className="agent-model-picker__reasoning" role="group" aria-label={t('Reasoning level')}>
            <strong>{t('Reasoning level')}</strong>
            {efforts.length > 0 ? (
              <div className="agent-model-picker__levels">
                {[undefined, ...efforts].map(effort => (
                  <Button key={effort ?? 'default'} variant="navigation" size="sm" aria-pressed={reasoningEffort === effort} disabled={runtimeLocked && Boolean(localChatRuntime)}
                    onClick={() => onReasoningEffortChange(effort)}>{effortLabel(effort)}</Button>
                ))}
              </div>
            ) : <p className="agent-model-picker__hint">{t('This model does not provide reasoning levels.')}</p>}
          </div>
        )}
    </div>
  );

  return (
    <div className="agent-model-picker">
      <button
        type="button"
        ref={triggerRef}
        className="agent-model-picker__trigger"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls="agent-model-picker-popover"
        title={t('Model selection')}
        onClick={() => { setQuery(''); setProviderId(null); setIsOpen(!isOpen); }}
      >
        <span className="agent-model-picker__trigger-label">{localChatModel?.label ?? activeLocalConnection?.label ?? activeModel.label}</span>
        <span className="agent-model-picker__trigger-provider">{activeLocalConnection?.providerLabel ?? activeModel.providerLabel}</span>
        {reasoningEffort !== undefined && <span className="agent-model-picker__trigger-provider">{effortLabel(reasoningEffort)}</span>}
        <span aria-hidden="true" className="agent-model-picker__trigger-caret">▾</span>
      </button>
      {isOpen && createPortal(popover, document.body)}
    </div>
  );
}
