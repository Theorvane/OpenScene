import { mkdtemp, writeFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { ProjectStore } from '../src/main/projectStore';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { createAgentChatTools } from '../src/main/agentChatTools';
import { DEFAULT_TITLE } from '../src/shared/timelineTypes';
import { createInitialTimeline, INITIAL_VIDEO_TRACK_ID, INITIAL_AUDIO_TRACK_ID, placeClip, timelineDurationMs } from '../src/shared/timelineLogic';
import type { ProjectAssetImport } from '../src/shared/projectEditBatch';
async function fixture(run: (value: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
 const directory = await mkdtemp(join(tmpdir(), 'openscene-compose-'));
 try { await run(await setup(directory)); } finally { await rm(directory, { recursive: true, force: true }); }
}
async function setup(directory: string) {
 const storage = join(directory, 'projects'); const projects = new ProjectStore(storage); const assets = new AssetLibraryStore(storage, projects);
 const root = await projects.create({ name: 'Presentation' });
 const addAsset = async (projectId: string, label: string, kind: 'video' | 'audio', durationMs: number) => {
  const path = join(directory, label + (kind === 'video' ? '.mp4' : '.wav'));
  await writeFile(path, label);
  const asset = await assets.import({ projectId, sourcePath: path, displayName: label, kind, mimeType: kind === 'video' ? 'video/mp4' : 'audio/wav' });
  return assets.updateMetadata({ projectId, assetId: asset.id, durationMs });
 };
 const video = await addAsset(root.id, 'picture', 'video', 1_051_000); const voice = await addAsset(root.id, 'voice', 'audio', 1_051_000);
 const clip = (id: string, assetId: string, end: number) => ({ id, assetId, timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: end, sourceDurationMs: end });
 let timeline = placeClip(root.timeline, { trackId: INITIAL_VIDEO_TRACK_ID, clip: { ...clip('picture-clip', video.id, 312000), sourceStartMs: 100000, sourceEndMs: 412000, sourceDurationMs: 1_051_000 } })!;
 timeline = placeClip(timeline, { trackId: INITIAL_AUDIO_TRACK_ID, clip: { ...clip('voice-clip', voice.id, 312000), sourceStartMs: 100000, sourceEndMs: 412000, sourceDurationMs: 1_051_000 } })!;
 const positions = [0, 45000, 100000, 160000, 250000];
 const source = await projects.saveTimeline(root.id, { ...timeline, titles: [...positions.map((atMs, index) => ({ ...DEFAULT_TITLE, id: `lower-${index}`, text: `Old lower ${index}`, timelineStartMs: atMs, timelineEndMs: atMs + 1000 })), { ...DEFAULT_TITLE, id: 'speech', text: 'Speech caption', timelineStartMs: 44000, timelineEndMs: 46000 }] });
 const imports: ProjectAssetImport[] = [];
 for (let index = 0; index < 5; index++) {
  const project = await projects.create({ name: `Rendered ${index}` });
  const durationMs = index === 0 ? 4000 : 2000;
  const media = await addAsset(project.id, `card-${index}`, 'video', durationMs);
  const card = placeClip(createInitialTimeline(), { trackId: INITIAL_VIDEO_TRACK_ID, clip: clip(`card-${index}`, media.id, durationMs) })!;
  await projects.saveGeneratedShotEdit(project.id, root.id, card, new AbortController().signal);
  imports.push({ sourceProjectId: project.id, assetId: media.id, as: `card-${index}` });
 }
 const server = new OpenVideoMcpServer(); server.setServices(projects);
 server.setEditAssetOpener(async (projectId, assetId) => (await assets.openPlaybackSource(projectId, assetId))?.file ?? null);
 const operations: Record<string, unknown>[] = positions.map((_at, index) => ({ action: 'title.remove', titleId: `lower-${index}` }));
 for (let index = 4; index >= 0; index--) {
  operations.push({ action: 'timeline.insertGap', atMs: positions[index], durationMs: index === 0 ? 4000 : 2000, idPrefix: `insert-${index}` });
  operations.push({ action: 'clip.add', id: `inserted-${index}`, assetId: `card-${index}`, trackId: INITIAL_VIDEO_TRACK_ID, startMs: positions[index] });
 }
 operations.push({ action: 'canvas.refreshSources' });
 return { directory, storage, projects, assets, source, server, imports, operations };
}
it('imports five related rendered cards, removes lower titles and inserts 12 seconds with synchronized picture/voice/captions', async () => fixture(async f => {
 const tool = (await createAgentChatTools(f.server)).find(tool => tool.name === 'createProjectEdit')!;
 const result = JSON.parse(String(await tool.invoke({ projectId: f.source.id, imports: f.imports, operations: f.operations })));
 expect(result.success, result.error).toBe(true);
 expect(result.durationMs).toBe(324000);
 expect(result.importedAssets).toHaveLength(5);
 const edited = (await new ProjectStore(f.storage).open(result.projectId))!;
 expect(edited.assets).toHaveLength(7);
 expect(edited.timeline.titles?.some(title => title.text.startsWith('Old lower'))).toBe(false);
 expect(edited.timeline.titles).toMatchObject([{ timelineStartMs: 48000, timelineEndMs: 49000 }, { timelineStartMs: 51000, timelineEndMs: 52000 }]);
 const videos = edited.timeline.tracks.find(track => track.kind === 'video')!.clips;
 const voice = edited.timeline.tracks.find(track => track.kind === 'audio')!.clips;
 expect(videos.filter(clip => clip.id.startsWith('inserted')).map(clip => clip.timelineStartMs)).toEqual([0, 49000, 106000, 168000, 260000]);
 const presentation = videos.filter(clip => !clip.id.startsWith('inserted'));
 expect(presentation.map(clip => [clip.timelineStartMs, clip.sourceStartMs, clip.sourceEndMs])).toEqual(voice.map(clip => [clip.timelineStartMs, clip.sourceStartMs, clip.sourceEndMs]));
 expect(timelineDurationMs(edited.timeline)).toBe(324000);
 expect(edited.timeline.canvas?.sourceTimeline?.tracks).toEqual(edited.timeline.tracks);
 for (const imported of result.importedAssets) {
  const source = await f.assets.openPlaybackSource(edited.id, imported.assetId);
  expect(source).not.toBeNull();
  try { expect((await source!.file.readFile()).toString()).toBe(imported.alias); } finally { await source?.file.close(); }
 }
 expect(await f.projects.open(f.source.id)).toEqual(f.source);
}));
it('rejects unrelated sources, paths, alias collisions and invalid operations before publishing a child', async () => fixture(async f => {
 const foreign = await f.projects.create({ name: 'Unrelated' });
 const before = (await readdir(f.storage)).sort();
 for (const input of [
  { imports: [{ ...f.imports[0], sourceProjectId: foreign.id }], operations: f.operations },
  { imports: [{ ...f.imports[0], sourcePath: '/arbitrary.mp4' }], operations: f.operations },
  { imports: [f.imports[0], f.imports[0]], operations: f.operations },
  { imports: [{ ...f.imports[0], assetId: 'missing' }], operations: f.operations },
  { imports: f.imports, operations: [...f.operations, { action: 'unknown' }] }
 ]) {
  expect((await f.server.createProjectEdit({ projectId: f.source.id, ...input } as never)).success).toBe(false);
  expect((await readdir(f.storage)).sort()).toEqual(before);
 }
}));
it('cleans staged copies on a missing import or cancellation without changing the source', async () => fixture(async f => {
 const before = (await readdir(f.storage)).sort();
 f.server.setEditAssetOpener(async (projectId, assetId) => projectId === f.imports[1]!.sourceProjectId ? null : (await f.assets.openPlaybackSource(projectId, assetId))?.file ?? null);
 expect((await f.server.createProjectEdit({ projectId: f.source.id, imports: f.imports, operations: f.operations })).success).toBe(false);
 expect((await readdir(f.storage)).sort()).toEqual(before);
 f.server.setEditAssetOpener(async (projectId, assetId) => (await f.assets.openPlaybackSource(projectId, assetId))?.file ?? null);
 const controller = new AbortController();
 expect((await f.server.createProjectEdit({ projectId: f.source.id, imports: f.imports, operations: f.operations }, controller.signal, () => controller.abort())).success).toBe(false);
 expect((await readdir(f.storage)).sort()).toEqual(before);
 expect(await f.projects.open(f.source.id)).toEqual(f.source);
}));
