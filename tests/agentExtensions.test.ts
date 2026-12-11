import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IpcMain } from 'electron';
import { expect, it, vi } from 'vitest';
import { registerAgentExtensions } from '../src/main/agentExtensions';
import type { AgentExtensionSummary } from '../src/shared/agentExtensions';
import type { ApiResponse } from '../src/shared/models';

const picker = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ dialog: { showOpenDialog: picker } }));

it('imports a skill and connects to a registered editing MCP server', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'openscene-extensions-'));
  const server = createServer(async (request, reply) => {
    if (request.method !== 'POST') {
      reply.writeHead(405).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const message = JSON.parse(Buffer.concat(chunks).toString());
    if (message.id === undefined) {
      reply.writeHead(202).end();
      return;
    }
    const result = message.method === 'initialize'
      ? { protocolVersion: '2025-06-18', serverInfo: { name: 'Editing fixture', version: '1' }, capabilities: { tools: {} } }
      : message.method === 'tools/list'
        ? { tools: [{ name: 'format_title', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] }
        : { content: [{ type: 'text', text: String(message.params.arguments.text).toUpperCase() }] };
    const progressToken = message.params?._meta?.progressToken;
    if (message.method === 'tools/call' && progressToken !== undefined) {
      reply.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (data: object) => reply.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', ...data })}\n\n`);
      send({ method: 'notifications/progress', params: { progressToken, progress: 1 } });
      send({ method: 'notifications/progress', params: { progressToken, progress: 2, total: 5 } });
      send({ id: message.id, result });
      reply.end();
      return;
    }
    reply.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
  });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected an HTTP listener.');
    let handle!: (event: object, action: unknown) => Promise<ApiResponse<AgentExtensionSummary[]>>;
    const ipc = { handle: (_channel: string, listener: typeof handle) => { handle = listener; } } as unknown as IpcMain;
    const tools = registerAgentExtensions(ipc, join(directory, 'extensions.json'));
    const mainFrame = {};
    const event = { sender: { mainFrame }, senderFrame: mainFrame };
    const readSkill = tools.find(tool => tool.name === 'readEditingSkill')!;
    expect(await handle(event, { kind: 'list' })).toMatchObject({ ok: true, value: [
      { id: 'autoclip', name: 'AutoClip', builtIn: true },
      { id: 'ffmpeg-skill', name: 'FFmpeg Skill', builtIn: true },
      { id: 'subtitles', name: 'Subtitles', builtIn: true },
      { id: 'cozyclay', name: 'CozyClay', builtIn: true },
      { id: 'hyperframes', name: 'HyperFrames', builtIn: true },
      { id: 'style-cut', name: 'Style Cut', builtIn: true },
      { id: 'google-flow', name: 'Google Flow', builtIn: true }
    ] });
    expect(await readSkill.invoke({ skillId: 'autoclip' })).toContain('createAutoClipShorts');
    expect(await readSkill.invoke({ skillId: 'ffmpeg-skill' })).toContain('FFmpeg');
    expect(await readSkill.invoke({ skillId: 'cozyclay' })).toContain('openCozyClayStudio');
    expect(await readSkill.invoke({ skillId: 'hyperframes' })).toContain('renderHyperframesTitle');
    expect(await readSkill.invoke({ skillId: 'style-cut' })).toContain('project.brandStyle');
    const flowSkill = await readSkill.invoke({ skillId: 'google-flow' });
    expect(flowSkill).toContain('getGoogleFlowStatus');
    expect(flowSkill).toContain('veo-lite-lp');
    expect(flowSkill).toContain('generateGoogleFlowImage');
    const skillPath = join(directory, 'SKILL.md');
    await writeFile(skillPath, '---\nname: title-style\n---\nKeep titles concise.');
    picker.mockResolvedValue({ canceled: false, filePaths: [skillPath] });
    const imported = await handle(event, { kind: 'import-skill' });
    if (!imported.ok) throw new Error(imported.error.message);
    const importedSkill = imported.value.find(entry => entry.name === 'title-style');
    expect(importedSkill?.kind).toBe('skill');
    expect(await readSkill.invoke({ skillId: importedSkill!.id })).toContain('Keep titles concise.');

    const endpoint = `http://127.0.0.1:${address.port}/mcp`;
    const added = await handle(event, { kind: 'add-mcp', name: 'Title editor', url: endpoint });
    if (!added.ok) throw new Error(added.error.message);
    const serverName = 'Title editor';
    const serverId = added.value.find(entry => entry.name === serverName)!.id;
    const list = tools.find(tool => tool.name === 'listMcpServerTools')!;
    const call = tools.find(tool => tool.name === 'callMcpServerTool')!;
    expect(await list.invoke({ serverId, serverName })).toContain('format_title');
    expect(await call.invoke({ serverId, serverName, toolName: 'format_title', argumentsJson: '{"text":"opening"}' })).toContain('OPENING');
    const report = vi.fn();
    expect(await call.invoke({ serverId, serverName, toolName: 'format_title', argumentsJson: '{"text":"opening"}' },
      { configurable: { reportAgentToolProgress: report } })).toContain('OPENING');
    expect(report.mock.calls).toEqual([[{ percent: 40 }]]);
    await handle(event, { kind: 'remove', id: serverId });
    await expect(list.invoke({ serverId, serverName })).rejects.toThrow('registered server');
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
