import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AIMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { AgentChatHistoryStore } from '../src/main/agentChatHistoryStore';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { createClaudeUsageReader } from '../src/main/localSubscriptionUsage';
import { areSavedProjectVersionsRelated, getSavedProjectFamily } from '../src/main/projectEditFamily';
import { ProjectStore } from '../src/main/projectStore';
import { encodeSpeechWav } from '../src/main/speechGenerationProviders';
import { SpeechGenerationService } from '../src/main/speechGenerationService';
import { buildProgramMonitorPreview, evaluateClipEffects } from '../src/renderer/src/editor/programMonitorPreview';
import { parseAgentChatChoices } from '../src/shared/agentChatChoices';
import { buildFfmpegClipMotionExprs, ffmpegAudioFadeCurve } from '../src/shared/clipMotion';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { parseTimelineDocument } from '../src/shared/timelineDocumentValidators';
import { insertTimelineGap } from '../src/shared/timelineInsertGap';
import { createInitialTimeline } from '../src/shared/timelineLogic';
import { DEFAULT_CLIP_EFFECTS, type MediaAsset, type PersistedTimelineClip } from '../src/shared/timelineTypes';

const run = promisify(execFile);

function makeClip(overrides: Partial<PersistedTimelineClip['effects']> = {}, clipOverrides: Partial<PersistedTimelineClip> = {}): PersistedTimelineClip {
  return {
    id: 'clip-1',
    assetId: 'asset-1',
    timelineStartMs: 0,
    sourceStartMs: 0,
    sourceEndMs: 2000,
    sourceDurationMs: 2000,
    effects: { ...DEFAULT_CLIP_EFFECTS, ...overrides },
    keyframes: [],
    ...clipOverrides
  };
}

