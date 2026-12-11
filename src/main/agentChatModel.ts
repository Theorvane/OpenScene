import { providerRequestUsage } from './providerUsage';
import { ollamaNativeModelId } from '../shared/ollamaModels';
import { randomUUID } from 'node:crypto';

import { ChatOllama } from '@langchain/ollama';
import { AGY_CHAT_UNAVAILABLE, LOCAL_CHAT_MODEL_IDS, LOCAL_CHAT_MODEL_NAME, toolsForAgentInteractionMode, type LocalChatRuntime } from '../shared/agentChat';
import { invokeLocalChat } from './localCliChat';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { DynamicStructuredTool } from '@langchain/core/tools';
import { resolveDiscoveredLlmModel, discoveredCodexModel } from './providerModelDiscovery';
import { parseLlmModelKey } from '../shared/llmModels';
import { getLlmProvider } from '../shared/llmProviders';
import { isOpenAiCodexModelKey, type ReasoningEffort } from '../shared/openAiAuth';
import type { OpenAiAuthMode } from '../shared/openAiAuth';
import { AIMessage, isAIMessage, type AIMessageChunk, type BaseMessage } from '@langchain/core/messages';
import type { AgentChatModelFactory, AgentChatModelOptions } from './agentChatGraph';
import type { CredentialStore } from './credentialStore';
import { CHATGPT_CODEX_ENDPOINT_METADATA, chatGptCodexClientHeaders } from './chatGptOAuthService';
import { AGENT_ROUTER_EDIT_AGENT_UNAVAILABLE_REASON, AGENT_ROUTER_PROVIDER_ID } from '../shared/agentRouter';

const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';

export type AgentChatModelSpec =
  | { readonly kind: 'ollama' }
  | {
      readonly kind: 'chatgpt-codex';
      readonly providerId: 'openai';
      readonly providerLabel: 'OpenAI';
      readonly rawModelId: string;
      readonly baseUrl: string;
      readonly accountIdHeader: string;
      readonly useResponsesApi: true;
    }
  | {
      readonly kind: 'cloud';
      readonly providerId: string;
      readonly providerLabel: string;
      readonly adapter: 'openai-compatible' | 'anthropic' | 'gemini';
      readonly credentialKey: string;
      /** Provider-native model id (the part after the provider prefix). */
      readonly rawModelId: string;
      readonly baseUrl?: string;
      /** OpenAI Codex and GPT-6 models use Responses for tool calls. */
      readonly useResponsesApi?: boolean;
    };

type ChatGptCodexCredentials = {
  readonly accessToken: string;
  readonly accountId: string;
};

type ChatGptOAuthCredentialsService = {
  readonly acquireCredentials: () => Promise<ChatGptCodexCredentials>;
};

export class AgentChatModelConfigurationError extends Error {
  override readonly name = 'AgentChatModelConfigurationError';
}

/**
 * Resolve which chat-model client serves a canonical model key. Unknown keys
 * fall back to Ollama so custom locally pulled models keep working, matching
 * the pre-catalog behavior.
 */
