import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';

import {
  AI_DOMAIN_MODEL_STORAGE_KEY,
  parseAiDomainModelPreferences,
  UNSELECTED_DOMAIN_MODEL,
  type AiDomain,
  type AiDomainModelConfig,
  type AiDomainModelPreferences
} from '../../shared/aiDomainModels';
import { useLlmModel } from './LlmProviderContext';
import { useChatGptAuth } from './ChatGptAuthContext';
import { isProviderConnected, LLM_PROVIDERS } from '../../shared/llmProviders';
import { parseLlmModelKey } from '../../shared/llmModels';
import { ollamaDomainModels } from '../../shared/ollamaModels';

type AiDomainModelContextValue = {
  readonly preferences: AiDomainModelPreferences;
  readonly models: readonly AiDomainModelConfig[];
  readonly modelsLoading: boolean;
  readonly refreshModels: () => void;
  readonly modelLoadErrors: Readonly<Record<string, string>>;
  readonly hasConnectedProvider: boolean;
  readonly selectedModelId: (domain: AiDomain) => string;
  readonly selectedModel: (domain: AiDomain) => AiDomainModelConfig;
  readonly setSelectedModelId: (domain: AiDomain, modelId: string) => void;
};

const AiDomainModelContext = createContext<AiDomainModelContextValue | null>(null);

function getStoredPreferences(): AiDomainModelPreferences {
  if (typeof window === 'undefined') return parseAiDomainModelPreferences(null);

  try {
    const raw = window.localStorage.getItem(AI_DOMAIN_MODEL_STORAGE_KEY);
    if (raw === null) return parseAiDomainModelPreferences(null);
    const stored = JSON.parse(raw) as Partial<Record<AiDomain, string>>;
    const legacy = parseAiDomainModelPreferences(stored);
    const id = stored?.['edit-agent'];
    return { 'edit-agent': legacy['edit-agent'] || (typeof id === 'string' && parseLlmModelKey(id) ? id : '') };
  } catch {
    return parseAiDomainModelPreferences(null);
  }
}

export function AiDomainModelProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const { credentialStatus, ollama, accountRevision } = useLlmModel();
  const { isConnected: chatGptConnected } = useChatGptAuth();
  const [catalog, setCatalog] = useState<{ key: string; revision: number; models: readonly AiDomainModelConfig[] }>({ key: '', revision: 0, models: [] });
  const [catalogRevision, setCatalogRevision] = useState(0);
  const refreshModels = useCallback(() => setCatalogRevision(revision => revision + 1), []);
  const [modelLoadErrors, setModelLoadErrors] = useState<Record<string, string>>({});
  const cloudProviderIds = LLM_PROVIDERS.filter(provider => provider.kind === 'cloud' && provider.adapter !== 'media'
    && isProviderConnected(provider.id, credentialStatus)).map(provider => provider.id);
  if (chatGptConnected) cloudProviderIds.push('chatgpt');
  const sourceKey = cloudProviderIds.join(',');
  const catalogKey = `${accountRevision}:${sourceKey}`;
  useEffect(() => {
    let current = true;
    setModelLoadErrors({});
    if (!sourceKey) {
      setCatalog({ key: catalogKey, revision: catalogRevision, models: [] });
      return;
    }
    const sources = sourceKey.split(',');
    void Promise.all(sources.map(async (source) => {
      try {
        const result = await window.videoTool.providerModels(source);
        return result.ok ? { source, models: result.value } : { source, error: result.error.message };
      } catch {
        return { source, error: 'Could not load models.' };
      }
    })).then(results => {
      if (!current) return;
      const merged = new Map<string, AiDomainModelConfig>();
      const errors: Record<string, string> = {};
      for (const result of results) {
        if (result.models !== undefined) for (const model of result.models) merged.set(model.id, model);
        if (result.error !== undefined) errors[result.source] = result.error;
      }
      setCatalog({ key: catalogKey, revision: catalogRevision, models: [...merged.values()] });
      setModelLoadErrors(errors);
    });
    return () => { current = false; };
  }, [catalogKey, catalogRevision, sourceKey]);
  const models = useMemo(() => [...(catalog.key === catalogKey ? catalog.models : []), ...ollamaDomainModels(ollama?.models ?? [])], [catalog, catalogKey, ollama?.models]);
  const connected = useCallback((model: AiDomainModelConfig) => model.openAiAuthMode === 'chatgpt'
    ? chatGptConnected : isProviderConnected(model.providerId, credentialStatus), [credentialStatus, chatGptConnected]);
  const [preferences, setPreferences] = useState<AiDomainModelPreferences>(getStoredPreferences);

  const setSelectedModelId = useCallback((domain: AiDomain, modelId: string): void => {
    if (modelId && !models.some(model => model.id === modelId && model.available && connected(model))) return;
    setPreferences((current) => {
      const normalized = { ...current, [domain]: modelId };
      try {
        window.localStorage.setItem(AI_DOMAIN_MODEL_STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        // The in-memory preference remains usable when local storage is unavailable.
      }
      return normalized;
    });
  }, [models, connected]);

  const value = useMemo<AiDomainModelContextValue>(
    () => ({
      preferences,
      models,
      modelsLoading: sourceKey.length > 0 && (catalog.key !== catalogKey || catalog.revision !== catalogRevision),
      refreshModels,
      modelLoadErrors,
      hasConnectedProvider: ollama?.status === 'connected' || sourceKey.length > 0,
      selectedModelId: (domain) => preferences[domain],
      selectedModel: (domain) => {
        const model = models.find(model => model.domains.includes(domain) && model.id === preferences[domain]);
        return model?.available && connected(model) ? model : UNSELECTED_DOMAIN_MODEL;
      },
      setSelectedModelId
    }),
    [preferences, setSelectedModelId, models, connected, ollama?.status, sourceKey, modelLoadErrors, refreshModels, catalog.key, catalog.revision, catalogKey, catalogRevision]
  );

  return <AiDomainModelContext.Provider value={value}>{children}</AiDomainModelContext.Provider>;
}

export function useAiDomainModel(): AiDomainModelContextValue {
  const context = useContext(AiDomainModelContext);
  if (context === null) {
    throw new Error('useAiDomainModel must be used within AiDomainModelProvider.');
  }
  return context;
}
