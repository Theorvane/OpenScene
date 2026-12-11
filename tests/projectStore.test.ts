import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { ProjectLocationRegistry } from '../src/main/projectLocations';
import { ProjectStore } from '../src/main/projectStore';
import * as projectStoreSupport from '../src/main/projectStoreSupport';
import { createInitialTimeline, INITIAL_AUDIO_TRACK_ID, INITIAL_VIDEO_TRACK_ID, placeClip, updateClipEffects } from '../src/shared/timelineLogic';
import { DEFAULT_AUDIO_TRACK_MIX, DEFAULT_CLIP_EFFECTS, DEFAULT_TITLE } from '../src/shared/timelineTypes';
import { createEmptyAiProjectDocument } from '../src/shared/aiProjectDomain';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { createAgentChatTools } from '../src/main/agentChatTools';

async function withTempDirectory<T>(run: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'video-project-store-'));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe('project store', () => {
  it('creates a standalone child highlight edit with synchronized video, audio and captions', async () => {
    await withTempDirectory(async root => {
      const projects = new ProjectStore(root);
      const assets = new AssetLibraryStore(root, projects);
      const original = await projects.create({ name: 'Talk' });
      const videoPath = join(root, 'talk.mp4');
      const voicePath = join(root, 'voice.opus');
      await writeFile(videoPath, 'video fixture');
      await writeFile(voicePath, 'audio fixture');
      const video = await assets.import({ projectId: original.id, sourcePath: videoPath, displayName: 'Talk', kind: 'video', mimeType: 'video/mp4' });
      const voice = await assets.import({ projectId: original.id, sourcePath: voicePath, displayName: 'Voice', kind: 'audio', mimeType: 'audio/ogg' });
      for (const asset of [video, voice]) await assets.updateMetadata({ projectId: original.id, assetId: asset.id, durationMs: 10000 });

      const geometry = { timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 10000, sourceDurationMs: 10000 };
      const withVideo = placeClip(original.timeline, { trackId: INITIAL_VIDEO_TRACK_ID, clip: { ...geometry, id: 'picture', assetId: video.id } })!;
      const withVoice = placeClip(withVideo, { trackId: INITIAL_AUDIO_TRACK_ID, clip: { ...geometry, id: 'voice', assetId: voice.id } })!;
      const saved = await projects.saveTimeline(original.id, { ...withVoice, titles: [{
        ...DEFAULT_TITLE, id: 'imported-subtitle-caption', text: 'A complete thought.', timelineStartMs: 5500, timelineEndMs: 7100
      }] });

      const server = new OpenVideoMcpServer();
      server.setServices(projects);
      server.setEditAssetOpener(async (projectId, assetId) => (await assets.openPlaybackSource(projectId, assetId))?.file ?? null);
      const editTool = (await createAgentChatTools(server)).find(item => item.name === 'createProjectEdit')!;
      const edited = await editTool.invoke({ projectId: original.id, ranges: [
        { startMs: 1000, endMs: 3000 }, { startMs: 6000, endMs: 7500 }
      ] });
      const result = typeof edited === 'string' ? JSON.parse(edited) : edited;
      expect(result).toMatchObject({ success: true, parentProjectId: original.id, durationMs: 3500 });
      const child = await new ProjectStore(root).open(result.projectId);
      expect(child?.editVersion).toMatchObject({ parentProjectId: original.id, rootProjectId: original.id });
      for (const track of child!.timeline.tracks) {
        expect(track.clips).toMatchObject([
          { timelineStartMs: 0, sourceStartMs: 1000, sourceEndMs: 3000 },
          { timelineStartMs: 2000, sourceStartMs: 6000, sourceEndMs: 7500 }
        ]);
      }
      expect(child?.timeline.titles).toMatchObject([{ timelineStartMs: 2000, timelineEndMs: 3100, text: 'A complete thought.' }]);
      expect(await projects.open(original.id)).toEqual(saved);

      const failed = await server.createProjectEdit({ projectId: original.id, ranges: [
        { startMs: 1000, endMs: 3000 }, { startMs: 2000, endMs: 4000 }
      ] });
      expect(failed.success).toBe(false);
      expect(await projects.list()).toHaveLength(2);
    });
  });

  it('given a strict v1 project, when opened and saved, then timeline metadata and AI defaults are persisted as v4', async () => {
    await withTempDirectory(async (root) => {
      // Given
      const projectId = 'legacy-project';
      const timestamp = '2026-07-20T10:00:00.000Z';
      const legacySnapshot = {
        schemaVersion: 1,
        id: projectId,
        name: 'Legacy project',
        createdAt: timestamp,
        updatedAt: timestamp,
        assets: [
          {
            id: 'asset-1',
            displayName: 'Legacy take',
            projectRelativePath: 'assets/asset-1/original.webm',
            kind: 'video',
            mimeType: 'video/webm',
            byteLength: 1,
            metadata: { durationMs: 1_000 },
            createdAt: timestamp,
            updatedAt: timestamp
          }
        ],
        timeline: {
          schemaVersion: 1,
          tracks: [
            {
              id: 'video-track-1',
              name: 'Video 1',
              kind: 'video',
              clips: [
                {
                  id: 'clip-1',
                  assetId: 'asset-1',
                  timelineStartMs: 0,
                  sourceStartMs: 0,
                  sourceEndMs: 1_000,
                  sourceDurationMs: 1_000
                }
              ]
            }
          ]
        }
      };
      await mkdir(join(root, projectId));
      await writeFile(join(root, projectId, 'project.json'), JSON.stringify(legacySnapshot), 'utf8');
      const store = new ProjectStore(root);

      // When
      const migrated = await store.open(projectId);
      if (migrated === null) {
        throw new Error('Expected the v1 project to migrate.');
      }
      const updatedTimeline = updateClipEffects(migrated.timeline, { clipId: 'clip-1', effects: { opacity: 0.4 } });
      if (updatedTimeline === null) {
        throw new Error('Expected migrated clip effects to update.');
      }
      const saved = await store.saveTimeline(projectId, updatedTimeline, new Date('2026-07-20T10:01:00.000Z'));
      const persisted = JSON.parse(await readFile(join(root, projectId, 'project.json'), 'utf8'));

      // Then
      expect(migrated).toMatchObject({
        schemaVersion: 4,
        ai: createEmptyAiProjectDocument(),
        timeline: {
          schemaVersion: 3,
          transitions: [],
          tracks: [{ clips: [{ effects: DEFAULT_CLIP_EFFECTS, keyframes: [] }] }]
        }
      });
      expect(saved.timeline.tracks[0]?.clips[0]?.effects).toEqual({ ...DEFAULT_CLIP_EFFECTS, opacity: 0.4 });
      expect(persisted).toEqual(saved);
    });
  });

  it('given a strict v2 project, when opened, then v4 project and v3 timeline defaults are applied', async () => {
    await withTempDirectory(async (root) => {
      // Given
      const projectId = 'v2-project';
      const timestamp = '2026-07-20T10:00:00.000Z';
      const v2Snapshot = {
        schemaVersion: 2,
        id: projectId,
        name: 'Version two',
        createdAt: timestamp,
        updatedAt: timestamp,
        assets: [],
        timeline: {
          schemaVersion: 2,
          tracks: [
            { id: 'video-track-1', name: 'Video 1', kind: 'video', clips: [] },
            { id: 'audio-track-1', name: 'Audio 1', kind: 'audio', clips: [] }
          ]
        }
      };
      await mkdir(join(root, projectId));
      await writeFile(join(root, projectId, 'project.json'), JSON.stringify(v2Snapshot), 'utf8');

      // When
      const migrated = await new ProjectStore(root).open(projectId);

      // Then
      expect(migrated).toMatchObject({
        schemaVersion: 4,
        ai: createEmptyAiProjectDocument(),
        timeline: {
          schemaVersion: 3,
          transitions: [],
          tracks: [
            { kind: 'video' },
            { kind: 'audio', mix: DEFAULT_AUDIO_TRACK_MIX }
          ]
        }
      });
    });
  });

  it('given a supplied root, when a project is created and reopened, then a durable initial snapshot and summary are returned', async () => {
    await withTempDirectory(async (root) => {
      // Given
      const createdAt = new Date('2026-07-20T10:00:00.000Z');
      const store = new ProjectStore(root);

      // When
      const created = await store.create({ name: 'Product demo' }, createdAt);
      const reopened = await new ProjectStore(root).open(created.id);
      const summaries = await new ProjectStore(root).list();
      const persisted = JSON.parse(await readFile(join(root, created.id, 'project.json'), 'utf8'));

      // Then
      expect(created.id).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
      expect(created).toEqual({
        schemaVersion: 4,
        id: created.id,
        name: 'Product demo',
        projectType: 'editing',
        createdAt: createdAt.toISOString(),
        updatedAt: createdAt.toISOString(),
        assets: [],
        timeline: createInitialTimeline(),
        ai: createEmptyAiProjectDocument()
      });
      expect(reopened).toEqual(created);
      expect(summaries).toEqual([
        {
          id: created.id,
          name: created.name,
          projectType: 'editing',
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
          storage: 'internal'
        }
      ]);
      expect(persisted).toEqual(created);
    });
  });

  it('given a project, when its timeline is saved, then updatedAt advances and only an atomic project file remains', async () => {
    await withTempDirectory(async (root) => {
      // Given
      const store = new ProjectStore(root);
      const created = await store.create({ name: 'Timeline edit' }, new Date('2026-07-20T10:00:00.000Z'));
      const timeline = {
        ...createInitialTimeline(),
        tracks: [
          ...createInitialTimeline().tracks,
          { id: 'audio-track-2', name: 'Audio 2', kind: 'audio' as const, clips: [], mix: DEFAULT_AUDIO_TRACK_MIX }
        ]
      };

      // When
      const saved = await store.saveTimeline(created.id, timeline, new Date('2026-07-20T10:01:00.000Z'));
      const projectEntries = await readdir(join(root, created.id));

      // Then
      expect(saved.timeline).toEqual(timeline);
      expect(saved.updatedAt).toBe('2026-07-20T10:01:00.000Z');
      expect(projectEntries).toEqual(['project.json']);
      await expect(new ProjectStore(root).open(created.id)).resolves.toEqual(saved);
    });
  });

  it('given a project, when its AI document is saved, then it persists atomically without changing the timeline', async () => {
    await withTempDirectory(async (root) => {
      const store = new ProjectStore(root);
      const created = await store.create({ name: 'Story plan' }, new Date('2026-09-02T06:00:00.000Z'));
      const ai = {
        ...createEmptyAiProjectDocument(),
        styleBible: { ...createEmptyAiProjectDocument().styleBible, lighting: 'Soft daylight.' }
      };

      const saved = await store.saveAiProjectDocument(created.id, ai, new Date('2026-09-02T06:01:00.000Z'));
      const reopened = await new ProjectStore(root).open(created.id);
      const entries = await readdir(join(root, created.id));

      expect(saved.ai).toEqual(ai);
      expect(saved.timeline).toEqual(created.timeline);
      expect(saved.updatedAt).toBe('2026-09-02T06:01:00.000Z');
      expect(reopened).toEqual(saved);
      expect(entries).toEqual(['project.json']);
    });
  });

  it('given a timeline with an unknown asset, when save is attempted, then the previous snapshot remains intact', async () => {
    await withTempDirectory(async (root) => {
      // Given
      const store = new ProjectStore(root);
      const created = await store.create({ name: 'Relation validation' }, new Date('2026-07-20T10:00:00.000Z'));
      const invalidTimeline = {
        schemaVersion: 3 as const,
        tracks: [
          {
            id: 'video-track-1',
            name: 'Video 1',
            kind: 'video' as const,
            clips: [
              {
                id: 'clip-1',
                assetId: 'missing-asset',
                timelineStartMs: 0,
                sourceStartMs: 0,
                sourceEndMs: 1_000,
                sourceDurationMs: 1_000,
                effects: DEFAULT_CLIP_EFFECTS,
                keyframes: []
              }
            ]
          }
        ],
        transitions: []
      };

      // When / Then
      await expect(store.saveTimeline(created.id, invalidTimeline)).rejects.toThrow(
        'Timeline clip clip-1 references an unavailable video asset.'
      );
      await expect(store.open(created.id)).resolves.toEqual(created);
      expect(await readdir(join(root, created.id))).toEqual(['project.json']);
    });
  });

  it('given unsafe ids, paths, and an unknown directory, when opened or deleted, then no path outside a known project is touched', async () => {
    await withTempDirectory(async (root) => {
      // Given
      const store = new ProjectStore(root);
      const created = await store.create({ name: 'Safe delete' });
      const outsideFile = join(root, 'outside.txt');
      const unknownDirectory = join(root, 'unknown-project');
      await writeFile(outsideFile, 'keep', 'utf8');
      await mkdir(unknownDirectory);
      await writeFile(join(unknownDirectory, 'keep.txt'), 'keep', 'utf8');

      // When / Then
      await expect(store.open('../outside')).rejects.toThrow('Invalid project id.');
      await expect(store.delete('../outside')).rejects.toThrow('Invalid project id.');
      await expect(store.delete('unknown-project')).resolves.toBe(false);
      await expect(store.delete(created.id)).resolves.toBe(true);
      await expect(stat(join(root, created.id))).rejects.toThrow();
      await expect(readFile(outsideFile, 'utf8')).resolves.toBe('keep');
      await expect(readFile(join(unknownDirectory, 'keep.txt'), 'utf8')).resolves.toBe('keep');
    });
  });

  it('given a persisted asset path that escapes the project, when reopened, then the snapshot is rejected', async () => {
    await withTempDirectory(async (root) => {
      // Given
      const store = new ProjectStore(root);
      const created = await store.create({ name: 'Tampered project' });
      const projectFile = join(root, created.id, 'project.json');
      const tampered = {
        ...created,
        assets: [
          {
            id: 'asset-1',
            displayName: 'Escape',
            projectRelativePath: '../outside.webm',
            kind: 'video',
            mimeType: 'video/webm',
            byteLength: 1,
            metadata: null,
            createdAt: created.createdAt,
            updatedAt: created.updatedAt
          }
        ]
      };
      await writeFile(projectFile, JSON.stringify(tampered), 'utf8');

      // When / Then
      await expect(new ProjectStore(root).open(created.id)).resolves.toBeNull();
      await expect(new ProjectStore(root).list()).resolves.toEqual([]);
    });
  });

  it('given a persisted asset path targeting the project manifest, when reopened, then the snapshot is rejected', async () => {
    await withTempDirectory(async (root) => {
      // Given
      const store = new ProjectStore(root);
      const created = await store.create({ name: 'Manifest alias' });
      await writeFile(
        join(root, created.id, 'project.json'),
        JSON.stringify({
          ...created,
          assets: [
            {
              id: 'asset-1',
              displayName: 'Manifest',
              projectRelativePath: 'project.json',
              kind: 'video',
              mimeType: 'video/webm',
              byteLength: 1,
              metadata: null,
              createdAt: created.createdAt,
              updatedAt: created.updatedAt
            }
          ]
        }),
        'utf8'
      );

      // When / Then
      await expect(new ProjectStore(root).open(created.id)).resolves.toBeNull();
    });
  });
});