export function resolveAgentChatModelSpec(
  modelId: string,
  openAiAuthMode: OpenAiAuthMode = 'api-key'
): AgentChatModelSpec {
  const model = resolveDiscoveredLlmModel(modelId);
  const parsedModel = parseLlmModelKey(modelId);
  if (openAiAuthMode === 'chatgpt') {
    if (model === undefined || parsedModel === null || model.providerId !== 'openai' || parsedModel.providerId !== 'openai') {
      throw new AgentChatModelConfigurationError(
        'ChatGPT authentication supports only canonical OpenAI Codex-family models for Edit Agent.'
      );
    }
    if (!isOpenAiCodexModelKey(modelId) && !discoveredCodexModel(modelId)) {
      throw new AgentChatModelConfigurationError(
        `ChatGPT authentication cannot run Edit Agent model "${modelId}" because the ChatGPT backend does not serve it.`
      );
    }
    return {
      kind: 'chatgpt-codex',
      providerId: 'openai',
      providerLabel: 'OpenAI',
      rawModelId: parsedModel.modelId,
      baseUrl: CHATGPT_CODEX_ENDPOINT_METADATA.baseUrl,
      accountIdHeader: CHATGPT_CODEX_ENDPOINT_METADATA.accountIdHeader,
      useResponsesApi: true
    };
  }
  if (model?.providerId === AGENT_ROUTER_PROVIDER_ID) {
    throw new AgentChatModelConfigurationError(AGENT_ROUTER_EDIT_AGENT_UNAVAILABLE_REASON);
  }
  if (model?.providerId === 'local_ollama') {
    return { kind: 'ollama' };
  }
  if (model === undefined) throw new AgentChatModelConfigurationError('Connect a model provider and explicitly select an available model.');
  const provider = getLlmProvider(model.providerId);
  if (
    provider === undefined ||
    provider.kind !== 'cloud' ||
    provider.credentialKey === undefined ||
    provider.adapter === 'ollama' ||
    provider.adapter === 'media'
  ) {
    throw new AgentChatModelConfigurationError('This provider adapter is unavailable.');
  }
  const rawModelId = parseLlmModelKey(modelId)?.modelId ?? modelId;
  const useResponsesApi = provider.id === 'openai' && (rawModelId.includes('codex') || /^gpt-6[.-]/.test(rawModelId));
  return {
    kind: 'cloud',
    providerId: provider.id,
    providerLabel: provider.label,
    adapter: provider.adapter,
    credentialKey: provider.credentialKey,
    rawModelId,
    ...(provider.baseUrl === undefined ? {} : { baseUrl: provider.baseUrl }),
    ...(useResponsesApi ? { useResponsesApi: true } : {})
  };
}

function openAiReasoningConfig(effort: ReasoningEffort | undefined) {
  switch (effort) {
    case 'none':
    case 'minimal':
    case 'low':
    case 'medium':
    case 'high':
    case 'xhigh':
    case 'max':
      return { reasoning: { effort } };
    default:
      return {};
  }
}

export function resolveChatGptCodexClientConfig(
  spec: Extract<AgentChatModelSpec, { kind: 'chatgpt-codex' }>,
  credentials: ChatGptCodexCredentials,
  sessionId: string,
  reasoningEffort?: ReasoningEffort | undefined
) {
  return {
    model: spec.rawModelId,
    apiKey: credentials.accessToken,
    useResponsesApi: spec.useResponsesApi,
    // The ChatGPT backend answers only server-sent events, and it refuses
    // server-side response storage. `streaming` makes invoke() stream and
    // reassemble; `zdrEnabled` is LangChain's switch for `store: false`.
    // Sending neither is what returns a bare "400 (no body)".
    streaming: true,
    zdrEnabled: true,
    ...openAiReasoningConfig(reasoningEffort),
    configuration: {
      baseURL: spec.baseUrl,
      defaultHeaders: {
        Authorization: `Bearer ${credentials.accessToken}`,
        [spec.accountIdHeader]: credentials.accountId,
        ...chatGptCodexClientHeaders(sessionId)
      }
    }
  };
}

async function createCloudChatModel(
  spec: Extract<AgentChatModelSpec, { kind: 'cloud' }>,
  apiKey: string,
  reasoningEffort: ReasoningEffort | undefined
): Promise<BaseChatModel> {
  if (spec.adapter === 'anthropic') {
    const { ChatAnthropic } = await import('@langchain/anthropic');
    return new ChatAnthropic({
      model: spec.rawModelId,
      apiKey,
      // Anthropic-compatible gateways keep the wire format under their own host.
      ...(spec.baseUrl === undefined ? {} : { anthropicApiUrl: spec.baseUrl })
    });
  }
  if (spec.adapter === 'gemini') {
    const { ChatGoogleGenerativeAI } = await import('@langchain/google-genai');
    return new ChatGoogleGenerativeAI({ model: spec.rawModelId, apiKey });
  }
  const { ChatOpenAI } = await import('@langchain/openai');
  return new ChatOpenAI({
    model: spec.rawModelId,
    apiKey,
    ...(spec.useResponsesApi === true ? { useResponsesApi: true } : {}),
    // Only OpenAI-family reasoning models accept an effort setting; other
    // OpenAI-compatible endpoints ignore an unknown field, so gate on provider.
    ...(spec.providerId === 'openai' ? openAiReasoningConfig(reasoningEffort) : {}),
    ...(spec.baseUrl === undefined ? {} : { configuration: { baseURL: spec.baseUrl } })
  });
}

