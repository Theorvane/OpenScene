import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { buildCliEditorRequest, parseCliEditorResponse } from '../src/main/localCliEditorProtocol';
import { createAgentChatTools } from '../src/main/agentChatTools';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';

const tools = [tool(async () => 'timeline', { name: 'getProjectTimeline', description: 'Read saved project.', schema: z.object({ projectId: z.string().min(1) }).strict() })];
describe('CLI project editor protocol', () => {
  it('serializes the real registered editing catalog within the request budget without running tools', async () => {
    const catalog = await createAgentChatTools(new OpenVideoMcpServer());
    const request = buildCliEditorRequest([new HumanMessage('Inspect the current video')], catalog);
    expect(request.text).toContain('watchProjectVideo');
    expect(request.text).toContain('transcribeProjectVideoRange');
    expect(request.text.length).toBeLessThan(384 * 1024);
  });
  it('preserves scoped system instructions, tool call correlation and real tool evidence', () => {
    const request = buildCliEditorRequest([
      new SystemMessage('Active projectId=project-1. Require approval before editing.'),
      new HumanMessage('Analyze my video'),
      new AIMessage({ content: '', tool_calls: [{ id: 'old-call', name: 'getProjectTimeline', args: { projectId: 'project-1' } }] }),
      new ToolMessage({ content: '{"durationMs":9000,"transcript":"real words"}', tool_call_id: 'old-call', name: 'getProjectTimeline' })
    ], tools);
    expect(request.text).toContain('projectId=project-1');
    expect(request.text).toContain('Require approval');
    expect(request.text).toContain('real words');
    expect(request.text).toContain('old-call');
    expect(request.text).toContain('projectId');
    expect(request.text).not.toContain('cannot inspect files, invoke editor tools');
  });
  it('keeps actual frame attachments out of the text and associates each with its timestamp', () => {
    const request = buildCliEditorRequest([new HumanMessage({ content: [
      { type: 'text', text: 'Source timestamp: 1234 ms' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,aGVsbG8=' } }
    ] })], tools);
    expect(request.images).toEqual([{ mediaType: 'image/jpeg', data: 'aGVsbG8=' }]);
    expect(request.text).toContain('1234 ms');
    expect(request.text).toContain('Attached image 1');
    expect(request.text).not.toContain('aGVsbG8=');
    expect(() => buildCliEditorRequest([new HumanMessage({ content: [{ type: 'image_url', image_url: 'https://untrusted/image' }] })], tools)).toThrow('inline');
  });
  it('validates registered tool names and arguments before producing fresh graph call IDs', () => {
    const json = JSON.stringify({ type: 'tool_calls', calls: [{ name: 'getProjectTimeline', args: { projectId: 'project-1' } }] });
    const first = parseCliEditorResponse(json, tools);
    expect(first.tool_calls).toMatchObject([{ name: 'getProjectTimeline', args: { projectId: 'project-1' } }]);
    expect(parseCliEditorResponse(json, tools).tool_calls?.[0]?.id).not.toBe(first.tool_calls?.[0]?.id);
    expect(() => parseCliEditorResponse(json.replace('getProjectTimeline', 'shell'), tools)).toThrow('registered');
    expect(() => parseCliEditorResponse(json.replace('"project-1"', '42'), tools)).toThrow('arguments');
    expect(() => parseCliEditorResponse('{"type":"tool_calls","calls":[]}', tools)).toThrow();
    expect(() => parseCliEditorResponse(JSON.stringify({ type: 'tool_calls', calls: [
      { name: 'getProjectTimeline', args: { projectId: 'project-1' } }, { name: 'shell', args: {} }
    ] }), tools)).toThrow('registered');
    expect(() => parseCliEditorResponse('```json\n{"type":"tool_calls"}\n```', tools)).toThrow();
  });
  it('fails visibly on excessive evidence instead of dropping scope or silently truncating images', () => {
    expect(() => buildCliEditorRequest([new HumanMessage('x'.repeat(400 * 1024))], tools)).toThrow('context transfer');
    expect(() => buildCliEditorRequest([new HumanMessage({ content: Array.from({ length: 65 }, () => ({
      type: 'image_url', image_url: { url: 'data:image/jpeg;base64,aGVsbG8=' }
    })) })], tools)).toThrow('Too much visual evidence');
  });
  it('retains final-answer text and leaves plain JSON utility output unchanged when no tools are bound', () => {
    expect(parseCliEditorResponse('{"type":"message","text":"Checked 9 seconds."}', tools).content).toBe('Checked 9 seconds.');
    expect(parseCliEditorResponse('Checked 9 seconds.', tools).content).toBe('Checked 9 seconds.');
    expect(parseCliEditorResponse('{"candidates":[]}', []).content).toBe('{"candidates":[]}');
  });
});
