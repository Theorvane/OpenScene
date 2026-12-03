import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { localProcesses } from './localProcesses';

const MAX_OUTPUT = 4 * 1024 * 1024;
const MAX_PROMPT = 384 * 1024;

type CliEvent = {
  readonly type?: string;
  readonly subtype?: string;
  readonly is_error?: boolean;
  readonly result?: string;
  readonly event?: { readonly type?: string; readonly delta?: { readonly type?: string; readonly text?: string } };
};

function chatPrompt(messages: readonly BaseMessage[]): string {
  const transcript: { role: string; text: string }[] = [];
  let remaining = MAX_PROMPT;
  for (let index = messages.length - 1; index >= 0 && remaining > 0; index--) {
    const message = messages[index]!;
    const role = message.getType();
    if (role !== 'human' && role !== 'ai') continue;
    const text = (typeof message.content === 'string' ? message.content : message.content
      .flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('\n')).slice(0, remaining);
    remaining -= text.length;
    if (text.trim()) transcript.unshift({ role: role === 'human' ? 'user' : 'assistant', text });
  }
  return 'You are answering inside OpenScene video editing chat. You can discuss and plan edits from the transcript, but cannot inspect files, invoke editor tools, or make edits in this mode. Answer the latest user message. The prior messages are context.\n\n' + JSON.stringify(transcript);
}

function executable(): string {
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const native = join(homedir(), '.local', 'bin', name);
  if (existsSync(native)) return native;
  if (process.platform !== 'win32') {
    for (const directory of ['/opt/homebrew/bin', '/usr/local/bin']) {
      const file = join(directory, name);
      if (existsSync(file)) return file;
    }
  }
  return name;
}

export async function invokeClaudeCode(
  messages: readonly BaseMessage[], options?: { signal?: AbortSignal; onText?: (text: string) => void }
): Promise<AIMessage> {
  const timeout = AbortSignal.timeout(5 * 60 * 1000);
  const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  signal.throwIfAborted();
  const cwd = await mkdtemp(join(tmpdir(), 'openscene-claude-'));
  try {
    signal.throwIfAborted();
    // Authentication stays with the user-installed Claude Code binary.
    const env = { ...process.env };
    delete env.CLAUDECODE;
    const child = localProcesses.launch(() => spawn(executable(), [
      '--print', '--verbose', '--output-format', 'stream-json', '--include-partial-messages',
      '--no-session-persistence', '--safe-mode', '--no-chrome', '--tools', '',
      '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disallowedTools', 'mcp__*',
      '--permission-mode', 'dontAsk'
    ], { cwd, env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] }), true);
    const terminate = (): void => { void localProcesses.terminate(child); };
    signal.addEventListener('abort', terminate, { once: true });
    if (signal.aborted) terminate();
    try {
      return await new Promise<AIMessage>((resolve, reject) => {
        const lines = createInterface({ input: child.stdout });
        let bytes = 0;
        let streamed = '';
        let result: CliEvent | undefined;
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
          let entry: CliEvent;
          try { entry = JSON.parse(line) as CliEvent; } catch { return; }
          if (entry?.type === 'result') result = entry;
          const delta = entry?.type === 'stream_event' && entry.event?.type === 'content_block_delta' ? entry.event.delta : undefined;
          if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
            streamed += delta.text;
            options?.onText?.(streamed);
          }
        });
        let missing = false;
        child.once('error', (error: NodeJS.ErrnoException) => { missing = error.code === 'ENOENT'; });
        child.stdin.on('error', () => { /* Report process startup and exit below. */ });
        child.once('close', code => {
          lines.close();
          if (signal.aborted) { reject(signal.reason); return; }
          if (missing) { reject(new Error('Claude Code is not installed. Install the official CLI and sign in from a terminal with claude auth login.')); return; }
          if (bytes > MAX_OUTPUT) { reject(new Error('Claude Code output exceeded the supported size.')); return; }
          if (code !== 0 || result?.is_error || result?.subtype !== 'success') {
            const authFailure = /not logged in|login required|authenticate|unauthorized|authentication|\/login/i.test(`${result?.result ?? ''}\n${diagnostic}`);
            reject(new Error(authFailure ? 'Sign in to Claude Code from a terminal with claude auth login, then retry.' : 'Claude Code could not finish. Check the local CLI version and run claude auth status.'));
            return;
          }
          const text = typeof result.result === 'string' ? result.result.trim() : streamed.trim();
          if (text) resolve(new AIMessage(text));
          else reject(new Error('Claude Code returned an empty response.'));
        });
        child.stdin.end(chatPrompt(messages), 'utf8');
      });
    } finally {
      signal.removeEventListener('abort', terminate);
    }
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
  }
}