/**
 * Model factory for the Edit Agent graph. The provider is resolved per model
 * key: Ollama models talk to the local engine, catalog cloud models bind the
 * same tool set through their provider's LangChain client (Anthropic, Gemini,
 * or any OpenAI-compatible endpoint) with the API key read from main-process
 * safe storage at call time (keys never enter the renderer or the graph
 * config).
 */
export function modelUsesResponsesApi(modelId: string, openAiAuthMode?: OpenAiAuthMode): boolean {
  try {
    const spec = resolveAgentChatModelSpec(modelId, openAiAuthMode);
    return spec.kind === 'chatgpt-codex' || (spec.kind === 'cloud' && spec.useResponsesApi === true);
  } catch {
    return false;
  }
}

function stripResponsesOnlyPhase(messages: readonly BaseMessage[]): BaseMessage[] {
  return messages.map((message) => {
    if (!isAIMessage(message) || !Array.isArray(message.content)) return message;
    let changed = false;
    const cleaned = message.content.map((block) => {
      if (typeof block === 'object' && block !== null && 'phase' in block) {
        changed = true;
        const { phase: _phase, ...rest } = block as Record<string, unknown>;
        return rest;
      }
      return block;
    });
    if (!changed) return message;
    return new AIMessage({
      content: cleaned as AIMessage['content'],
      ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}),
      ...(message.additional_kwargs ? { additional_kwargs: message.additional_kwargs } : {}),
      ...(message.response_metadata ? { response_metadata: message.response_metadata } : {})
    });
  });
}

async function invokeEditorModel(
  model: Pick<BaseChatModel, 'invoke' | 'stream'>,
  messages: BaseMessage[],
  options?: AgentChatModelOptions
) {
  const config = options?.signal ? { signal: options.signal } : undefined;
  if (!options?.onText) return model.invoke(messages, config);

  let aggregate: AIMessageChunk | undefined;
  let lastText = '';
  let lastUpdate = 0;
  for await (const chunk of await model.stream(messages, config)) {
    aggregate = aggregate ? aggregate.concat(chunk) : chunk;
    const now = Date.now();
    if (aggregate.text !== lastText && now - lastUpdate >= 40) {
      lastText = aggregate.text;
      lastUpdate = now;
      options.onText(lastText);
    }
  }
  if (!aggregate) throw new Error('The model returned an empty response stream.');
  if (aggregate.text !== lastText) options.onText(aggregate.text);
  return aggregate;
}

