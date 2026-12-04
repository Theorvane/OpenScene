import { describe, expect, it } from 'vitest';

import { resolveAgentChatModelSpec, resolveChatGptCodexClientConfig } from '../src/main/agentChatModel';

describe('agent chat model provider resolution', () => {
  it('routes catalog cloud models to their provider adapter and credential slot', () => {
    expect(resolveAgentChatModelSpec('openai/gpt-5')).toMatchObject({
      kind: 'cloud',
      providerId: 'openai',
      adapter: 'openai-compatible',
      credentialKey: 'openaiApiKey',
      rawModelId: 'gpt-5',
      baseUrl: 'https://api.openai.com/v1'
    });
    expect(resolveAgentChatModelSpec('anthropic/claude-sonnet-5')).toMatchObject({
      kind: 'cloud',
      adapter: 'anthropic',
      credentialKey: 'anthropicApiKey',
      rawModelId: 'claude-sonnet-5'
    });
    // Codex-family OpenAI models are served by the Responses API.
    expect(resolveAgentChatModelSpec('openai/gpt-5.3-codex')).toMatchObject({
      kind: 'cloud',
      providerId: 'openai',
      useResponsesApi: true,
      rawModelId: 'gpt-5.3-codex'
    });
    expect(resolveAgentChatModelSpec('openai/gpt-5')).not.toHaveProperty('useResponsesApi');
    expect(resolveAgentChatModelSpec('deepseek/deepseek-chat')).toMatchObject({
      kind: 'cloud',
      adapter: 'openai-compatible',
      credentialKey: 'deepseekApiKey',
      rawModelId: 'deepseek-chat',
      baseUrl: 'https://api.deepseek.com'
    });
    // A provider that only exists in the generated catalog uses its own id as the credential slot.
    expect(resolveAgentChatModelSpec('openrouter/openai/gpt-4o')).toMatchObject({
      kind: 'cloud',
      providerId: 'openrouter',
      adapter: 'openai-compatible',
      credentialKey: 'openrouter',
      rawModelId: 'openai/gpt-4o'
    });
  });

  it.each(['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'])(
    'routes %s through Responses on both OpenAI transports',
    (rawModelId) => {
      const modelId = `openai/${rawModelId}`;
      expect(resolveAgentChatModelSpec(modelId)).toMatchObject({ kind: 'cloud', useResponsesApi: true, rawModelId });
      expect(resolveAgentChatModelSpec(modelId, 'chatgpt')).toMatchObject({ kind: 'chatgpt-codex', useResponsesApi: true, rawModelId });
    }
  );

  it('rejects AgentRouter before constructing an Edit Agent client without approval support', () => {
    expect(() => resolveAgentChatModelSpec('agentrouter/gpt-5.6-sol')).toThrow(
      'preserve tool approvals'
    );
  });

  it('routes explicit Ollama IDs and retained legacy aliases while rejecting unknown models', () => {
    expect(resolveAgentChatModelSpec('qwen2.5-coder')).toEqual({ kind: 'ollama' });
    expect(resolveAgentChatModelSpec('local_ollama/my-custom-model')).toEqual({ kind: 'ollama' });
    expect(() => resolveAgentChatModelSpec('my-custom-local-model')).toThrow();
  });

  it('resolves explicit ChatGPT authentication to a private Responses API Codex client spec', () => {
    // Given
    const modelId = 'openai/gpt-5.3-codex-spark';

    // When
    const spec = resolveAgentChatModelSpec(modelId, 'chatgpt');

    // Then
    expect(spec).toEqual({
      kind: 'chatgpt-codex',
      providerId: 'openai',
      providerLabel: 'OpenAI',
      rawModelId: 'gpt-5.3-codex-spark',
      baseUrl: 'https://chatgpt.com/backend-api/codex',
      accountIdHeader: 'ChatGPT-Account-Id',
      useResponsesApi: true
    });
  });

  it('builds the ChatOpenAI client configuration with OAuth bearer and account headers', () => {
    // Given
    const spec = resolveAgentChatModelSpec('openai/gpt-5.3-codex-spark', 'chatgpt');
    if (spec.kind !== 'chatgpt-codex') {
      throw new Error('Expected a ChatGPT Codex model spec.');
    }

    // When
    const config = resolveChatGptCodexClientConfig(spec, {
      accessToken: 'oauth-access-token',
      accountId: 'account-123'
    }, 'session-abc', 'high');

    // Then
    expect(config).toEqual({
      model: 'gpt-5.3-codex-spark',
      apiKey: 'oauth-access-token',
      useResponsesApi: true,
      // The backend serves SSE only and rejects stored responses; zdrEnabled is
      // LangChain's switch for `store: false`.
      streaming: true,
      zdrEnabled: true,
      reasoning: { effort: 'high' },
      configuration: {
        baseURL: 'https://chatgpt.com/backend-api/codex',
        defaultHeaders: {
          Authorization: 'Bearer oauth-access-token',
          'ChatGPT-Account-Id': 'account-123',
          // The Codex backend 400s without a client identity. This app presents
          // itself as OpenScene; only the OAuth client id stays Codex's, since
          // ChatGPT-subscription sign-in has no public app registration.
          originator: 'openvideo',
          'User-Agent': 'openvideo/0.0.0',
          'session-id': 'session-abc'
        }
      }
    });
  });

  it('rejects a regular OpenAI model when Edit Agent explicitly uses ChatGPT authentication', () => {
    // Given
    const resolve = (): void => {
      resolveAgentChatModelSpec('openai/gpt-5', 'chatgpt');
    };

    // When / Then
    expect(resolve).toThrow('does not serve it');
  });

  it('rejects a non-OpenAI model when Edit Agent explicitly uses ChatGPT authentication', () => {
    // Given
    const resolve = (): void => {
      resolveAgentChatModelSpec('anthropic/claude-sonnet-5', 'chatgpt');
    };

    // When / Then
    expect(resolve).toThrow('only canonical OpenAI Codex-family models');
  });
});
