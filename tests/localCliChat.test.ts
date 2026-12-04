import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { describe, expect, it, vi } from 'vitest';
import { discoverClaudeCodeModels, invokeLocalChat } from '../src/main/localCliChat';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { IPC_CHANNELS } from '../src/shared/ipc';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { readLocalChatRuntimeStatus, registerLocalChatRuntimeSetup, parseAgyModels } from '../src/main/localChatRuntimeSetup';

const fixture = vi.hoisted(() => ({ mode: 'success', args: [] as string[], images: [] as { path: string; bytes: string; mode: number }[], onSpawn: undefined as (() => void) | undefined }));

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawn: (_file: string, args: string[], options: Parameters<typeof actual.spawn>[2]) => {
      fixture.args = args;
      fixture.images = args.flatMap((arg, index) => arg === '--image' ? [{ path: args[index + 1]!, bytes: readFileSync(args[index + 1]!, 'utf8'), mode: statSync(args[index + 1]!).mode & 0o777 }] : []);
    const script = String.raw`
        let prompt = '';
        process.stdin.setEncoding('utf8');
        const respond = () => {
          if (!prompt.includes('Shorten this') || (process.argv[1] === 'context' && !prompt.includes('PROJECT_INTERNALS'))) process.exit(2);
          const emit = event => console.log(JSON.stringify(event));
          if (process.argv[1] === 'wait') { setInterval(()=>{},1000); return; }
          if (process.argv[1] === 'opencode') {
            const config = JSON.parse(require('node:fs').readFileSync('opencode.json', 'utf8'));
            if (!config.policies.some(rule => rule.action === 'tool.use' && rule.effect === 'deny')) process.exit(4);
            emit({type: 'step_start', part: {type: 'step-start'}});
            emit({type: 'text', part: {type: 'text', text: 'Try a tighter cut.'}});
            emit({type: 'step_finish', part: {type: 'step-finish'}});
            return;
          }
          if (process.argv[1] === 'codex-tools') {
            emit({type:'item.completed',item:{type:'agent_message',text:'Inspecting the selected video.'}});
            emit({type:'item.completed',item:{type:'agent_message',text:JSON.stringify({type:'tool_calls',calls:[{name:'getProjectTimeline',args:{projectId:'project-1'}}]})}});
            emit({type:'turn.completed'}); return;
          }
          if (process.argv[1] === 'codex') {
            emit({type: 'item.completed', item: {type: 'reasoning', text: 'Hidden'}});
            emit({type: 'item.completed', item: {type: 'agent_message', text: 'Try a tighter cut.'}});
            emit({type: 'turn.completed'});
            return;
          }
          if (process.argv[1] === 'agy') {
            const request = JSON.parse(prompt);
            if (request.event !== 'user' || !request.message.content.includes('Shorten this')) process.exit(3);
            emit({event: 'step_update', step_update: {step_type: 'thinking', text_delta: 'Hidden'}});
            emit({event: 'step_update', step_update: {step_type: 'agent_response', text_delta: 'Try '}});
            emit({event: 'step_update', step_update: {step_type: 'agent_response', text_delta: 'a tighter cut.'}});
            emit({event: 'result', result: {status: 'SUCCESS', response: 'Try a tighter cut.'}});
            return;
          }
          if (process.argv[1] === 'auth-error') {
            emit({type: 'result', subtype: 'error', is_error: true, result: 'Not logged in'});
            process.exitCode = 1;
            return;
          }
          for (const text of ['Try ', 'a tighter cut.']) {
            emit({type: 'stream_event', event: {type: 'content_block_delta', delta: {type: 'text_delta', text}}});
          }
          emit({type: 'result', subtype: 'success', result: 'Try a tighter cut.'});
        };
        if (process.argv[1] === 'claude-models') {
          process.stdin.once('data', chunk => {
            const request = JSON.parse(chunk);
            if (request.request.subtype !== 'initialize') process.exit(5);
            console.log(JSON.stringify({ type: 'control_response', response: { request_id: request.request_id,
              response: { models: [
                { value: 'default', displayName: 'Default', description: 'Opus 5.5 · Default', supportedEffortLevels: ['low', 'high'] },
                { value: 'opus', displayName: 'Opus 5.5', supportedEffortLevels: ['high', 'low'] },
                { value: 'claude-sonnet-5', displayName: 'Sonnet 5' },
                { value: '--invalid', displayName: 'Invalid' }
              ] } } }));
          });
        } else if (process.argv[1] === 'agy') {
          process.stdin.on('data', function read(chunk) {
            prompt += chunk;
            if (prompt.includes('\n')) { process.stdin.removeListener('data', read); respond(); }
          });
        } else {
          process.stdin.on('data', chunk => { prompt += chunk; });
          process.stdin.on('end', respond);
        }`;
      const child = actual.spawn(process.execPath, ['-e', script, fixture.mode], options);
      child.once('spawn', () => fixture.onSpawn?.());
      return child;
    }
  };
});

