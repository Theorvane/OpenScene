import { spawnProcessTree } from './windowsProcessTree';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { DynamicStructuredTool } from '@langchain/core/tools';
import { buildCliEditorRequest, parseCliEditorResponse } from './localCliEditorProtocol';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { AGY_CHAT_UNAVAILABLE, OPENCODE_CHAT_UNAVAILABLE, LOCAL_CHAT_MODEL_IDS, LOCAL_CHAT_MODEL_NAME, localReasoningLevels, type LocalChatModel, type LocalChatRuntime } from '../shared/agentChat';
import { localProcesses } from './localProcesses';
import { localCliTokenTotal, providerRequestUsage } from './providerUsage';

const MAX_OUTPUT = 4 * 1024 * 1024;
const CLAUDE_CHAT_ARGS = [
  '--print', '--verbose', '--output-format', 'stream-json', '--no-session-persistence', '--safe-mode', '--no-chrome',
  '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disallowedTools', 'mcp__*',
  '--permission-mode', 'dontAsk'
];

type CliEvent = {
  readonly type?: string;
  readonly subtype?: string;
  readonly is_error?: boolean;
  readonly result?: string;
  readonly usage?: unknown;
  readonly event?: { readonly type?: string; readonly delta?: { readonly type?: string; readonly text?: string } };
};

type AgyEvent = {
  readonly event?: string;
  readonly step_update?: { readonly step_type?: string; readonly text_delta?: string };
  readonly result?: { readonly status?: string; readonly response?: string; readonly error?: string; readonly usage?: unknown };
};

type CodexEvent = {
  readonly type?: string;
  readonly item?: { readonly type?: string; readonly text?: string };
  readonly error?: { readonly message?: string };
  readonly message?: string;
  readonly usage?: unknown;
};

type OpenCodeEvent = {
  readonly type?: string;
  readonly part?: { readonly text?: string; readonly tokens?: unknown };
  readonly error?: { readonly name?: string; readonly message?: string; readonly status?: number; readonly data?: { readonly message?: string } };
};

export function openCodeWindowsInstallPath(): string {
  return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'OpenScene', 'cli', 'opencode.exe');
}


export function localChatExecutable(runtime: LocalChatRuntime): string {
  const windows = process.platform === 'win32';
  const command = runtime === 'claude-code' ? 'claude' : runtime;
  const name = windows ? `${command}.exe` : command;
  const native = runtime === 'agy' && windows && process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'agy', 'bin', name)
    : join(homedir(), '.local', 'bin', name);
  if (existsSync(native)) return native;
  if (runtime === 'opencode') {
    const installed = windows ? openCodeWindowsInstallPath() : join(homedir(), '.opencode', 'bin', name);
    if (existsSync(installed)) return installed;
    if (windows && process.env.APPDATA) {
      const npmBinary = join(process.env.APPDATA, 'npm', 'node_modules', '@opencode', 'cli', 'bin', name);
      if (existsSync(npmBinary)) return npmBinary;
    }
  }
  if (runtime === 'codex' && windows && process.env.LOCALAPPDATA) {
    const installed = join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin', name);
    if (existsSync(installed)) return installed;
  }
  if (process.platform !== 'win32') {
    for (const directory of ['/opt/homebrew/bin', '/usr/local/bin']) {
      const file = join(directory, name);
      if (existsSync(file)) return file;
    }
  }
  return name;
}

