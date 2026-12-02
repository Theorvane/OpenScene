import type { AiDomainModelConfig } from '../shared/aiDomainModels';
import { getLlmModel } from '../shared/llmModels';
import type { LlmProviderInfo } from '../shared/llmProviders';
import { CHATGPT_CODEX_ENDPOINT_METADATA, chatGptCodexClientHeaders } from './chatGptOAuthService';

// Match the upstream Codex release used for the version-gated catalog request.
export const CODEX_MODEL_CATALOG_CLIENT_VERSION = '0.173.0';

const discovered = new Map<string, readonly AiDomainModelConfig[]>();

export function discoveredCodexModel(id: string): boolean {
  return discovered.get('chatgpt')?.some(model => model.id === id) === true;
}

export function resolveDiscoveredLlmModel(id: string) {
  const known = getLlmModel(id);
  for (const models of discovered.values()) {
    const model = models.find(candidate => candidate.id === id);
    if (model) return {
      ...known,
      ...model,
      category: 'editor-assistant' as const,
      badge: known?.badge ?? 'SMART' as const,
      defaultMode: 'api' as const
    };
  }
  return known;
}

type ModelRow = {
  id?: string; name?: string; display_name?: string; displayName?: string; slug?: string;
  description?: string; visibility?: string; priority?: number; supportedGenerationMethods?: string[];
  inputTokenLimit?: number; context_window?: number;
  supported_reasoning_levels?: { effort?: string }[];
};

export async function discoverProviderModels(
  provider: LlmProviderInfo,
  apiKey: string,
  codex?: { accessToken: string; accountId: string }
): Promise<readonly AiDomainModelConfig[]> {
  const source = codex ? 'chatgpt' : provider.id;
  const gemini = provider.adapter === 'gemini';
  const anthropic = provider.adapter === 'anthropic';
  const baseUrl = codex ? CHATGPT_CODEX_ENDPOINT_METADATA.baseUrl
    : gemini ? 'https://generativelanguage.googleapis.com/v1beta'
      : provider.baseUrl ?? (anthropic ? 'https://api.anthropic.com/v1' : '');
  if (!baseUrl) throw new Error('This provider does not expose a supported model list.');
  const headers: Record<string, string> = codex ? {
    Authorization: `Bearer ${codex.accessToken}`,
    [CHATGPT_CODEX_ENDPOINT_METADATA.accountIdHeader]: codex.accountId,
    ...chatGptCodexClientHeaders('model-discovery')
  } : gemini ? { 'x-goog-api-key': apiKey }
    : anthropic ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
      : { Authorization: `Bearer ${apiKey}` };
  const signal = AbortSignal.timeout(15_000);
  const url = new URL(`${baseUrl.replace(/\/$/, '')}/models`);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('The provider model API URL is invalid.');
  if (codex) url.searchParams.set('client_version', CODEX_MODEL_CATALOG_CLIENT_VERSION);

  const models = new Map<string, AiDomainModelConfig>();
  const priorities = new Map<string, number>();
  for (let page = 0; page < 20; page++) {
    const response = await fetch(url, { headers, signal, redirect: 'error' });
    if (!response.ok) throw new Error(`Model list returned HTTP ${response.status}.`);
    const payload = await response.json() as {
      models?: ModelRow[]; data?: ModelRow[]; nextPageToken?: string; has_more?: boolean; last_id?: string;
    };
    const rows = payload.models ?? payload.data;
    if (!Array.isArray(rows)) throw new Error('The provider returned an unsupported model list.');
    for (const row of rows) {
      if (row === null || typeof row !== 'object') continue;
      if (gemini && (!Array.isArray(row.supportedGenerationMethods) || !row.supportedGenerationMethods.includes('generateContent'))) continue;
      if (codex && row.visibility !== undefined && row.visibility !== 'list') continue;
      const nativeId = codex ? row.slug : gemini ? row.name?.replace(/^models\//, '') : row.id;
      if (typeof nativeId !== 'string' || !nativeId || nativeId.length > 256) continue;
      if (!codex && /(?:embedding|rerank|moderation|whisper|imagegen|dall-e|(?:^|[-/])(?:tts|audio|realtime|transcribe)(?:[-/]|$))/i.test(nativeId)) continue;
      const id = `${provider.id}/${nativeId}`;
      const context = row.context_window ?? row.inputTokenLimit;
      const efforts = Array.isArray(row.supported_reasoning_levels)
        ? row.supported_reasoning_levels.flatMap(item => typeof item?.effort === 'string' ? [item.effort] : []) : [];
      if (codex && Number.isFinite(row.priority)) priorities.set(id, row.priority!);
      models.set(id, {
        id, providerId: provider.id, providerLabel: provider.label,
        label: [row.display_name, row.displayName].find(value => typeof value === 'string' && value.length > 0) ?? nativeId,
        description: typeof row.description === 'string' ? row.description : `${provider.label} model`,
        executionPath: 'api', domains: ['edit-agent'], available: true,
        ...(codex ? { openAiAuthMode: 'chatgpt' } : {}),
        ...(typeof context === 'number' && context > 0 ? { contextWindow: `${Math.round(context / 1000)}k` } : {}),
        ...(efforts.length ? { efforts } : {})
      });
    }
    if (gemini && payload.nextPageToken) url.searchParams.set('pageToken', payload.nextPageToken);
    else if (anthropic && payload.has_more && payload.last_id) url.searchParams.set('after_id', payload.last_id);
    else break;
  }
  const result = [...models.values()];
  if (codex) result.sort((left, right) =>
    (priorities.get(left.id) ?? Infinity) - (priorities.get(right.id) ?? Infinity));
  discovered.set(source, result);
  return result;
}