describe('Local CLI chat runtimes', () => {
  it('groups Antigravity effort variants under the base model', () => {
    expect(parseAgyModels([
      'Fetching available models...', 'gemini-4-neon-high\tGemini 4 Neon (High)',
      'gemini-4-neon-low\tGemini 4 Neon (Low)', 'gemini-pro-orchestrator\tOrchestrator (Carbon)'
    ].join('\n'))).toEqual([
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon', efforts: ['low', 'high'] },
      { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' }
    ]);
  });
  it('uses the versioned display names from the Claude Code model catalog', async () => {
    fixture.mode = 'claude-models';
    await expect(discoverClaudeCodeModels()).resolves.toEqual([
      { id: 'default', label: 'Opus 5.5', efforts: ['low', 'high'], isDefault: true },
      { id: 'opus', label: 'Opus 5.5', efforts: ['low', 'high'] }, { id: 'claude-sonnet-5', label: 'Sonnet 5' }
    ]);
    expect(fixture.args).toEqual(expect.arrayContaining(['--input-format', 'stream-json', '--safe-mode']));
  });
  it('streams cumulative text and preserves the supplied system context', async () => {
    fixture.mode = 'context';
    const onText = vi.fn();
    const response = await invokeLocalChat('claude-code', [new SystemMessage('PROJECT_INTERNALS'), new HumanMessage('Shorten this')], { onText });
    expect(response.content).toBe('Try a tighter cut.');
    expect(onText.mock.calls).toEqual([['Try '], ['Try a tighter cut.']]);
    expect(fixture.args).toContain('--strict-mcp-config');
    expect(fixture.args.slice(fixture.args.indexOf('--tools'), fixture.args.indexOf('--tools') + 2)).toEqual(['--tools', '']);
  });

  it('surfaces a useful login error from the official CLI', async () => {
    fixture.mode = 'auth-error';
    await expect(invokeLocalChat('claude-code', [new HumanMessage('Shorten this')])).rejects.toThrow('claude auth login');
  });

  it('sends Antigravity a JSON prompt and streams only final-answer deltas', async () => {
    fixture.mode = 'agy';
    const onText = vi.fn();
    const response = await invokeLocalChat('agy', [new HumanMessage('Shorten this')], { onText }, 'gemini-4-carbon', 'low');
    expect(response.content).toBe('Try a tighter cut.');
    expect(onText.mock.calls).toEqual([['Try '], ['Try a tighter cut.']]);
    const settings = JSON.parse(fixture.args[fixture.args.indexOf('--settings') + 1]!);
    expect(settings.permissions.deny).toEqual(expect.arrayContaining(['read_file(*)', 'command(*)', 'mcp(*)']));
    expect(fixture.args.slice(-4)).toEqual(['--model', 'gemini-4-carbon', '--effort', 'low']);
  });

  it('shows Codex agent messages and waits for turn completion', async () => {
    fixture.mode = 'codex';
    const onText = vi.fn();
    const response = await invokeLocalChat('codex', [new HumanMessage('Shorten this')], { onText }, 'gpt-6.2-sol', 'xhigh');
    expect(response.content).toBe('Try a tighter cut.');
    expect(onText.mock.calls).toEqual([['Try a tighter cut.']]);
    expect(fixture.args).toEqual(expect.arrayContaining(['--ignore-user-config', '--ephemeral', 'read-only', 'shell_tool']));
    expect(fixture.args.slice(-5)).toEqual(['--model', 'gpt-6.2-sol', '--config', 'model_reasoning_effort="xhigh"', '-']);
  });

  it('rejects OpenCode before launching a subprocess or sending the transcript', async () => {
    fixture.args = [];
    await expect(invokeLocalChat('opencode', [new HumanMessage('Shorten this')]))
      .rejects.toThrow('text-only isolation cannot be enforced');
    expect(fixture.args).toEqual([]);
  });

  it('parses the final Codex tool response separately from progress and cleans explicit image attachments', async () => {
    fixture.mode = 'codex-tools';
    const tools = [tool(async () => 'timeline', { name: 'getProjectTimeline', description: 'Read timeline', schema: z.object({ projectId: z.string() }) })];
    const onText = vi.fn();
    const response = await invokeLocalChat('codex', [new HumanMessage({ content: [
      { type: 'text', text: 'Shorten this. Source timestamp: 1000ms' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,aGVsbG8=' } }
    ] })], { onText }, 'gpt-6.2-sol', undefined, tools);
    expect(response.tool_calls?.[0]).toMatchObject({ name: 'getProjectTimeline', args: { projectId: 'project-1' } });
    expect(fixture.images).toHaveLength(1);
    expect(fixture.images[0]?.bytes).toBe('hello');
    if (process.platform !== 'win32') expect(fixture.images[0]?.mode).toBe(0o600);
    expect(existsSync(fixture.images[0]!.path)).toBe(false);
    expect(onText).not.toHaveBeenCalled();
  });

  it('cancels a running CLI and removes frame attachments before returning', async () => {
    fixture.mode = 'wait';
    const controller = new AbortController();
    fixture.onSpawn = () => controller.abort();
    try {
      await expect(invokeLocalChat('codex', [new HumanMessage({ content: [
        { type: 'text', text: 'Shorten this' }, { type: 'image_url', image_url: 'data:image/jpeg;base64,aGVsbG8=' }
      ] })], { signal: controller.signal })).rejects.toThrow(/cancel|abort/i);
      expect(fixture.images).toHaveLength(1);
      expect(existsSync(fixture.images[0]!.path)).toBe(false);
    } finally { fixture.onSpawn = undefined; }
  });
});

it('rejects every OpenCode setup and discovery IPC path before invoking the CLI', async () => {
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>>();
  registerLocalChatRuntimeSetup({ handle: (channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>) => handlers.set(channel, handler) } as unknown as IpcMain, () => true);
  const event = {} as IpcMainInvokeEvent;
  for (const action of ['status', 'install', 'connect']) {
    await expect(handlers.get(IPC_CHANNELS.localChatRuntime)!(event, 'opencode', action)).resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining('text-only isolation') } });
  }
  await expect(handlers.get(IPC_CHANNELS.localChatModels)!(event, 'opencode')).resolves.toMatchObject({ ok: false });
  await expect(readLocalChatRuntimeStatus('opencode')).rejects.toThrow('text-only isolation');
});
