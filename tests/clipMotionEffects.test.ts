import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { fadeFactorAt } from '../src/shared/clipFades';
import { applyEasing, buildFfmpegClipMotionExprs, evaluateClipMotion, motionDurations } from '../src/shared/clipMotion';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { parseTimelineClip } from '../src/shared/timelineClipValidators';
import { normalizeClipEffects } from '../src/shared/timelineEffects';
import { createInitialTimeline } from '../src/shared/timelineLogic';
import { DEFAULT_CLIP_EFFECTS, type PersistedTimelineClip } from '../src/shared/timelineTypes';
import { applyEditorOperations, editingCapabilities } from '../src/shared/editorOperations';

const run = promisify(execFile);

function makeClip(effects: Partial<PersistedTimelineClip['effects']> = {}): PersistedTimelineClip {
  return {
    id: 'clip-1',
    assetId: 'asset-1',
    timelineStartMs: 500,
    sourceStartMs: 0,
    sourceEndMs: 2000,
    sourceDurationMs: 2000,
    effects: { ...DEFAULT_CLIP_EFFECTS, ...effects },
    keyframes: []
  };
}

describe('clip easing and motion effects', () => {
  it('computes easing curves and applies them to fade ramps', () => {
    expect(applyEasing(0.5, 'linear')).toBeCloseTo(0.5);
    expect(applyEasing(0.5, 'easeIn')).toBeCloseTo(0.25);
    expect(applyEasing(0.5, 'easeOut')).toBeCloseTo(0.75);
    expect(applyEasing(0.25, 'easeInOut')).toBeCloseTo(0.15625);
    expect(applyEasing(0.5, 'easeInOut')).toBeCloseTo(0.5);
    expect(applyEasing(0.75, 'easeInOut')).toBeCloseTo(0.84375);

    const linearMid = fadeFactorAt(250, 2000, { fadeInMs: 500, easing: 'linear' });
    const easeInMid = fadeFactorAt(250, 2000, { fadeInMs: 500, easing: 'easeIn' });
    const easeOutMid = fadeFactorAt(250, 2000, { fadeInMs: 500, easing: 'easeOut' });
    expect(easeInMid).toBeLessThan(linearMid);
    expect(easeOutMid).toBeGreaterThan(linearMid);
  });

  it('evaluates entrance, exit, and continuous camera motion and fits short clips proportionally', () => {
    const fitted = motionDurations(500, { motionIn: 'slideLeft', motionInMs: 500, motionOut: 'slideRight', motionOutMs: 500 });
    expect(fitted).toEqual({ motionInMs: 250, motionOutMs: 250 });

    const slideStart = evaluateClipMotion(0, 2000, { motionIn: 'slideLeft', motionInMs: 600, easing: 'easeIn' }, 1920, 1080);
    const slideMid = evaluateClipMotion(300, 2000, { motionIn: 'slideLeft', motionInMs: 600, easing: 'easeIn' }, 1920, 1080);
    const slideDone = evaluateClipMotion(600, 2000, { motionIn: 'slideLeft', motionInMs: 600, easing: 'easeIn' }, 1920, 1080);
    expect(slideStart.offsetX).toBeCloseTo(480);
    expect(slideMid.offsetX).toBeCloseTo(480 * 0.75);
    expect(slideDone.offsetX).toBeCloseTo(0);

    const popStart = evaluateClipMotion(0, 2000, { motionIn: 'pop', motionInMs: 400, easing: 'easeOut' });
    expect(popStart.scaleMultiplier).toBeCloseTo(0.85);
    expect(popStart.opacityMultiplier).toBeCloseTo(0);

    const kbStart = evaluateClipMotion(0, 2000, { motionPreset: 'kenBurnsIn', easing: 'easeInOut' });
    const kbEnd = evaluateClipMotion(2000, 2000, { motionPreset: 'kenBurnsIn', easing: 'easeInOut' });
    expect(kbStart.scaleMultiplier).toBeCloseTo(1);
    expect(kbEnd.scaleMultiplier).toBeCloseTo(1.12);
  });

  it('validates and round-trips easing and motion fields and rejects invalid values', () => {
    const valid = makeClip({
      easing: 'easeInOut',
      motionIn: 'slideUp',
      motionInMs: 500,
      motionOut: 'zoomOut',
      motionOutMs: 400,
      motionPreset: 'kenBurnsIn'
    });
    expect(parseTimelineClip(valid)?.effects).toEqual(valid.effects);
    expect(normalizeClipEffects(valid.effects)).toEqual(valid.effects);

    expect(parseTimelineClip(makeClip({ easing: 'bounce' as any }))).toBeNull();
    expect(parseTimelineClip(makeClip({ motionIn: 'spin' as any }))).toBeNull();
    expect(parseTimelineClip(makeClip({ motionPreset: 'shake' as any }))).toBeNull();
    expect(parseTimelineClip(makeClip({ motionInMs: -1 }))).toBeNull();
  });

  it('exposes easing and motion in editorCapabilities and compiles FFmpeg expressions cleanly', () => {
    const caps = editingCapabilities();
    expect(caps.clipEffectProperties).toContain('easing');
    expect(caps.clipEffectProperties).toContain('motionIn');
    expect(caps.clipEffectProperties).toContain('motionPreset');

    const neutralExprs = buildFfmpegClipMotionExprs(makeClip(), 1280, 720);
    expect(neutralExprs).toEqual({ scaleExpr: null, offsetXExpr: null, offsetYExpr: null, popFadeInMs: 0, popFadeOutMs: 0 });

    const motionClip = makeClip({
      easing: 'easeIn',
      fadeInMs: 400,
      motionIn: 'slideLeft',
      motionInMs: 500,
      motionPreset: 'kenBurnsIn'
    });
    const base = createInitialTimeline();
    const timeline = { ...base, tracks: base.tracks.map((track) => (track.kind === 'video' ? { ...track, clips: [motionClip] } : track)) };
    const compiled = compileFfmpegTimeline({
      timeline,
      assetPaths: new Map([['asset-1', '/tmp/source.mp4']]),
      audibleAssetIds: new Set(['asset-1']),
      outputPath: '/tmp/out.mp4',
      width: 640,
      height: 360,
      frameRate: 30
    });
    const filterGraph = compiled.args[compiled.args.indexOf('-filter_complex') + 1] ?? '';
    expect(filterGraph).toContain('eval=frame');
    expect(filterGraph).toContain('pow(');
    expect(filterGraph).toContain(':curve=iqsin');
    expect(filterGraph).toContain('geq=');

    // Batch editorOperations accepts clip.effects with easing & motion.
    const applied = applyEditorOperations(
      timeline,
      [{ action: 'clip.effects', clipId: 'clip-1', effects: { easing: 'easeOut', motionIn: 'pop', motionInMs: 400 } }]
    );
    expect(applied.success).toBe(true);
  });

  it('renders native FFmpeg output with easeIn slideLeft + kenBurnsIn without errors', async () => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') return;
    const directory = await mkdtemp(join(tmpdir(), 'openscene-motion-'));
    try {
      const source = join(directory, 'source.mkv');
      const output = join(directory, 'output.mp4');
      await run(
        ffmpeg.executablePath,
        ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'color=c=white:s=64x48:r=20:d=2', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-shortest', '-c:v', 'ffv1', '-c:a', 'pcm_s16le', source],
        { timeout: 15000 }
      );
      const base = createInitialTimeline();
      const clip = makeClip({
        easing: 'easeInOut',
        fadeInMs: 300,
        motionIn: 'slideLeft',
        motionInMs: 600,
        motionOut: 'pop',
        motionOutMs: 400,
        motionPreset: 'kenBurnsIn'
      });
      const clipAtZero: PersistedTimelineClip = { ...clip, timelineStartMs: 0 };
      const timeline = { ...base, tracks: base.tracks.map((track) => (track.kind === 'video' ? { ...track, clips: [clipAtZero] } : track)) };
      const compiled = compileFfmpegTimeline({
        timeline,
        assetPaths: new Map([['asset-1', source]]),
        audibleAssetIds: new Set(['asset-1']),
        outputPath: output,
        width: 64,
        height: 48,
        frameRate: 20
      });
      await run(ffmpeg.executablePath, compiled.args, { timeout: 15000, maxBuffer: 2 * 1024 * 1024 });

      // At t=0.05 (slideLeft just starting from right), left edge is still black while center-right brightens by t=1.0.
      const pixelAt = async (time: string, x: number): Promise<number> => {
        const { stdout } = await run(
          ffmpeg.executablePath,
          ['-v', 'error', '-ss', time, '-i', output, '-frames:v', '1', '-vf', `format=rgb24,crop=1:1:${x}:24`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'],
          { encoding: 'buffer', timeout: 15000 }
        );
        return stdout[0]!;
      };
      const leftEarly = await pixelAt('0.05', 2);
      const leftMid = await pixelAt('1.0', 2);
      expect(leftEarly).toBeLessThan(20);
      expect(leftMid).toBeGreaterThan(200);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 60000);
});