describe('PR #672 consolidated review regressions', () => {
  it('maps easeIn/easeOut audio fade curves in the true direction and matches video fade easing', async () => {
    expect(ffmpegAudioFadeCurve('easeIn')).toBe('iqsin');
    expect(ffmpegAudioFadeCurve('easeOut')).toBe('qsin');
    expect(ffmpegAudioFadeCurve('easeInOut')).toBe('hsin');
    expect(ffmpegAudioFadeCurve('linear')).toBeNull();

    const clip = makeClip({ easing: 'easeIn', fadeInMs: 500, motionIn: 'pop', motionInMs: 400 });
    const base = createInitialTimeline();
    const timeline = { ...base, tracks: base.tracks.map(t => (t.kind === 'video' ? { ...t, clips: [clip] } : t)) };
    const compiled = compileFfmpegTimeline({
      timeline,
      assetPaths: new Map([['asset-1', '/tmp/src.mp4']]),
      audibleAssetIds: new Set(['asset-1']),
      outputPath: '/tmp/out.mp4',
      width: 64,
      height: 36,
      frameRate: 20
    });
    const graph = compiled.args[compiled.args.indexOf('-filter_complex') + 1] ?? '';
    expect(graph).toContain('afade=t=in:st=0:d=0.5:curve=iqsin');
    expect(graph).toContain('geq=');
    expect(graph).not.toContain('fade=t=in:st=0:d=0.5:alpha=1');

    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') return;
    // Measure actual FFmpeg amplitude at 25% of a 1s fade: easeIn (iqsin) must be quieter than easeOut (qsin).
    const measureRms = async (curve: string): Promise<number> => {
      const { stdout } = await run(
        ffmpeg.executablePath,
        [
          '-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
          '-af', `afade=t=in:st=0:d=1:curve=${curve}`,
          '-ss', '0.2', '-t', '0.1', '-f', 'f32le', '-'
        ],
        { encoding: 'buffer', maxBuffer: 2 * 1024 * 1024 }
      );
      const floats = new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 4));
      let sum = 0;
      for (const sample of floats) sum += sample * sample;
      return Math.sqrt(sum / Math.max(1, floats.length));
    };
    const easeInRms = await measureRms(ffmpegAudioFadeCurve('easeIn')!);
    const easeOutRms = await measureRms(ffmpegAudioFadeCurve('easeOut')!);
    expect(easeInRms).toBeLessThan(easeOutRms * 0.6);
  });

  it('guards sub-microsecond durations against division-by-zero motion expressions and d=0 fades', () => {
    const tinyClip = makeClip(
      { easing: 'easeIn', fadeInMs: 0.0001, motionIn: 'slideLeft', motionInMs: 0.0001, motionPreset: 'kenBurnsIn' },
      { sourceEndMs: 0.0001, sourceDurationMs: 0.0001 }
    );
    const exprs = buildFfmpegClipMotionExprs(tinyClip, 64, 36);
    expect(exprs.scaleExpr).toBeNull();
    expect(exprs.offsetXExpr).toBeNull();
    expect(exprs.offsetYExpr).toBeNull();

    const shortFadeClip = makeClip({ fadeInMs: 1, fadeOutMs: 30000 }, { sourceEndMs: 10, sourceDurationMs: 10 });
    const base = createInitialTimeline();
    const timeline = { ...base, tracks: base.tracks.map(t => (t.kind === 'video' ? { ...t, clips: [shortFadeClip] } : t)) };
    const compiled = compileFfmpegTimeline({
      timeline,
      assetPaths: new Map([['asset-1', '/tmp/src.mp4']]),
      audibleAssetIds: new Set(['asset-1']),
      outputPath: '/tmp/out.mp4',
      width: 64,
      height: 36,
      frameRate: 20
    });
    const graph = compiled.args[compiled.args.indexOf('-filter_complex') + 1] ?? '';
    expect(graph).not.toContain(':d=0:');
    expect(graph).not.toContain(':d=0,');
    expect(graph).not.toContain('/0)');
  });

  it('matches preview motion offsets to actual frame dimensions instead of hardcoded 1920x1080', () => {
    const clip = makeClip({ motionIn: 'slideLeft', motionInMs: 500 });
    const evaluatedSmall = evaluateClipEffects(clip, 0, 64, 36);
    expect(evaluatedSmall.positionX).toBeCloseTo(16, 4);

    const base = createInitialTimeline();
    const timeline = { ...base, tracks: base.tracks.map(t => (t.kind === 'video' ? { ...t, clips: [clip] } : t)) };
    const asset: MediaAsset = {
      id: 'asset-1',
      displayName: 'tiny.mp4',
      projectRelativePath: 'assets/asset-1/original.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      byteLength: 100,
      metadata: { durationMs: 2000, width: 64, height: 36 },
      createdAt: '2026-12-11T00:00:00Z',
      updatedAt: '2026-12-11T00:00:00Z'
    };
    const preview = buildProgramMonitorPreview({ assets: [asset], playheadMs: 0, timeline });
    expect(preview.primaryVisualLayer?.effects.positionX).toBeCloseTo(16, 4);

    const previewScaled = buildProgramMonitorPreview({ assets: [asset], playheadMs: 0, timeline, frameWidth: 320, frameHeight: 180 });
    expect(previewScaled.primaryVisualLayer?.effects.positionX).toBeCloseTo(80, 4);
  });

  it('settles per-call approvals before scope rejection and preserves denial feedback without extra store reads', async () => {
    const invokeSpy = vi.fn(async ({ projectId }: { projectId: string }) => JSON.stringify({ success: true, projectId }));
    const scopeCheck = vi.fn(async (_active: string, target: string) => target === 'valid-child');
    const speechTool = tool(invokeSpy, {
      name: 'generateProjectSpeech',
      description: 'Generate speech',
      schema: z.object({ projectId: z.string() })
    });

    // 1. Approved call rejected at scope gate must still settle its call.id so a replay cannot bypass approval.
    let turn = 0;
    const replayBundle = buildAgentChatGraph({
      tools: [speechTool],
      mutatingToolNames: new Set(['generateProjectSpeech']),
      perCallApprovalToolNames: new Set(['generateProjectSpeech']),
      canEditRelatedProject: scopeCheck,
      createModel: () => ({
        invoke: async () => {
          turn += 1;
          if (turn === 1) {
            return new AIMessage({ content: '', tool_calls: [{ id: 'speech-reuse', name: 'generateProjectSpeech', args: { projectId: 'deleted-target' } }] });
          }
          if (turn === 2) {
            return new AIMessage('Stopped after scope error.');
          }
          if (turn === 3) {
            return new AIMessage({ content: '', tool_calls: [{ id: 'speech-reuse', name: 'generateProjectSpeech', args: { projectId: 'valid-child' } }] });
          }
          return new AIMessage('Done.');
        }
      })
    });
    const replaySession = new AgentChatSessionManager(replayBundle);
    const activeProject = { projectId: 'root-1', name: 'Root', assetCount: 1, trackCount: 1 };
    const ask = await replaySession.sendMessage({ conversationId: 'c-replay', text: 'speak', modelId: 'qwen2.5-coder', activeProject });
    expect(ask.status).toBe('awaiting-approval');
    await replaySession.respondToApproval({ conversationId: 'c-replay', proposalId: ask.pendingApproval!.proposalId, toolCallId: 'speech-reuse', decision: 'approve' });
    expect(invokeSpy).not.toHaveBeenCalled();

    const replayTurn = await replaySession.sendMessage({ conversationId: 'c-replay', text: 'try again', modelId: 'qwen2.5-coder', activeProject });
    expect(invokeSpy).not.toHaveBeenCalled();
    expect(replayTurn.messages.some(m => m.role === 'tool' && m.text.includes('already settled'))).toBe(true);

    // 2. Denied call targeting a foreign project preserves feedback and never invokes scopeCheck.
    scopeCheck.mockClear();
    let denyTurn = 0;
    const denyBundle = buildAgentChatGraph({
      tools: [speechTool],
      mutatingToolNames: new Set(['generateProjectSpeech']),
      perCallApprovalToolNames: new Set(['generateProjectSpeech']),
      canEditRelatedProject: scopeCheck,
      createModel: () => ({
        invoke: async () => {
          denyTurn += 1;
          if (denyTurn === 1) {
            return new AIMessage({ content: '', tool_calls: [{ id: 'speech-deny', name: 'generateProjectSpeech', args: { projectId: 'foreign-proj' } }] });
          }
          return new AIMessage('Understood.');
        }
      })
    });
    const denySession = new AgentChatSessionManager(denyBundle);
    const askedForDenial = await denySession.sendMessage({ conversationId: 'c-deny', text: 'speak', modelId: 'qwen2.5-coder', activeProject });
    const denied = await denySession.respondToApproval({
      conversationId: 'c-deny',
      proposalId: askedForDenial.pendingApproval!.proposalId,
      toolCallId: 'speech-deny',
      decision: 'deny',
      feedback: 'Use the root project instead.'
    });
    expect(scopeCheck).not.toHaveBeenCalled();
    expect(denied.messages.some(m => m.role === 'tool' && m.text.includes('Use the root project instead.'))).toBe(true);
  });

  it('degrades orphaned surviving projects to a singleton self-family while preferring canonical root history over skewed legacy timestamps', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'openscene-family-reg-'));
    try {
      const store = new ProjectStore(dir);
      const root = await store.create({ name: 'Root' });
      const child = await store.createEditVersion(root.id, async () => null);
      const history = new AgentChatHistoryStore(store);

      // Write a non-ISO / future-skewed legacy child entry, then record a canonical root update.
      const childDir = await store.resolveDirectory(child.id);
      await writeFile(join(childDir, 'chats.json'), JSON.stringify({
        schemaVersion: 1,
        conversations: [{
          id: 'conv-1',
          title: 'Stale legacy title',
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: 'yesterday',
          messages: [{ id: 'm1', role: 'user', text: 'Stale legacy title' }]
        }]
      }));
      await history.record({
        projectId: child.id,
        conversationId: 'conv-1',
        messages: [{ id: 'm2', role: 'user', text: 'Fresh canonical update' }]
      }, new Date('2026-12-11T01:00:00.000Z'));
      const listed = await history.list(child.id);
      expect(listed[0]?.title).toBe('Fresh canonical update');

      // Delete root so child becomes orphaned: cross-version stays false, self-family still works!
      await store.delete(root.id);
      expect(await areSavedProjectVersionsRelated(store, child.id, root.id)).toBe(false);
      const orphanFamily = await getSavedProjectFamily(store, child.id);
      expect(orphanFamily?.rootProjectId).toBe(child.id);
      expect(orphanFamily?.edits.map(e => e.projectId)).toEqual([child.id]);
      await history.record({
        projectId: child.id,
        conversationId: 'conv-orphan',
        messages: [{ id: 'm3', role: 'user', text: 'Works after root deletion' }]
      });
      expect((await history.list(child.id)).some(c => c.id === 'conv-orphan')).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects openscene-choices fences inside unfinished HTML comments and raw <pre> blocks', () => {
    const choiceBlock = '```openscene-choices\n{"choices":[{"label":"A","message":"Do A"},{"label":"B","message":"Do B"}]}\n```';
    const inComment = `Example only:\n\n<!--\n${choiceBlock}`;
    expect(parseAgentChatChoices(inComment)).toEqual({ text: inComment, choices: [] });

    const inPre = `Example:\n\n<pre>\n${choiceBlock}`;
    expect(parseAgentChatChoices(inPre)).toEqual({ text: inPre, choices: [] });
  });

  it('handles speed-adjusted split keyframes without floating-point ULP validation failures', () => {
    const base = createInitialTimeline();
    const clip = makeClip(
      { speed: 1.1 },
      {
        sourceStartMs: 0,
        sourceEndMs: 60_000,
        sourceDurationMs: 60_000,
        keyframes: [
          { property: 'opacity', timelineTimeMs: 0, value: 0, interpolation: 'linear' },
          { property: 'opacity', timelineTimeMs: 10_000, value: 1, interpolation: 'linear' }
        ]
      }
    );
    const timeline = { ...base, tracks: base.tracks.map(t => (t.kind === 'video' ? { ...t, clips: [clip] } : t)) };
    const updated = insertTimelineGap(timeline, 1000, 500, 'gap');
    expect(() => parseTimelineDocument(updated)).not.toThrow();
  });

  it('serializes concurrent cancel and shutdown cleanup on SpeechGenerationService without racing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'openscene-speech-race-'));
    try {
      let releaseImport!: () => void;
      let markImportEntered!: () => void;
      const importEntered = new Promise<void>(resolve => { markImportEntered = resolve; });
      const importGate = new Promise<void>(resolve => { releaseImport = resolve; });
      const savedAsset: MediaAsset = {
        id: 'speech-asset',
        displayName: 'voice.wav',
        projectRelativePath: 'assets/speech-asset/voice.wav',
        kind: 'audio',
        mimeType: 'audio/wav',
        byteLength: 100,
        metadata: null,
        createdAt: '2026-12-11T00:00:00Z',
        updatedAt: '2026-12-11T00:00:00Z'
      };
      const service = new SpeechGenerationService(
        dir,
        { open: async (id) => ({ id, name: 'P', timeline: createInitialTimeline(), assets: [], createdAt: '', updatedAt: '' } as never) },
        {
          import: async () => { markImportEntered(); await importGate; return savedAsset; },
          updateMetadata: async () => savedAsset
        },
        {
          getCredentialValue: async () => JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', label: 'OpenAI', apiKey: 'sk-test' }),
          setCredential: async () => {}
        },
        () => {},
        { synthesize: async () => encodeSpeechWav(Buffer.alloc(960)), confirmGeneration: async () => true }

      );
      const started = await service.start({
        projectId: 'proj-1',
        provider: 'openai_tts',
        connectionId: '11111111-1111-4111-8111-111111111111',
        voiceId: 'marin',
        script: 'Hello world',
        delivery: 'neutral',
        speed: 1,
        approved: true
      });
      expect(started.ok).toBe(true);
      if (!started.ok) return;
      const req = { projectId: 'proj-1', jobId: started.value.jobId };
      for (let i = 0; i < 40; i += 1) {
        const status = service.get(req);
        if (status.ok && status.value.status === 'ready') break;
        await new Promise(r => setTimeout(r, 10));
      }
      const importing = service.import(req);
      await importEntered;
      const cancelling = service.cancel(req);
      const shuttingDown = service.shutdown();
      releaseImport();
      const [importResult, cancelResult] = await Promise.all([importing, cancelling, shuttingDown]);
      expect(importResult.ok).toBe(true);
      expect(cancelResult.ok).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('does not negatively cache transient Claude usage failures and avoids re-reading credentials on valid cache hits', async () => {
    const read = vi.fn(async () => ({ accessToken: 'tok-1', accountId: 'acct-1', expiresAt: Date.now() + 600_000 }));
    let attempt = 0;
    const fetcher = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) return new Response('error', { status: 503 });
      return new Response(JSON.stringify({ five_hour: { utilization: 18 } }), { status: 200 });
    });
    const reader = createClaudeUsageReader(read, fetcher);
    const first = await reader();
    expect(first?.windows).toEqual([]);
    const second = await reader();
    expect(second?.windows).toHaveLength(1);
    expect(second?.windows[0]?.usedPercent).toBe(18);
    const readCountAfterCache = read.mock.calls.length;
    const third = await reader();
    expect(third?.windows[0]?.usedPercent).toBe(18);
    expect(read.mock.calls.length).toBe(readCountAfterCache);
  });
});
