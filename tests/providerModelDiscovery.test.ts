import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverProviderModels, discoveredCodexModel, resolveDiscoveredLlmModel } from '../src/main/providerModelDiscovery';
import { getLlmProvider } from '../src/shared/llmProviders';

describe('provider model discovery', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses account-authorized model ids that did not exist in the bundled catalog', async () => {
    const fetcher = vi.fn(async () => Response.json({ data: [{ id: 'new-editor-model' }, { id: 'text-embedding-only' }] }));
    vi.stubGlobal('fetch', fetcher);
    const models = await discoverProviderModels(getLlmProvider('openai')!, 'synthetic-key');
    expect(fetcher).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/v1/models' }),
      expect.objectContaining({ headers: { Authorization: 'Bearer synthetic-key' }, redirect: 'error' }));
    expect(models.map(model => model.id)).toEqual(['openai/new-editor-model']);
    expect(resolveDiscoveredLlmModel('openai/new-editor-model')?.providerId).toBe('openai');
  });

  it('uses the active Codex session and reads its returned model capabilities', async () => {
    const fetcher = vi.fn(async () => Response.json({ models: [
      { slug: 'older-test', visibility: 'list', priority: 5 },
      { slug: 'codex-live-test', priority: 1, display_name: 'Live Codex', visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }] },
      { slug: 'internal-model', visibility: 'hide' }
    ] }));
    vi.stubGlobal('fetch', fetcher);
    const models = await discoverProviderModels(getLlmProvider('openai')!, '', { accountId: 'work', accessToken: 'synthetic-token' });
    expect(fetcher).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/backend-api/codex/models', search: '?client_version=0.173.0' }),
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer synthetic-token', 'ChatGPT-Account-Id': 'work' }) }));
    expect(models).toEqual([expect.objectContaining({ id: 'openai/codex-live-test', openAiAuthMode: 'chatgpt', efforts: ['high'] }), expect.objectContaining({ id: 'openai/older-test' })]);
    expect(discoveredCodexModel('openai/codex-live-test')).toBe(true);
  });
});
