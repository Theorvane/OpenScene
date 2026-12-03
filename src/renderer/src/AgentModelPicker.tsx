import { useI18n } from './i18n';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { createPortal } from 'react-dom';

import type { ReasoningEffort } from '../../shared/openAiAuth';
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
  readonly useClaudeCode?: boolean | undefined;
  readonly onClaudeCodeChange?: ((enabled: boolean) => void) | undefined;
  readonly runtimeLocked?: boolean;
};

const POPOVER_WIDTH_PX = 380;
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
export function AgentModelPicker({ reasoningEffort, onReasoningEffortChange, onOpenSettings, useClaudeCode = false, onClaudeCodeChange, runtimeLocked = false }: AgentModelPickerProps): ReactElement {
  const { t } = useI18n();
  const { selectedModel, setSelectedModelId, models, modelsLoading, hasConnectedProvider, modelLoadErrors, refreshModels } = useAiDomainModel();
  const { credentialStatus } = useLlmModel();
  const chatGptAuth = useChatGptAuth();
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [providerId, setProviderId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);
  const settingsButtonRef = useRef<HTMLButtonElement | null>(null);
  const [anchorStyle, setAnchorStyle] = useState<CSSProperties>({});

  const activeModel = selectedModel('edit-agent');
  // The variant control is offered only for models that list effort levels.
  const efforts = activeModel.efforts ?? [];
  const groups = buildAgentModelGroups({
    activeModelId: activeModel.id,
    credentialStatus,
    chatGptConnected: chatGptAuth.isConnected,
    ...(models === undefined ? {} : { linkedModelIds: models.filter(model => model.openAiAuthMode === 'chatgpt').map(model => model.id) }),
    ...(models === undefined ? {} : { models })
  });

  const provider = groups.find(group => group.providerId === (providerId ?? activeModel.providerId)) ?? groups[0];
  const term = query.trim().toLocaleLowerCase();
  const visibleModels = provider?.models.filter(model =>
    model.label.toLocaleLowerCase().includes(term) || model.id.toLocaleLowerCase().includes(term)
  ) ?? [];
  const effortLabel = (effort: ReasoningEffort | undefined): string =>
    effort === undefined ? t('Default') : t(EFFORT_LABELS[effort] ?? effort);

  useEffect(() => {
    if (!isOpen) return;
    if (groups.length > 0) searchRef.current?.focus();
    else settingsButtonRef.current?.focus();
  }, [isOpen, groups.length, modelsLoading]);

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
      {onClaudeCodeChange && <div className="agent-model-picker__models" role="group" aria-label={t('Chat runtime')}>
        <Button variant="ghost" size="sm" aria-pressed={!useClaudeCode} disabled={runtimeLocked} onClick={() => onClaudeCodeChange(false)}>{t('Connected providers')}</Button>
        <Button variant="ghost" size="sm" aria-pressed={useClaudeCode} disabled={runtimeLocked} onClick={() => onClaudeCodeChange(true)}>Claude Code</Button>
        {useClaudeCode && <p className="agent-model-picker__hint">{t('Install the official CLI and run claude auth login in a terminal. This mode supports text chat.')}</p>}
      </div>}
      {!useClaudeCode && hasConnectedProvider && (
        <div className="agent-model-picker__refresh">
          {Object.keys(modelLoadErrors).length > 0 && <span role="status">{t('Could not refresh some model lists.')}</span>}
          <Button variant="ghost" size="sm" disabled={modelsLoading} onClick={refreshModels}>
            {modelsLoading ? t('?? ??? ???? ??') : t('Refresh models')}
          </Button>
        </div>
      )}
      {!useClaudeCode && groups.length === 0 && (
        <div className="agent-model-picker__empty">
          <p role="status">{modelsLoading ? t("모델 목록을 불러오는 중…") : hasConnectedProvider ? t("선택할 수 있는 모델이 없습니다.") : t("모델 제공자 연결이 필요합니다.")}</p>
          {!modelsLoading && onOpenSettings && (
            <Button ref={settingsButtonRef} variant="primary" size="sm" onClick={() => { setIsOpen(false); onOpenSettings(); }}>{t("제공자 설정 열기")}</Button>
          )}
        </div>
      )}
      {!useClaudeCode && provider && <>
        <div className="agent-model-picker__filters">
          <label>
            <span>{t('Provider')}</span>
            <select value={provider.providerId} onChange={event => { setProviderId(event.target.value); setQuery(''); }}>
              {groups.map(group => <option key={group.providerId} value={group.providerId}>{group.providerLabel}</option>)}
            </select>
          </label>
          <Input ref={searchRef} value={query} onChange={event => setQuery(event.target.value)}
            aria-label={t('Search models')} placeholder={t('Search models')} />
        </div>
        <div className="agent-model-picker__models" role="group" aria-label={t('Model')}>
          {visibleModels.length === 0 && <p className="agent-model-picker__hint" role="status">{t('No matching models.')}</p>}
          {visibleModels.map(model => {
            const isActive = model.id === activeModel.id;
            return (
              <button key={model.id} type="button" aria-pressed={isActive}
                className="agent-model-picker__option" title={model.description}
                onClick={() => setSelectedModelId('edit-agent', model.id)}>
                <span className="agent-model-picker__option-copy">
                  <span className="agent-model-picker__option-label">{model.label}</span>
                  {model.description && <small>{model.description}</small>}
                </span>
                {isActive && <span aria-hidden="true">&#10003;</span>}
              </button>
            );
          })}
        </div>
        {provider.providerId === activeModel.providerId && (
          <div className="agent-model-picker__reasoning" role="group" aria-label={t('Reasoning level')}>
            <strong>{t('Reasoning level')}</strong>
            {efforts.length > 0 ? (
              <div className="agent-model-picker__levels">
                {[undefined, ...efforts].map(effort => (
                  <Button key={effort ?? 'default'} variant="navigation" size="sm" aria-pressed={reasoningEffort === effort}
                    onClick={() => onReasoningEffortChange(effort)}>{effortLabel(effort)}</Button>
                ))}
              </div>
            ) : <p className="agent-model-picker__hint">{t('This model does not provide reasoning levels.')}</p>}
          </div>
        )}
      </>}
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
        onClick={() => { setProviderId(null); setQuery(''); setIsOpen(!isOpen); }}
      >
        <span className="agent-model-picker__trigger-label">{useClaudeCode ? 'Claude Code' : activeModel.label}</span>
        {!useClaudeCode && <span className="agent-model-picker__trigger-provider">{activeModel.providerLabel}</span>}
        {!useClaudeCode && reasoningEffort !== undefined && <span className="agent-model-picker__trigger-provider">{effortLabel(reasoningEffort)}</span>}
        <span aria-hidden="true" className="agent-model-picker__trigger-caret">▾</span>
      </button>
      {isOpen && createPortal(popover, document.body)}
    </div>
  );
}