export function createAgentChatModel(
  tools: readonly DynamicStructuredTool[],
  credentialStore: CredentialStore | null = null,
  chatGptOAuthService: ChatGptOAuthCredentialsService | null = null
): AgentChatModelFactory {
  return ({ modelId, ollamaBaseUrl, openAiAuthMode, reasoningEffort, interactionMode = 'project-tools' }) => {
    const [baseModelId, ...modelNameParts] = modelId.split('/');
    const runtime = (Object.keys(LOCAL_CHAT_MODEL_IDS) as LocalChatRuntime[]).find(id => LOCAL_CHAT_MODEL_IDS[id] === baseModelId);
    if (runtime) {
      if (runtime === 'agy') throw new AgentChatModelConfigurationError(AGY_CHAT_UNAVAILABLE);
      if (modelNameParts.length && (modelNameParts.length !== (runtime === 'opencode' ? 2 : 1) || modelNameParts.some(part => !LOCAL_CHAT_MODEL_NAME.test(part)))) {
        throw new AgentChatModelConfigurationError('Invalid local CLI model selection.');
      }
      const editorTools = toolsForAgentInteractionMode(tools, interactionMode);
      return { invoke: (messages, options) => invokeLocalChat(runtime, messages, options, modelNameParts.join('/') || undefined, reasoningEffort, editorTools) };
    }
    const permittedTools = toolsForAgentInteractionMode(tools, interactionMode);
    const spec = resolveAgentChatModelSpec(modelId, openAiAuthMode);
    const usesResponsesApi = spec.kind === 'chatgpt-codex' || (spec.kind === 'cloud' && spec.useResponsesApi === true);
    const usageEpoch = providerRequestUsage.epoch();
    const invokeAndRecord = async (
      model: Parameters<typeof invokeEditorModel>[0],
      messages: Parameters<typeof invokeEditorModel>[1],
      options: Parameters<typeof invokeEditorModel>[2]
    ): ReturnType<typeof invokeEditorModel> => {
      const prepared = usesResponsesApi ? messages : stripResponsesOnlyPhase(messages);
      const result = await invokeEditorModel(model, prepared, options);
      providerRequestUsage.record(spec.kind === 'chatgpt-codex' ? 'codex' : spec.kind === 'ollama' ? 'local_ollama' : spec.providerId, result.usage_metadata, usageEpoch);
      return result;
    };

    if (spec.kind === 'ollama') {
      const baseUrl = (ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL).replace(/\/$/, '');
      return { invoke: (messages, options) => {
        options?.signal?.throwIfAborted();
        // Ollama's SDK does not register its streaming request until response
        // headers arrive. client.abort() therefore cannot cancel a server that
        // never sends headers. Bind the invocation signal to fetch itself,
        // including body consumption, and isolate clients between invocations.
        const invocationSignal = options?.signal;
        const client = new ChatOllama({ model: ollamaNativeModelId(modelId) ?? modelId, baseUrl, fetch: (url, init) => {
          const signals = [invocationSignal, init?.signal].filter((value): value is AbortSignal => value !== undefined && value !== null);
          return fetch(url, { ...init, ...(signals.length === 0 ? {} : { signal: AbortSignal.any(signals) }) });
        } });
        const model = permittedTools.length === 0 ? client : client.bindTools([...permittedTools]);
        return invokeAndRecord(model, [...messages], options);
      } };
    }

    if (spec.kind === 'chatgpt-codex') {
      return {
        invoke: async (messages, options) => {
          options?.signal?.throwIfAborted();
          if (chatGptOAuthService === null) {
            throw new AgentChatModelConfigurationError('ChatGPT authentication is unavailable for Edit Agent.');
          }
          const credentials = await chatGptOAuthService.acquireCredentials();
          options?.signal?.throwIfAborted();
          const { ChatOpenAI } = await import('@langchain/openai');
          const cloudModel = new ChatOpenAI(
            resolveChatGptCodexClientConfig(spec, credentials, randomUUID(), reasoningEffort)
          );
          const model = permittedTools.length === 0 ? cloudModel : cloudModel.bindTools([...permittedTools]);
          return invokeAndRecord(model, [...messages], options);
        }
      };
    }

    return {
      invoke: async (messages, options) => {
        options?.signal?.throwIfAborted();
        const apiKey = (await credentialStore?.getCredentialValue(spec.credentialKey))?.trim();
        options?.signal?.throwIfAborted();
        if (apiKey === undefined || apiKey.length === 0) {
          throw new AgentChatModelConfigurationError(`API key for ${spec.providerLabel} is missing. Connect the provider in Settings first.`);
        }
        const cloudModel = await createCloudChatModel(spec, apiKey, reasoningEffort);
        if (permittedTools.length > 0 && cloudModel.bindTools === undefined) {
          throw new Error(`${spec.providerLabel} client does not support tool calling in this build.`);
        }
        const model = permittedTools.length === 0 ? cloudModel : cloudModel.bindTools!([...permittedTools]);
        return invokeAndRecord(model, [...messages], options);
      }
    };
  };
}
