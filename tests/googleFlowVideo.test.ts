import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { GOOGLE_FLOW_MODEL, GoogleFlowVideo, googleFlowVideoInput, requestGoogleVideo } from '../src/main/googleFlowVideo';
import { flowChromeProjectUrl } from '../src/main/googleFlowChrome';
import { getOpenVideoMcpDefinition } from '../src/main/openVideoMcpServer';
import { ProjectStore } from '../src/main/projectStore';
import { INITIAL_VIDEO_TRACK_ID, placeClip } from '../src/shared/timelineLogic';

const completed = (data: string) => Response.json({
  status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data }] }]
});
const flowId = '11111111-2222-4333-a444-555555555555';
const flowLink = `https://flow.google.com/project/${flowId}`;

it('accepts a real Flow project URL and excludes browser navigation supplied by the model', () => {
  expect(flowChromeProjectUrl(`https://labs.google/fx/ko/tools/flow/project/${flowId}?source=copy`)).toBe(flowLink);
  expect(flowChromeProjectUrl(`http://flow.google.com/project/${flowId}`)).toBeUndefined();
  expect(flowChromeProjectUrl(`https://flow.google.com.evil.test/project/${flowId}`)).toBeUndefined();
  expect(flowChromeProjectUrl(`https://flow.google.com:8123/project/${flowId}`)).toBeUndefined();
});

it('registers the built-in tool and sends the image only to the fixed Google API endpoint', async () => {
  expect(getOpenVideoMcpDefinition()?.tools.map(tool => tool.name)).toContain('generateGoogleFlowVideo');
  const input = googleFlowVideoInput.parse({ projectId: 'project', prompt: 'Animate this', imageAssetId: 'image', aspectRatio: '9:16' });
  const image = { type: 'image' as const, mime_type: 'image/png' as const, data: 'eA==' };
  const request = vi.fn(async (_url: string, _options: RequestInit) => completed('YWJj'));
  await expect(requestGoogleVideo('fixture', input, image, new AbortController().signal, request as typeof fetch)).resolves.toEqual(Buffer.from('abc'));
  const [url, options] = request.mock.calls[0]!;
  expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
  expect(options).toMatchObject({ redirect: 'error', headers: { 'x-goog-api-key': 'fixture' } });
  expect(JSON.parse(String(options.body))).toMatchObject({ model: GOOGLE_FLOW_MODEL, input: [image, { type: 'text', text: 'Animate this' }],
    response_format: { type: 'video', duration: '5s', aspect_ratio: '9:16' } });
});

for (const backend of ['api', 'chrome'] as const) {
it(`uses the final trimmed frame and appends a verified ${backend} response to a child edit`, async ({ skip }) => {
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
    const fixture = (await readFile(file)).toString('base64');
    const source = await assets.import({ projectId: project.id, sourcePath: file, displayName: 'Fixture.mp4', kind: 'video', mimeType: 'video/mp4' });
    await assets.updateMetadata({ projectId: project.id, assetId: source.id, durationMs: 1000, width: 64, height: 64 });
    const timeline = placeClip(project.timeline, { trackId: INITIAL_VIDEO_TRACK_ID, clip: {
      id: 'last-cut', assetId: source.id, timelineStartMs: 200, sourceStartMs: 100, sourceEndMs: 600, sourceDurationMs: 1000
    } })!;
    await projects.saveTimeline(project.id, timeline);
    const notify = vi.fn();
    const request = vi.fn(async (_url: string, _options: RequestInit) => completed(fixture));
    vi.stubGlobal('fetch', request);
    const key = vi.fn(async () => 'fixture');
    const chrome = { generate: vi.fn(async ({ directory, referencePath }: { directory: string; referencePath?: string }) => {
      expect((await readFile(referencePath!)).toString('base64')).toMatch(/^\/9j\//);
      const path = join(directory, 'chrome.mp4');
      await writeFile(path, Buffer.from(fixture, 'base64'));
      return path;
    }) };
    const result = await new GoogleFlowVideo(projects, assets, key, notify, chrome)
      .generate({ projectId: project.id, prompt: 'The camera pans slowly', continueTimeline: true, backend,
        ...(backend === 'chrome' ? { flowProjectUrl: flowLink } : {}) });
    expect(result).toMatchObject({ success: true, childProjectId: expect.any(String), durationMs: 1000 });
    if (backend === 'chrome') {
      expect(key).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
      expect(chrome.generate).toHaveBeenCalledWith(expect.objectContaining({ projectUrl: flowLink, duration: 6 }), expect.any(AbortSignal));
    } else {
      const body = JSON.parse(String(request.mock.calls[0]?.[1].body));
      expect(body.input[0]).toMatchObject({ type: 'image', mime_type: 'image/jpeg', data: expect.stringMatching(/^\/9j\//) });
      expect(body.input[1].text).toContain('Continue its scene');
      expect(chrome.generate).not.toHaveBeenCalled();
    }
    const childId = 'childProjectId' in result ? result.childProjectId : undefined;
    const child = await projects.open(childId!);
    expect(child?.editVersion?.parentProjectId).toBe(project.id);
    expect(child?.timeline.tracks[0]?.clips[1]).toMatchObject({ timelineStartMs: 700, sourceEndMs: 1000 });
    expect((await projects.open(project.id))?.timeline).toEqual(timeline);
    expect(notify).toHaveBeenCalledWith(childId);
  } finally {
    vi.unstubAllGlobals();
    await rm(root, { recursive: true, force: true });
  }
}, 20_000);
}