describe('folder-backed project store', () => {
  function folderStore(directory: string): ProjectStore {
    return new ProjectStore(join(directory, 'projects'), new ProjectLocationRegistry(join(directory, 'project-locations.json')));
  }

  it('given a picked parent folder, when a project is created, then it lives in a named real folder and lists as external', async () => {
    await withTempDirectory(async (directory) => {
      const workspace = join(directory, 'workspace');
      await mkdir(workspace);
      const store = folderStore(directory);

      const created = await store.createInFolder({ name: 'My Cutdown', parentDirectory: workspace });

      await expect(readFile(join(workspace, 'My Cutdown', 'project.json'), 'utf8')).resolves.toContain(created.id);
      await expect(store.open(created.id)).resolves.toEqual(created);
      const summaries = await store.list();
      expect(summaries).toEqual([
        {
          id: created.id,
          name: 'My Cutdown',
          projectType: 'editing',
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
          storage: 'external',
          folderName: 'My Cutdown'
        }
      ]);
    });
  });

  it('lists newly created projects when another external project times out', async () => {
    await withTempDirectory(async (directory) => {
      const store = folderStore(directory);
      const cloudProject = await store.createInFolder({ name: 'Cloud Project', parentDirectory: directory });
      const localProject = await store.createInFolder({ name: 'Local Project', parentDirectory: directory });
      const readSnapshot = projectStoreSupport.readProjectSnapshotAtDirectory;
      const reader = vi.spyOn(projectStoreSupport, 'readProjectSnapshotAtDirectory')
        .mockImplementation(async (path, projectId) => {
          if (projectId === cloudProject.id) {
            throw Object.assign(new Error('Timed out reading project snapshot'), { code: 'ETIMEDOUT' });
          }
          return readSnapshot(path, projectId);
        });

      try {
        expect((await store.list()).map(({ id }) => id)).toEqual([localProject.id]);
      } finally {
        reader.mockRestore();
      }

      expect((await store.list()).map(({ id }) => id)).toContain(cloudProject.id);
    });
  });

  it('given a name collision in the parent folder, when created, then a numbered sibling folder is used', async () => {
    await withTempDirectory(async (directory) => {
      const workspace = join(directory, 'workspace');
      await mkdir(workspace);
      const store = folderStore(directory);

      await store.createInFolder({ name: 'Cut', parentDirectory: workspace });
      const second = await store.createInFolder({ name: 'Cut', parentDirectory: workspace });

      await expect(readFile(join(workspace, 'Cut 2', 'project.json'), 'utf8')).resolves.toContain(second.id);
    });
  });

  it('given an external project, when deleted, then it is only removed from the list and the real folder survives', async () => {
    await withTempDirectory(async (directory) => {
      const workspace = join(directory, 'workspace');
      await mkdir(workspace);
      const store = folderStore(directory);
      const created = await store.createInFolder({ name: 'Keep Files', parentDirectory: workspace });

      await expect(store.delete(created.id)).resolves.toBe(true);

      expect(await store.list()).toEqual([]);
      await expect(readFile(join(workspace, 'Keep Files', 'project.json'), 'utf8')).resolves.toContain(created.id);
    });
  });

  it('given a folder that contains a project, when opened from folder, then the location is re-registered and edits persist there', async () => {
    await withTempDirectory(async (directory) => {
      const workspace = join(directory, 'workspace');
      await mkdir(workspace);
      const store = folderStore(directory);
      const created = await store.createInFolder({ name: 'Reopen', parentDirectory: workspace });
      await store.delete(created.id);

      const reopened = await store.openFromFolder(join(workspace, 'Reopen'));

      expect(reopened?.id).toBe(created.id);
      const saved = await store.saveTimeline(created.id, createInitialTimeline());
      expect(saved.id).toBe(created.id);
      await expect(readFile(join(workspace, 'Reopen', 'project.json'), 'utf8')).resolves.toContain(saved.updatedAt);
    });
  });

  it('given a folder without a project file, when opened from folder, then null is returned and nothing is registered', async () => {
    await withTempDirectory(async (directory) => {
      const emptyFolder = join(directory, 'empty');
      await mkdir(emptyFolder);
      const store = folderStore(directory);

      await expect(store.openFromFolder(emptyFolder)).resolves.toBeNull();
      expect(await store.list()).toEqual([]);
    });
  });

  it('given an empty folder, when opened-or-initialized, then a project named after the folder is created there', async () => {
    await withTempDirectory(async (directory) => {
      const picked = join(directory, 'Summer Reel');
      await mkdir(picked);
      await writeFile(join(picked, '.DS_Store'), 'hidden files do not count');
      const store = folderStore(directory);

      const result = await store.openOrInitializeFolder(picked);

      expect(result?.created).toBe(true);
      expect(result?.project.name).toBe('Summer Reel');
      await expect(readFile(join(picked, 'project.json'), 'utf8')).resolves.toContain(result?.project.id);
      expect((await store.list()).map((summary) => summary.folderName)).toEqual(['Summer Reel']);
    });
  });

  it('given a folder that already holds a project, when opened-or-initialized, then the existing project opens without being recreated', async () => {
    await withTempDirectory(async (directory) => {
      const workspace = join(directory, 'workspace');
      await mkdir(workspace);
      const store = folderStore(directory);
      const created = await store.createInFolder({ name: 'Reuse', parentDirectory: workspace });
      await store.delete(created.id);

      const result = await store.openOrInitializeFolder(join(workspace, 'Reuse'));

      expect(result?.created).toBe(false);
      expect(result?.project.id).toBe(created.id);
    });
  });

  it('given a folder with unrelated files, when opened-or-initialized, then a project is created there and the files are untouched', async () => {
    await withTempDirectory(async (directory) => {
      const cluttered = join(directory, 'Clips Folder');
      await mkdir(cluttered);
      await writeFile(join(cluttered, 'take-1.mp4'), 'keep me');
      const store = folderStore(directory);

      const result = await store.openOrInitializeFolder(cluttered);

      expect(result?.created).toBe(true);
      expect(result?.project.name).toBe('Clips Folder');
      expect((await readdir(cluttered)).sort()).toEqual(['project.json', 'take-1.mp4']);
      await expect(readFile(join(cluttered, 'take-1.mp4'), 'utf8')).resolves.toBe('keep me');
    });
  });

  it('given a folder whose project file cannot be read, when opened-or-initialized, then null is returned and the file is never overwritten', async () => {
    await withTempDirectory(async (directory) => {
      const corrupt = join(directory, 'corrupt');
      await mkdir(corrupt);
      await writeFile(join(corrupt, 'project.json'), '{not valid json', 'utf8');
      const store = folderStore(directory);

      await expect(store.openOrInitializeFolder(corrupt)).resolves.toBeNull();

      await expect(readFile(join(corrupt, 'project.json'), 'utf8')).resolves.toBe('{not valid json');
      expect(await store.list()).toEqual([]);
    });
  });
});
