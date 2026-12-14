import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { extractFlowProjectId, flowChromeProjectUrl } from '../src/main/googleFlowChrome';
import { GoogleFlowVideo } from '../src/main/googleFlowVideo';
import { getOpenVideoMcpDefinition } from '../src/main/openVideoMcpServer';
import { ProjectStore } from '../src/main/projectStore';
import { DEFAULT_GOOGLE_FLOW_SETTINGS } from '../src/shared/googleFlow';
import { INITIAL_VIDEO_TRACK_ID, placeClip } from '../src/shared/timelineLogic';

const flowId = '11111111-2222-4333-a444-555555555555';
const flowLink = `https://flow.google.com/project/${flowId}`;
const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01
]);

it('accepts a real Flow project URL and excludes browser navigation supplied by the model', () => {
  expect(flowChromeProjectUrl(`https://labs.google/fx/ko/tools/flow/project/${flowId}?source=copy`)).toBe(flowLink);
  expect(extractFlowProjectId(`https://labs.google/fx/ko/tools/flow/project/${flowId}?source=copy`)).toBe(flowId);
  expect(flowChromeProjectUrl(`http://flow.google.com/project/${flowId}`)).toBeUndefined();
  expect(flowChromeProjectUrl(`https://flow.google.com.evil.test/project/${flowId}`)).toBeUndefined();
  expect(flowChromeProjectUrl(`https://flow.google.com:8123/project/${flowId}`)).toBeUndefined();
});

it('registers Google Flow status, video, and 0-credit image tools in the MCP catalog', () => {
  const toolNames = getOpenVideoMcpDefinition()?.tools.map(tool => tool.name) ?? [];
  expect(toolNames).toContain('getGoogleFlowStatus');
  expect(toolNames).toContain('generateGoogleFlowVideo');
  expect(toolNames).toContain('generateGoogleFlowImage');
});

it('generates a 0-credit Nano Banana image and imports it into the project', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openscene-flow-image-tool-'));
  try {
    const projects = new ProjectStore(join(root, 'projects'));
    const assets = new AssetLibraryStore(join(root, 'projects'), projects);
    const project = await projects.create({ name: 'Design' });
    const notify = vi.fn();
    const cli = {
      getStatus: vi.fn(async () => ({
        installed: true, uvAvailable: true, authenticated: true, credits: 10000, settings: DEFAULT_GOOGLE_FLOW_SETTINGS
      })),
      generateVideo: vi.fn(),
      generateImage: vi.fn(async ({ outputDirectory }: { outputDirectory: string }) => {
        const filePath = join(outputDirectory, 'nano2.png');
        await writeFile(filePath, VALID_PNG);
        return { filePath, mediaId: 'img-001' };
      })
    };
    const service = new GoogleFlowVideo(projects, assets, notify, cli);

    const status = await service.getStatus();
    expect(status).toMatchObject({ success: true, authenticated: true, credits: 10000 });

    const result = await service.generateImage({
      projectId: project.id,
      prompt: 'Editorial portrait in soft daylight',
      model: 'nano2',
      aspectRatio: '9:16',
      flowProjectUrl: flowLink
    });
    expect(result).toMatchObject({
      success: true,
      mimeType: 'image/png',
      model: 'nano2',
      creditsUsed: 0,
      mediaId: 'img-001'
    });
    expect(cli.generateImage).toHaveBeenCalledWith(expect.objectContaining({
      model: 'nano2',
      aspectRatio: '9:16',
      projectId: flowId
    }), expect.any(AbortSignal));
    expect(notify).toHaveBeenCalledWith(project.id);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('uses the final trimmed frame and appends a verified gflow-cli continuation to a child edit', async ({ skip }) => {
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') return skip();
  const root = await mkdtemp(join(tmpdir(), 'openscene-google-flow-test-'));
  try {
    const projects = new ProjectStore(join(root, 'projects'));
    const assets = new AssetLibraryStore(join(root, 'projects'), projects);
    const project = await projects.create({ name: 'Source' });
    const file = join(root, 'fixture.mp4');
    await promisify(execFile)(ffmpeg.executablePath, [
      '-v', 'error', '-f', 'lavfi', '-i', 'color=black:size=64x64:rate=30', '-t', '1', '-c:v', 'libx264', file
    ]);
    const fixtureBytes = await readFile(file);
    const source = await assets.import({ projectId: project.id, sourcePath: file, displayName: 'Fixture.mp4', kind: 'video', mimeType: 'video/mp4' });
    await assets.updateMetadata({ projectId: project.id, assetId: source.id, durationMs: 1000, width: 64, height: 64 });
    const timeline = placeClip(project.timeline, {
      trackId: INITIAL_VIDEO_TRACK_ID,
      clip: { id: 'last-cut', assetId: source.id, timelineStartMs: 200, sourceStartMs: 100, sourceEndMs: 600, sourceDurationMs: 1000 }
    })!;
    await projects.saveTimeline(project.id, timeline);
    const notify = vi.fn();
    const cli = {
      getStatus: vi.fn(),
      generateImage: vi.fn(),
      generateVideo: vi.fn(async ({ outputDirectory, initialFramePath }: { outputDirectory: string; initialFramePath?: string }) => {
        expect((await readFile(initialFramePath!)).toString('base64')).toMatch(/^\/9j\//);
        const path = join(outputDirectory, 'continuation.mp4');
        await writeFile(path, fixtureBytes);
        return { filePath: path, mediaId: 'vid-001' };
      })
    };
    const result = await new GoogleFlowVideo(projects, assets, notify, cli).generate({
      projectId: project.id,
      prompt: 'The camera pans slowly',
      model: 'veo-lite-lp',
      durationSeconds: 6,
      continueTimeline: true,
      flowProjectUrl: flowLink,
      maxCredits: 10
    });
    expect(result).toMatchObject({
      success: true,
      childProjectId: expect.any(String),
      durationMs: 1000,
      model: 'veo-lite-lp',
      mediaId: 'vid-001'
    });
    expect(cli.generateVideo).toHaveBeenCalledWith(expect.objectContaining({
      model: 'veo-lite-lp',
      durationSeconds: 6,
      projectId: flowId,
      maxCredits: 10
    }), expect.any(AbortSignal));
    const childId = 'childProjectId' in result ? result.childProjectId : undefined;
    const child = await projects.open(childId!);
    expect(child?.editVersion?.parentProjectId).toBe(project.id);
    expect(child?.timeline.tracks[0]?.clips[1]).toMatchObject({ timelineStartMs: 700, sourceEndMs: 1000 });
    expect((await projects.open(project.id))?.timeline).toEqual(timeline);
    expect(notify).toHaveBeenCalledWith(childId);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20_000);