export async function discoverClaudeCodeModels(): Promise<LocalChatModel[]> {
  const env = { ...process.env };
  delete env.CLAUDECODE;
  const child = localProcesses.launch(() => spawnProcessTree(localChatExecutable('claude-code'), [
    ...CLAUDE_CHAT_ARGS, '--input-format', 'stream-json'
  ], { cwd: tmpdir(), env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'ignore'] }), true);
  try {
    return await new Promise<LocalChatModel[]>((resolve, reject) => {
      const requestId = 'openscene-models';
      const lines = createInterface({ input: child.stdout });
      const finish = (models?: LocalChatModel[]): void => {
        clearTimeout(timer);
        lines.close();
        if (models) resolve(models);
        else reject(new Error('Claude Code did not return its model list.'));
      };
      const timer = setTimeout(() => finish(), 8000);
      child.once('error', () => finish());
      child.once('close', () => finish());
      child.stdin.on('error', () => finish());
      let bytes = 0;
      child.stdout.on('data', (chunk: Buffer) => { bytes += chunk.length; if (bytes > MAX_OUTPUT) finish(); });
      lines.on('line', line => {
        let message: { type?: string; response?: { request_id?: string; response?: { models?: unknown } } } | null;
        try { message = JSON.parse(line); } catch { return; }
        if (message?.type !== 'control_response' || message.response?.request_id !== requestId) return;
        const catalog = message.response.response?.models;
        if (!Array.isArray(catalog)) { finish(); return; }
        const models = new Map<string, LocalChatModel>();
        for (const { value, displayName, description, supportedEffortLevels } of catalog.filter(entry => entry !== null && typeof entry === 'object')) {
          if (typeof value !== 'string' || !LOCAL_CHAT_MODEL_NAME.test(value) || typeof displayName !== 'string') continue;
          const isDefault = value === 'default';
          const label = (isDefault && typeof description === 'string' ? description.split(' · ')[0]! : displayName).trim().slice(0, 120);
          const efforts = Array.isArray(supportedEffortLevels) ? localReasoningLevels(supportedEffortLevels) : [];
          if (label && !models.has(value)) models.set(value, { id: value, label, ...(efforts.length ? { efforts } : {}), ...(isDefault ? { isDefault } : {}) });
        }
        finish([...models.values()]);
      });
      // Initialize the CLI control stream without sending a user prompt.
      child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: requestId, request: { subtype: 'initialize' } })}\n`);
    });
  } finally { await localProcesses.terminate(child); }
}

function assertChatAvailable(runtime: LocalChatRuntime): void {
  // Native tool denies do not suppress ambient lifecycle hooks or plugins.
  // Never send context until upstream customization isolation is established.
  if (runtime === 'agy') throw new Error(AGY_CHAT_UNAVAILABLE);
  if (runtime === 'opencode') throw new Error(OPENCODE_CHAT_UNAVAILABLE);
}

export async function invokeLocalChat(runtime: LocalChatRuntime,
  messages: readonly BaseMessage[], options?: { signal?: AbortSignal; onText?: (text: string) => void }, model?: string, reasoningEffort?: string, editorTools: readonly DynamicStructuredTool[] = []
): Promise<AIMessage> {
  // V1 ignores V2 policies; V2 global/system policies can override project denies.
  // Fail before launching any subprocess until an enforceable profile exists.
  assertChatAvailable(runtime);
  const request = buildCliEditorRequest(messages, editorTools);
  if (request.images.length && runtime !== 'codex' && runtime !== 'claude-code') {
    throw new Error('This CLI transport cannot receive video frame images. Use speech/timeline evidence or select a vision-capable Claude Code or Codex CLI connection.');
  }
  const timeout = AbortSignal.timeout(5 * 60 * 1000);
  const usageEpoch = providerRequestUsage.epoch();
  const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  signal.throwIfAborted();
  const cwd = await mkdtemp(join(tmpdir(), 'openscene-cli-chat-'));
  const label = { codex: 'Codex CLI', agy: 'Antigravity CLI', 'claude-code': 'Claude Code', opencode: 'OpenCode' }[runtime];
  const login = { codex: 'codex login', agy: 'agy', 'claude-code': 'claude auth login', opencode: 'opencode auth login' }[runtime];
  try {
    signal.throwIfAborted();
    // Authentication stays with the user-installed Claude Code binary.
    const env = { ...process.env };
    delete env.CLAUDECODE;
    if (runtime === 'opencode') await writeFile(join(cwd, 'opencode.json'), JSON.stringify({
      permissions: [{ action: '*', resource: '*', effect: 'deny' }],
      policies: ['tool.use', 'mcp.use', 'plugin.use'].map(action => ({ action, resource: '*', effect: 'deny' })),
      snapshots: false
    }));
    signal.throwIfAborted();
    const args = runtime === 'opencode' ? ['run', '--standalone', '--archived', '--format', 'json'] : runtime === 'codex' ? [
      '--ask-for-approval', 'never', 'exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules',
      '--skip-git-repo-check', '--sandbox', 'read-only', '--disable', 'shell_tool',
      '--config', 'web_search="disabled"', '--config', 'mcp_servers={}', '-'
    ] : runtime === 'agy' ? [
      '--input-format', 'stream-json', '--output-format', 'stream-json', '--disable-slash-commands',
      '--settings', JSON.stringify({ toolPermission: 'strict', permissions: { deny: [
        'read_file(*)', 'write_file(*)', 'command(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)'
      ] } })
    ] : [...CLAUDE_CHAT_ARGS, '--include-partial-messages'];
    if (request.images.length && runtime === 'claude-code') args.push('--input-format', 'stream-json');
    if (runtime === 'codex') {
      for (const [index, image] of request.images.entries()) {
        const extension = image.mediaType === 'image/jpeg' ? 'jpg' : image.mediaType.split('/')[1]!;
        const file = join(cwd, `frame-${index + 1}.${extension}`);
        await writeFile(file, Buffer.from(image.data, 'base64'), { flag: 'wx', mode: 0o600 });
        args.splice(-1, 0, '--image', file);
      }
    }
    const reportText = (text: string): void => { if (!editorTools.length) options?.onText?.(text); };
    const effort = localReasoningLevels([reasoningEffort])[0];
    if (runtime === 'codex') {
      if (model) args.splice(-1, 0, '--model', model);
      if (effort) args.splice(-1, 0, '--config', `model_reasoning_effort=${JSON.stringify(effort)}`);
    } else if (model) args.push('--model', runtime === 'opencode' && effort ? `${model}#${effort}` : model);
    if (effort && (runtime === 'claude-code' || runtime === 'agy') && !['none', 'minimal', 'ultra'].includes(effort)) args.push('--effort', effort);
    signal.throwIfAborted();
    const child = localProcesses.launch(() => spawnProcessTree(localChatExecutable(runtime), args,
      { cwd, env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] }), true);
    const terminate = (): void => { void localProcesses.terminate(child); };
    signal.addEventListener('abort', terminate, { once: true });
    if (signal.aborted) terminate();
    try {
      return await new Promise<AIMessage>((resolve, reject) => {
        const lines = createInterface({ input: child.stdout });
        let bytes = 0;
        let streamed = '';
        let lastCodexMessage: string | undefined;
        let totalTokens = 0;
        let result: { success: boolean; text?: string | undefined; error?: string | undefined } | undefined;
        let diagnostic = '';
        const count = (chunk: Buffer): void => {
          bytes += chunk.length;
          if (bytes > MAX_OUTPUT) terminate();
        };
        child.stdout.on('data', count);
        child.stderr.on('data', (chunk: Buffer) => {
          count(chunk);
          if (diagnostic.length < 4096) diagnostic += chunk.toString('utf8').slice(0, 4096 - diagnostic.length);
        });
        lines.on('line', line => {
          if (signal.aborted || bytes > MAX_OUTPUT) return;
          let entry: unknown;
          try { entry = JSON.parse(line); } catch { return; }
          let text: unknown;
          if (runtime === 'agy') {
            const event = entry as AgyEvent | null;
            if (event?.event === 'result') {
              result = { success: event.result?.status === 'SUCCESS', text: event.result?.response, error: event.result?.error };
              totalTokens = localCliTokenTotal(runtime, event.result?.usage) ?? 0;
              child.stdin.end();
            }
            if (event?.event === 'step_update' && event.step_update?.step_type === 'agent_response') text = event.step_update.text_delta;
          } else if (runtime === 'codex') {
            const event = entry as CodexEvent | null;
            if (event?.type === 'item.completed' && event.item?.type === 'agent_message') {
              if (streamed) streamed += '\n\n';
              text = event.item.text;
              if (typeof text === 'string') lastCodexMessage = text;
            }
            if (event?.type === 'turn.completed') {
              result = { success: true, ...(editorTools.length ? { text: lastCodexMessage } : {}) };
              totalTokens = localCliTokenTotal(runtime, event.usage) ?? 0;
            }
            if (event?.type === 'turn.failed' || event?.type === 'error') {
              result = { success: false, error: event.error?.message ?? event.message };
            }
          } else if (runtime === 'opencode') {
            const event = entry as OpenCodeEvent | null;
            if (event?.type === 'text') text = event.part?.text;
            if (event?.type === 'step_finish') totalTokens += localCliTokenTotal(runtime, event.part?.tokens) ?? 0;
            if (event?.type === 'error') {
              result = { success: false, error: [event.error?.status, event.error?.data?.message ?? event.error?.message ?? event.error?.name].filter(Boolean).join(' ') };
            }
          } else {
            const event = entry as CliEvent | null;
            if (event?.type === 'result') {
              result = { success: event.subtype === 'success' && !event.is_error, text: event.result, error: event.result };
              totalTokens = localCliTokenTotal(runtime, event.usage) ?? 0;
            }
            const delta = event?.type === 'stream_event' && event.event?.type === 'content_block_delta' ? event.event.delta : undefined;
            if (delta?.type === 'text_delta') text = delta.text;
          }
          if (typeof text === 'string') {
            streamed += text;
            reportText(streamed);
          }
        });
        let missing = false;
        child.once('error', (error: NodeJS.ErrnoException) => { missing = error.code === 'ENOENT'; });
        child.stdin.on('error', () => { /* Report process startup and exit below. */ });
        child.once('close', code => {
          lines.close();
          if (signal.aborted) { reject(signal.reason); return; }
          if (missing) { reject(new Error(`${label} is not installed. Install the official CLI and sign in from a terminal with ${login}.`)); return; }
          if (bytes > MAX_OUTPUT) { reject(new Error(`${label} output exceeded the supported size.`)); return; }
          if (code !== 0 || !(result?.success ?? (runtime === 'opencode' && streamed.trim().length > 0))) {
            const authFailure = /not logged in|login required|authenticate|unauthorized|authentication|\/login|401/i.test(`${result?.error ?? ''}\n${diagnostic}`);
            const failed = runtime === 'opencode'
              ? 'OpenCode could not finish. Check its active model and connected provider from the OpenCode terminal.'
              : `${label} could not finish. Check the local CLI version and sign-in status.`;
            reject(new Error(authFailure ? `Sign in to ${label} from a terminal with ${login}, then retry.` : failed));
            return;
          }
          const text = typeof result?.text === 'string' ? result.text.trim() : streamed.trim();
          providerRequestUsage.record(LOCAL_CHAT_MODEL_IDS[runtime], { total_tokens: totalTokens }, usageEpoch);
          if (text) {
            try {
              const response = parseCliEditorResponse(text, editorTools);
              if (editorTools.length && typeof response.content === 'string' && response.content) options?.onText?.(response.content);
              resolve(response);
            } catch (error) { reject(error); }
          }
          else reject(new Error(`${label} returned an empty response.`));
        });
        const prompt = request.text;
        if (runtime === 'agy') child.stdin.write(`${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`, 'utf8');
        else if (runtime === 'claude-code' && request.images.length) child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [
          { type: 'text', text: prompt }, ...request.images.map(image => ({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } }))
        ] }, parent_tool_use_id: null, session_id: '' })}\n`, 'utf8');
        else child.stdin.end(prompt, 'utf8');
      });
    } finally {
      signal.removeEventListener('abort', terminate);
    }
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}
