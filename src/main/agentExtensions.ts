import { randomUUID } from 'node:crypto';
import { open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { dialog, type IpcMain } from 'electron';
import { tool } from '@langchain/core/tools';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';
import { IPC_CHANNELS } from '../shared/ipc';
import type { AgentExtensionSummary } from '../shared/agentExtensions';
import styleCutSkill from '../../.agents/skills/style-cut/SKILL.md?raw';
import googleFlowSkill from '../../.agents/skills/google-flow/SKILL.md?raw';
import { FFMPEG_EDITING_WORKFLOW } from '../shared/ffmpegEditingWorkflow';
import { fail, ok } from './ipcResponses';
import { measuredToolPercent, toolProgressReporter } from './agentToolProgress';

const id = z.string().uuid();
const name = z.string().trim().min(1).max(100);
const url = z.url({ protocol: /^https?$/ }).max(2048);
const actionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list') }),
  z.object({ kind: z.literal('import-skill') }),
  z.object({ kind: z.literal('add-mcp'), name, url }),
  z.object({ kind: z.literal('remove'), id })
]);
const registrySchema = z.array(z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('skill'), id, name, instructions: z.string().min(1).max(65536) }),
  z.object({ kind: z.literal('mcp'), id, name, url })
])).max(32);
type Extensions = z.infer<typeof registrySchema>;

function mcpUrl(value: string): URL {
  const endpoint = new URL(value);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
    (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && loopback))) {
    throw new Error('Use an HTTPS MCP endpoint or a local loopback HTTP address, without credentials or query parameters.');
  }
  return endpoint;
}

function summaries(entries: Extensions): AgentExtensionSummary[] {
  return [
    { id: 'autoclip', kind: 'skill', name: 'AutoClip', builtIn: true, description: 'Create editable shorts from imported videos.' },
    { id: 'ffmpeg-skill', kind: 'skill', name: 'FFmpeg Skill', builtIn: true, description: 'Inspect, trim, and export video with local editing tools.' },
    { id: 'subtitles', kind: 'skill', name: 'Subtitles', builtIn: true, description: 'Transcribe audio or video into an SRT subtitle file.' },
    { id: 'cozyclay', kind: 'skill', name: 'CozyClay', builtIn: true, description: 'Plan a scene and camera motion in the local CozyClay studio.' },
    { id: 'hyperframes', kind: 'skill', name: 'HyperFrames', builtIn: true, description: 'Render animated titles as child videos in the project.' },
    { id: 'style-cut', kind: 'skill', name: 'Style Cut', builtIn: true, description: 'Create an editable cut using brand guidelines and reference videos.' },
    { id: 'google-flow', kind: 'skill', name: 'Google Flow', builtIn: true, description: 'Generate Veo 3.1 / Omni 1.2 videos and 0-credit Nano Banana images with Flow credits.' },
    ...entries.map(entry => entry.kind === 'mcp' ? entry : { kind: entry.kind, id: entry.id, name: entry.name })
  ];
}

function boundedJson(value: unknown): string {
  const text = JSON.stringify(value);
  if (text.length > 65536) throw new Error('The MCP response exceeds the size limit.');
  return text;
}



