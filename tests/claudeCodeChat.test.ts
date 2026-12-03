import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { describe, expect, it, vi } from 'vitest';
import { invokeClaudeCode } from '../src/main/claudeCodeChat';

const fixture = vi.hoisted(() => ({ mode: 'success', args: [] as string[] }));

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawn: (_file: string, args: string[], options: Parameters<typeof actual.spawn>[2]) => {
      fixture.args = args;
      const script = `
        let prompt = '';
        process.stdin.setEncoding('utf8');
        process.stdin.on('data', chunk => { prompt += chunk; });
        process.stdin.on('end', () => {
          if (prompt.includes('PROJECT_INTERNALS') || !prompt.includes('Shorten this')) process.exit(2);
          const emit = event => console.log(JSON.stringify(event));
          if (process.argv[1] === 'auth-error') {
            emit({type: 'result', subtype: 'error', is_error: true, result: 'Not logged in'});
            process.exitCode = 1;
            return;
          }
          for (const text of ['Try ', 'a tighter cut.']) {
            emit({type: 'stream_event', event: {type: 'content_block_delta', delta: {type: 'text_delta', text}}});
          }
          emit({type: 'result', subtype: 'success', result: 'Try a tighter cut.'});
        });`;
      return actual.spawn(process.execPath, ['-e', script, fixture.mode], options);
    }
  };
});

describe('Claude Code chat runtime', () => {
  it('streams cumulative text and sends only the chat transcript to the CLI', async () => {
    fixture.mode = 'success';
    const onText = vi.fn();
    const response = await invokeClaudeCode([new SystemMessage('PROJECT_INTERNALS'), new HumanMessage('Shorten this')], { onText });
    expect(response.content).toBe('Try a tighter cut.');
    expect(onText.mock.calls).toEqual([['Try '], ['Try a tighter cut.']]);
    expect(fixture.args).toContain('--strict-mcp-config');
    expect(fixture.args.slice(fixture.args.indexOf('--tools'), fixture.args.indexOf('--tools') + 2)).toEqual(['--tools', '']);
  });

  it('surfaces a useful login error from the official CLI', async () => {
    fixture.mode = 'auth-error';
    await expect(invokeClaudeCode([new HumanMessage('Shorten this')])).rejects.toThrow('claude auth login');
  });
});
