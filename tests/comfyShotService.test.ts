import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { ComfyShotService } from '../src/main/comfyShotService';
import { ProjectStore } from '../src/main/projectStore';
import { outputFrameFor } from '../src/shared/outputFrame';

describe('ComfyUI shot generation', () => {
  it('renders a standalone HyperFrames clip with progress and saves it as a child edit', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'openscene-hyperframes-test-'));
    const projects = new ProjectStore(join(directory, 'projects'));
    const assets = new AssetLibraryStore(join(directory, 'projects'), projects);
    const childSaved = vi.fn();
    const clip = join(directory, 'title.mp4');
    const render = vi.fn(async (_directory, _title, _ffmpeg, _signal, report) => {
      report(32);
      return clip;
    });
    const renderCloudVideo = vi.fn();
    const service = new ComfyShotService(projects, assets, async () => 'ffmpeg', childSaved, render, undefined, { render: renderCloudVideo } as never);
    try {
      try {
        execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true });
        execFileSync('ffprobe', ['-version'], { stdio: 'ignore', windowsHide: true });
      } catch {
        return;
      }
      execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=2', '-c:v', 'libx264', clip], { windowsHide: true });
      const parent = await projects.create({ name: 'Source' });
      const title = { title: 'Opening', durationSeconds: 2, format: 'portrait', theme: 'indigo' } as const;
      const input = { projectId: parent.id, shotName: title.title, prompt: '', narration: '', hyperframesTitle: title };
      expect(service.start({ ...input, structureAssetId: 'scene' }).ok).toBe(false);
      const started = service.start(input);
      if (!started.ok) throw new Error(started.error.message);
      const request = { projectId: parent.id, jobId: started.value.jobId };
      await vi.waitFor(() => expect(service.get(request)).toMatchObject({ value: { status: 'completed', progressPercent: 32 } }));
      const job = service.get(request);
      if (!job.ok || !job.value.resultProjectId) throw new Error('HyperFrames child was not saved');
      const result = await projects.open(job.value.resultProjectId);
      expect(result?.editVersion).toMatchObject({ parentProjectId: parent.id, rootProjectId: parent.id });
      expect(result?.assets).toMatchObject([{ kind: 'video', metadata: { durationMs: 2000 } }]);
      expect(result?.timeline.tracks[0]?.clips[0]?.assetId).toBe(result?.assets[0]?.id);
      expect((await projects.open(parent.id))?.assets).toEqual([]);
      expect(render.mock.calls[0]?.[1]).toEqual(title);
      expect(childSaved).toHaveBeenCalledWith(job.value.resultProjectId);
      expect(renderCloudVideo).not.toHaveBeenCalled();
    } finally {
      await service.shutdown();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('assembles selected sibling media, a website and a title into ordered editable clips', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'openscene-sequence-test-'));
    const projects = new ProjectStore(join(directory, 'projects'));
    const assets = new AssetLibraryStore(join(directory, 'projects'), projects);
    const childSaved = vi.fn();
    const clip = join(directory, 'fixture.mp4');
    const render = vi.fn(async (_directory, title, _ffmpeg, _signal, report, website) => {
      expect(title.format).toBe('portrait');
      if (website?.coverFile) {
        expect((await readFile(join(_directory, website.coverFile))).toString()).toBe('cover-data');
      }
      report(50);
      return clip;
    });
    const website = vi.fn(async () => ({
      title: 'Example product', description: 'Product introduction', hostname: 'example.com',
      cover: { type: 'image/png', body: Buffer.from('cover-data') }
    }));
    const service = new ComfyShotService(projects, assets, async () => 'ffmpeg', childSaved, render, website);
    try {
      try {
        execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true });
        execFileSync('ffprobe', ['-version'], { stdio: 'ignore', windowsHide: true });
      } catch {
        return;
      }
      execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=2', '-c:v', 'libx264', clip], { windowsHide: true });
      const parent = await projects.create({ name: 'Source' });
      const savedScene = await projects.create({ name: 'Generated shot' });
      const sourceAsset = await assets.import({
        projectId: savedScene.id, sourcePath: clip, displayName: 'Source clip.mp4', kind: 'video', mimeType: 'video/mp4'
      });
      await projects.saveGeneratedShotEdit(savedScene.id, parent.id, savedScene.timeline, new AbortController().signal);

      const sequence = { format: 'portrait', scenes: [
        { kind: 'title', title: 'Opening', durationSeconds: 2 },
        { kind: 'media', sourceProjectId: savedScene.id, assetId: sourceAsset.id },
        { kind: 'website', url: 'https://example.com/', durationSeconds: 2 }
      ] };
      const started = service.start({ projectId: parent.id, shotName: 'Film', prompt: '', narration: '', sequence });
      if (!started.ok) throw new Error(started.error.message);
      const request = { projectId: parent.id, jobId: started.value.jobId };
      await vi.waitFor(() => expect(service.get(request)).toMatchObject({ value: { status: 'completed', progressPercent: 99 } }));
      const job = service.get(request);
      if (!job.ok || !job.value.resultProjectId) throw new Error('Sequence was not saved');
      const result = await projects.open(job.value.resultProjectId);
      expect(result?.editVersion?.parentProjectId).toBe(parent.id);
      expect(result?.timeline.tracks[0]?.clips.map(scene => scene.timelineStartMs)).toEqual([0, 2000, 4000]);
      expect(new Set(result?.timeline.tracks[0]?.clips.map(scene => scene.assetId)).size).toBe(3);
      expect(render.mock.calls.map(call => call[1].title)).toEqual(['Opening', 'Example product']);
      expect(website).toHaveBeenCalledWith('https://example.com/', expect.any(AbortSignal));
      expect((await projects.open(parent.id))?.assets).toEqual([]);
    } finally {
      await service.shutdown();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('preserves a phone clip’s displayed dimensions for Source export from a sequence', async ({ skip }) => {
    try {
      execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true });
      execFileSync('ffprobe', ['-version'], { stdio: 'ignore', windowsHide: true });
    } catch {
      skip();
      return;
    }
    const directory = await mkdtemp(join(tmpdir(), 'openscene-rotated-sequence-'));
    const projects = new ProjectStore(join(directory, 'projects'));
    const assets = new AssetLibraryStore(join(directory, 'projects'), projects);
    const service = new ComfyShotService(projects, assets, async () => 'ffmpeg', vi.fn());
    try {
      const coded = join(directory, 'coded.mp4');
      const rotated = join(directory, 'phone.mp4');
      execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=96x64:d=1', '-c:v', 'libx264', coded], { windowsHide: true });
      const supportsDisplayRotation = execFileSync('ffmpeg', ['-hide_banner', '-h', 'full'], {
        encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, windowsHide: true
      })
        .includes('-display_rotation');
      const rotateArgs = supportsDisplayRotation
        ? ['-display_rotation:v:0', '90', '-i', coded, '-c', 'copy']
        : ['-i', coded, '-c', 'copy', '-metadata:s:v:0', 'rotate=90'];
      execFileSync('ffmpeg', ['-loglevel', 'error', ...rotateArgs, rotated], { windowsHide: true });
      const parent = await projects.create({ name: 'Phone footage' });
      const asset = await assets.import({ projectId: parent.id, sourcePath: rotated, displayName: 'Phone.mp4', kind: 'video', mimeType: 'video/mp4' });
      const started = service.start({
        projectId: parent.id, shotName: 'Portrait sequence', prompt: '', narration: '',
        sequence: { format: 'portrait', scenes: [{ kind: 'media', assetId: asset.id }] }
      });
      if (!started.ok) throw new Error(started.error.message);
      const request = { projectId: parent.id, jobId: started.value.jobId };
      await vi.waitFor(() => expect(service.get(request)).toMatchObject({ value: { status: 'completed' } }), { timeout: 6000 });
      const job = service.get(request);
      if (!job.ok || !job.value.resultProjectId) throw new Error('Sequence was not saved');
      const child = await projects.open(job.value.resultProjectId);
      if (!child) throw new Error('Could not reopen the sequence');
      expect(child.assets[0]?.metadata).toMatchObject({ width: 64, height: 96 });
      expect(outputFrameFor({ timeline: child.timeline, assets: child.assets, preference: 'source' }))
        .toMatchObject({ width: 64, height: 96 });
    } finally {
      await service.shutdown();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('publishes an independent editable video and narration after a workflow completes', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'openscene-comfy-test-'));
    const projects = new ProjectStore(join(directory, 'projects'));
    const assets = new AssetLibraryStore(join(directory, 'projects'), projects);
    const childSaved = vi.fn();
    const service = new ComfyShotService(projects, assets, async () => 'ffmpeg', childSaved);
    try {
      try {
        execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true });
        execFileSync('ffprobe', ['-version'], { stdio: 'ignore', windowsHide: true });
      } catch {
        return;
      }
      const video = join(directory, 'shot.mp4');
      const audio = join(directory, 'narration.wav');
      execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=1', '-c:v', 'libx264', video], { windowsHide: true });
      execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', audio], { windowsHide: true });
      const source = await projects.create({ name: 'Source' });
      const structure = await assets.import({
        projectId: source.id, sourcePath: video, displayName: 'CozyClay.mp4', kind: 'video', mimeType: 'video/mp4'
      });
      const before = await projects.open(source.id);
      const uploaded = 'structure.mp4';
      let promptId = '';
      vi.stubGlobal('fetch', vi.fn(async (raw: URL, options: RequestInit) => {
        if (raw.pathname === '/upload/image') {
          expect(options.body).toBeInstanceOf(FormData);
          expect((options.body as FormData).get('image')).toMatchObject({ type: 'video/mp4' });
          return Response.json({ name: uploaded });
        }
        if (raw.pathname === '/prompt') {
          const request = JSON.parse(String(options.body));
          expect(request.prompt['1'].inputs.text).toBe('Scene: Rainy street');
          expect(request.prompt['2'].inputs.text).toBe('Walk home.');
          expect(request.prompt['3'].inputs.name).toBe(uploaded);
          promptId = request.prompt_id;
          return Response.json({ prompt_id: promptId });
        }
        if (raw.pathname === '/history/' + promptId) return Response.json({
          [promptId]: { status: { status_str: 'success' }, outputs: {
            '3': { videos: [{ filename: 'shot.mp4', subfolder: 'shots', type: 'output' }] },
            '4': { audio: [{ filename: 'narration.wav', subfolder: '', type: 'output' }] }
          } }
        });
        if (raw.pathname === '/view') {
          const file = raw.searchParams.get('filename') === 'shot.mp4' ? video : audio;
          return new Response(new Uint8Array(await readFile(file)));
        }
        return new Response(null, { status: 404 });
      }));
      const started = service.start({
        projectId: source.id, shotName: 'Rainy street', prompt: 'Rainy street', narration: 'Walk home.',
        structureAssetId: structure.id,
        workflowJson: JSON.stringify({
          '1': { class_type: 'Prompt', inputs: { text: 'Scene: {{prompt}}' } },
          '2': { class_type: 'Narration', inputs: { text: '{{narration}}' } },
          '3': { class_type: 'LoadVideo', inputs: { name: '{{structure}}' } }
        })
      });
      if (!started.ok) throw new Error(started.error.message);
      const request = { projectId: source.id, jobId: started.value.jobId };
      await vi.waitFor(() => expect(service.get(request)).toMatchObject({ value: { status: 'completed' } }), { timeout: 6000 });
      const result = service.get(request);
      if (!result.ok || !result.value.resultProjectId) throw new Error('No generated edit');
      const generated = await projects.open(result.value.resultProjectId);
      expect(generated?.editVersion).toMatchObject({ rootProjectId: source.id, parentProjectId: source.id });
      expect(generated?.timeline.tracks.map(track => track.clips.length)).toEqual([1, 1]);
      expect(generated?.assets.map(asset => asset.kind)).toEqual(['video', 'audio']);
      expect(await projects.open(source.id)).toEqual(before);
      expect(service.list({ projectId: source.id })).toEqual({ ok: true, value: [result.value] });
      expect(childSaved).toHaveBeenCalledWith(result.value.resultProjectId);

      const image = join(directory, 'reference.png');
      execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', image], { windowsHide: true });
      const reference = await assets.import({
        projectId: source.id, sourcePath: image, displayName: 'Reference.png', kind: 'image', mimeType: 'image/png'
      });
      const voice = await assets.import({
        projectId: source.id, sourcePath: audio, displayName: 'Narration.wav', kind: 'audio', mimeType: 'audio/wav'
      });
      const local = service.start({
        projectId: source.id, shotName: 'Local scene', prompt: '', narration: '',
        structureAssetId: structure.id, imageAssetIds: [reference.id], narrationAssetId: voice.id,
        shotNotes: { description: 'Two people meet', characters: [
          { name: 'Ana', description: 'Arrives first', imageAssetId: reference.id },
          { name: 'Sam', description: 'Enters from the right' }
        ] }
      });
      if (!local.ok) throw new Error(local.error.message);
      const localRequest = { projectId: source.id, jobId: local.value.jobId };
      await vi.waitFor(() => expect(service.get(localRequest)).toMatchObject({ value: { status: 'completed' } }), { timeout: 6000 });
      const localJob = service.get(localRequest);
      if (!localJob.ok || !localJob.value.resultProjectId) throw new Error('No local edit');
      const localProject = await projects.open(localJob.value.resultProjectId);
      expect(localProject?.editVersion).toMatchObject({ parentProjectId: source.id, shotNotes: {
        description: 'Two people meet', characters: [{ name: 'Ana', description: 'Arrives first' }, { name: 'Sam', description: 'Enters from the right' }]
      } });
      expect(localProject?.assets[0]?.metadata).toMatchObject({ width: 1280, height: 720 });

    } finally {
      await service.shutdown();
      vi.unstubAllGlobals();
      await rm(directory, { recursive: true, force: true });
    }
  }, 9_000);
});