export function registerAgentExtensions(ipcMain: IpcMain, registryPath: string) {
  let pending: Promise<unknown> = Promise.resolve();
  const load = async (): Promise<Extensions> => {
    try {
      return registrySchema.parse(JSON.parse(await readFile(registryPath, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  };
  const update = (change: (entries: Extensions) => Extensions): Promise<AgentExtensionSummary[]> => {
    const next = pending.then(async () => {
      const entries = registrySchema.parse(change(await load()));
      const temporary = registryPath + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(temporary, JSON.stringify(entries), { flag: 'wx', mode: 0o600 });
        await rename(temporary, registryPath);
      } finally {
        await rm(temporary, { force: true });
      }
      return summaries(entries);
    });
    pending = next.catch(() => undefined);
    return next;
  };

  ipcMain.handle(IPC_CHANNELS.agentExtensions, async (event, input: unknown) => {
    const parsed = actionSchema.safeParse(input);
    if (event.senderFrame !== event.sender.mainFrame || !parsed.success) return fail('INVALID_INPUT', 'Invalid extension request.');
    try {
      const action = parsed.data;
      switch (action.kind) {
        case 'list':
          return ok(summaries(await load()));
        case 'remove':
          return ok(await update(entries => entries.filter(entry => entry.id !== action.id)));
        case 'add-mcp': {
          const endpoint = mcpUrl(action.url).href;
          return ok(await update(entries => entries.some(entry => entry.kind === 'mcp' && entry.url === endpoint)
            ? entries : [...entries, { id: randomUUID(), kind: 'mcp', name: action.name, url: endpoint }]));
        }
        case 'import-skill': {
          const selected = await dialog.showOpenDialog({ title: 'Import SKILL.md', properties: ['openFile'],
            filters: [{ name: 'Skill instructions', extensions: ['md'] }] });
          const file = selected.filePaths[0];
          if (selected.canceled || !file) return ok(summaries(await load()));
          if (basename(file).toLowerCase() !== 'skill.md') return fail('INVALID_INPUT', 'Select a SKILL.md file.');
          const handle = await open(file, 'r');
          let instructions: string;
          try {
            const buffer = Buffer.alloc(65537);
            const { bytesRead } = await handle.read({ buffer });
            if (bytesRead > 65536) throw new Error('SKILL.md must be 64 KB or smaller.');
            instructions = buffer.subarray(0, bytesRead).toString('utf8').trim();
            if (!instructions) throw new Error('SKILL.md is empty.');
          } finally {
            await handle.close();
          }
          const skillName = (instructions.match(/^name:\s*([^\r\n]+)/m)?.[1]?.trim() || basename(dirname(file))).slice(0, 100);
          return ok(await update(entries => [...entries, { id: randomUUID(), kind: 'skill', name: skillName, instructions }]));
        }
      }
    } catch (error) {
      return fail('UNKNOWN_ERROR', error instanceof Error && !(error instanceof z.ZodError)
        ? error.message : 'Could not save the extension. Up to 32 extensions are supported.');
    }
  });

  const connect = async <T>(serverId: string, serverName: string, signal: AbortSignal | undefined, use: (client: Client, signal: AbortSignal) => Promise<T>, deadlineMs = 45_000): Promise<T> => {
    const server = (await load()).find(entry => entry.id === serverId);
    if (server?.kind !== 'mcp' || server.name !== serverName) throw new Error('The requested MCP server does not match a registered server.');
    const deadline = AbortSignal.timeout(deadlineMs);
    const linked = signal ? AbortSignal.any([deadline, signal]) : deadline;
    linked.throwIfAborted();
    const transport = new StreamableHTTPClientTransport(mcpUrl(server.url), {
      fetch: (input, init) => fetch(input, { ...init, redirect: 'error',
        signal: init?.signal ? AbortSignal.any([linked, init.signal]) : linked })
    });
    const client = new Client({ name: 'OpenScene', version: '1' });
    try {
      // The SDK class types sessionId as string | undefined while its interface marks it optional.
      await client.connect(transport as unknown as Transport, { signal: linked });
      return await use(client, linked);
    } finally {
      await transport.terminateSession().catch(() => undefined);
      await client.close();
    }
  };

  return [
    tool(async () => boundedJson(summaries(await load())), {
      name: 'listAgentExtensions', description: 'List built-in and imported video editing skills and registered editing MCP servers.',
      schema: z.object({}).strict()
    }),
    tool(async ({ skillId }) => {
      if (skillId === 'autoclip') return 'Use createAutoClipShorts with the current edit project ID. It uses the timeline video and mixed audio, creates child edits, and saves completed MP4s in the project folder. Pass any requested duration or count.';
      if (skillId === 'ffmpeg-skill') return FFMPEG_EDITING_WORKFLOW;
      if (skillId === 'cozyclay') return 'Plan the scene blocking, camera start and end framing, motion and shot duration. Use openCozyClayStudio when the user requests opening the studio. Guide the user to export the scene as MP4, import it in the current project, and select it in the Scene node. Report only work actually performed.';
      if (skillId === 'hyperframes') return 'Use renderHyperframesTitle for an animated intro, chapter card, or outro in the active edit or an explicitly requested verified version in the same project family. Resolve targets with getProjectEditTree/getProjectTimeline; do not require switching tabs. Each render needs its own approval. Choose title text, optional second line, duration, frame format, and theme. After approval the local CLI renders an MP4 and saves an editable child under the project. Report the resulting edit only after the tool succeeds. If the request includes inserting these titles, completion also requires an approved createProjectEdit assembly batch: inspect each rendered child with getProjectTimeline, use same-project imports with sourceProjectId/assetId/as, then timeline.insertGap and clip.add alias operands. Do not ask the user to import rendered app results manually; collect all requested renders before one synchronized assembly. Remove only requested old lower titles and report the saved assembled version.';
      if (skillId === 'subtitles') return 'Use exportSpeechSubtitles on the referenced project audio or video. Use automatic language detection unless the spoken language is specified. The selected model proofreads subtitle text with the original timecodes preserved. The SRT is saved in the project folder and appears in the subtitles list. Report if proofreading was incomplete.';
      if (skillId === 'style-cut') return styleCutSkill;
      if (skillId === 'google-flow') return googleFlowSkill;
      const skill = (await load()).find(entry => entry.id === skillId);
      if (skill?.kind !== 'skill') throw new Error('The skill is no longer installed.');
      return skill.instructions;
    }, {
      name: 'readEditingSkill', description: 'Read the instructions of a built-in or imported skill for the current video editing request.',
      schema: z.object({ skillId: z.union([z.literal('autoclip'), z.literal('ffmpeg-skill'), z.literal('subtitles'), z.literal('hyperframes'), z.literal('cozyclay'), z.literal('style-cut'), z.literal('google-flow'), id]) }).strict()
    }),
    tool(async ({ serverId, serverName, cursor }, config) => connect(serverId, serverName, config?.signal, async (client, signal) =>
      boundedJson(await client.listTools(cursor ? { cursor } : undefined, { signal }))), {
      name: 'listMcpServerTools', description: 'List the editing tools of a user-registered Streamable HTTP MCP server. Requires user approval.',
      schema: z.object({ serverId: id, serverName: name, cursor: z.string().max(2048).optional() }).strict()
    }),
    tool(async ({ serverId, serverName, toolName, argumentsJson }, config) => {
      const args = z.record(z.string(), z.unknown()).parse(JSON.parse(argumentsJson));
      const report = toolProgressReporter(config);
      const maxTotalTimeout = 15 * 60_000;
      return connect(serverId, serverName, config?.signal, async (client, signal) => {
        const result = await client.callTool({ name: toolName, arguments: args }, undefined, {
          signal,
          timeout: 45_000,
          maxTotalTimeout,
          resetTimeoutOnProgress: true,
          ...(report ? { onprogress: ({ progress, total }) => {
            const percent = measuredToolPercent(progress, total);
            if (percent !== undefined) report({ percent });
          } } : {})
        });
        return boundedJson(result);
      }, report ? maxTotalTimeout : 45_000);
    }, {
      name: 'callMcpServerTool', description: 'Call an editing tool on a registered MCP server. Requires approval for this call and its JSON arguments. Send only details necessary for the user-requested editing task.',
      schema: z.object({ serverId: id, serverName: name, toolName: z.string().min(1).max(128), argumentsJson: z.string().max(16384) }).strict()
    })
  ];
}
