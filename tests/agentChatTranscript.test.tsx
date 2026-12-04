import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentChatMessageView } from '../src/renderer/src/AgentChatMessageView';

import {
  describeAgentChatToolResult,
  mergePendingUserMessage
} from '../src/renderer/src/agentChatTranscript';

describe('Edit Agent transcript formatting', () => {
  it('keeps the just-sent turn on screen when the failed turn was never recorded', () => {
    const pending = { id: 'pending-1', role: 'user', text: 'add the clip' } as const;
    const recorded = [{ id: 'm0', role: 'user', text: 'hi' } as const];

    expect(mergePendingUserMessage(recorded, pending)).toEqual([...recorded, pending]);
    // Already recorded by the graph: no duplicate row.
    expect(mergePendingUserMessage([...recorded, { id: 'm1', role: 'user', text: 'add the clip' }], pending)).toHaveLength(2);
  });

  it('renders tables, lists, emphasis, and code in the actual transcript', () => {
    const text = [
      '## Clips', '', '| Time | Summary |', '|---|---|', '| 6:11?6:55 | **Electron** |',
      '', '- First', '  - Nested', '', '3. Third', '', '> A *quote* with `code`',
      '', '~~~bash', 'echo **literal**', '~~~'
    ].join('\n');
    const html = renderToStaticMarkup(createElement(AgentChatMessageView, {
      message: { id: 'markdown', role: 'assistant', text }
    }));

    expect(html).toContain('<table>');
    expect(html).toContain('<td>6:11?6:55</td>');
    expect(html).toContain('<strong>Electron</strong>');
    expect(html).toContain('start="3"');
    expect(html).toContain('<em>quote</em>');
    expect(html).toContain('echo **literal**');
  });

  it('collapses a successful tool payload to its field names with the payload kept for the detail view', () => {
    const result = describeAgentChatToolResult('{"success":true,"project":{"id":"p1"},"timeline":{"tracks":[]}}');

    expect(result.status).toBe('ok');
    expect(result.summary).toBe('project, timeline');
    // Pretty-printed, so the expanded view is readable.
    expect(result.detail).toContain('\n  "project": {');
  });

  it('surfaces the tool error as the collapsed summary', () => {
    const result = describeAgentChatToolResult('{"success":false,"error":"The project folder is not writable."}');

    expect(result.status).toBe('failed');
    expect(result.summary).toBe('The project folder is not writable.');
  });

  it('falls back to the first line for tool output that is not JSON', () => {
    const result = describeAgentChatToolResult('Exported 3 clips\nto /tmp/out.mp4');

    expect(result.status).toBe('unknown');
    expect(result.summary).toBe('Exported 3 clips');
    expect(result.detail).toBe('Exported 3 clips\nto /tmp/out.mp4');
  });
});
