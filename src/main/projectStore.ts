import { chmod, lstat, mkdir, readdir, rm, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { measuredToolPercent } from './agentToolProgress';

import { createInitialTimeline } from '../shared/timelineLogic';
import { PROJECT_SCHEMA_VERSION, resultAssetOriginKey } from '../shared/timelineTypes';
import type {
  CreateProjectInput,
  LocalProjectSnapshot,
  LocalProjectSummary,
  MediaAsset,
  TimelineDocument,
  UpdateAssetMetadataInput
} from '../shared/timelineTypes';
import { parseCreateProjectInput, parseTimelineDocument, parseUpdateAssetMetadataInput } from '../shared/timelineValidators';
import { createEmptyAiProjectDocument, parseAiProjectDocument, removeAssetFromAiProjectDocument, type AiProjectDocument } from '../shared/aiProjectDomain';
import { timelineUsesMediaAsset } from '../shared/mediaLibraryView';
import { assertAssetImportQuota, DEFAULT_ASSET_IMPORT_LIMITS, type AssetImportLimits } from './assetImportPolicy';
import {
  ProjectStoreError,
  isOpaqueId,
  projectDirectory,
  projectAssetPathWithinDirectory,
  readProjectSnapshotAtDirectory,
  writeProjectSnapshotAtDirectory
} from './projectStoreSupport';
import { parseProjectBrandStyle } from '../shared/projectTypes';
import type { ProjectLocationRegistry } from './projectLocations';
import { findInvalidAssetRelation, parsePersistedProject, type InvalidAssetRelation } from './projectSnapshotCodec';

const projectMutationGates = new Map<string, Promise<void>>();

type RegisterAssetsInput = {
  readonly projectId: string;
  readonly assets: readonly MediaAsset[];
  readonly limits: AssetImportLimits;
};

function invalidAssetRelationMessage(relation: InvalidAssetRelation): string {
  switch (relation.reason) {
    case 'unavailable':
      return `Timeline clip ${relation.clipId} references an unavailable ${relation.trackKind} asset.`;
    case 'metadata_missing':
      return `Timeline clip ${relation.clipId} requires known asset metadata.`;
    case 'duration_mismatch':
      return `Timeline clip ${relation.clipId} has inconsistent asset duration.`;
    case 'bounds_exceeded':
      return `Timeline clip ${relation.clipId} exceeds its asset duration.`;
  }
}

const PROJECT_FOLDER_NAME_FALLBACK = 'OpenScene Project';

function sanitizeFolderName(name: string): string {
  const sanitized = name.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
  return sanitized.length > 0 ? sanitized.slice(0, 80) : PROJECT_FOLDER_NAME_FALLBACK;
}

export type CreateProjectInFolderInput = {
  readonly projectType?: import('../shared/projectTypes').ProjectType;
  readonly name: string;
  readonly parentDirectory: string;
};

export type OpenOrInitializeFolderResult = {
  readonly project: LocalProjectSnapshot;
  readonly created: boolean;
};

/** Main-only copy plan; tool inputs never contain media paths or metadata. */
export type ProjectEditAssetCopy = { readonly asset: MediaAsset; readonly sourceProjectId: string; readonly sourceAssetId: string };

export class ProjectStore {
  private readonly rootDirectory: string;
  private readonly locations: ProjectLocationRegistry | null;

  constructor(rootDirectory: string, locations: ProjectLocationRegistry | null = null) {
    this.rootDirectory = resolve(rootDirectory);
    this.locations = locations;
  }

  /** Absolute directory a project works in: its registered real folder, or the internal root slot. */
  async resolveDirectory(projectId: string): Promise<string> {
    const external = await this.locations?.get(projectId) ?? null;
    return external ?? projectDirectory(this.rootDirectory, projectId);
  }

  /**
   * Create a project inside a real, user-chosen parent folder: a new
   * `<parent>/<project name>` directory receives project.json (and later the
   * assets/ copies), and the location is registered so every subsequent
   * operation works in that folder.
   */
  async createInFolder(input: CreateProjectInFolderInput, now = new Date()): Promise<LocalProjectSnapshot> {
    if (this.locations === null) {
      throw new ProjectStoreError('Folder-backed projects are not configured.');
    }
    const parsedInput = parseCreateProjectInput({ name: input.name, ...(input.projectType === undefined ? {} : { projectType: input.projectType }) });
    if (parsedInput === null) {
      throw new ProjectStoreError('Invalid project creation input.');
    }
    const parentDirectory = resolve(input.parentDirectory);
    const baseFolderName = sanitizeFolderName(parsedInput.name);
    const id = randomUUID();
    const timestamp = now.toISOString();
    const snapshot: LocalProjectSnapshot = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id,
      name: parsedInput.name,
      projectType: parsedInput.projectType ?? 'editing',
      createdAt: timestamp,
      updatedAt: timestamp,
      assets: [],
      timeline: createInitialTimeline(),
      ai: createEmptyAiProjectDocument()
    };

    let directory: string | null = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const candidate = join(parentDirectory, attempt === 0 ? baseFolderName : `${baseFolderName} ${attempt + 1}`);
      try {
        await mkdir(candidate);
        directory = candidate;
        break;
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'EEXIST') continue;
        throw error;
      }
    }
    if (directory === null) {
      throw new ProjectStoreError('A project folder could not be created inside the selected directory.');
    }

    try {
      await writeProjectSnapshotAtDirectory(directory, snapshot);
      await this.locations.register(id, directory);
      return snapshot;
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      await this.locations.unregister(id).catch(() => undefined);
      throw error;
    }
  }

  /** Open a user-picked folder that already contains a project.json and register its location. */
  async openFromFolder(directory: string): Promise<LocalProjectSnapshot | null> {
    if (this.locations === null) {
      throw new ProjectStoreError('Folder-backed projects are not configured.');
    }
    const resolved = resolve(directory);
    const snapshot = await readProjectSnapshotAtDirectory(resolved, null);
    if (snapshot === null) {
      return null;
    }
    await this.locations.register(snapshot.id, resolved);
    return snapshot;
  }

  /**
   * Single-picker flow: a folder with a readable project opens it, and any
   * folder without a project.json becomes a new project named after the
   * folder itself — its existing files are left untouched; only project.json
   * is written. A folder whose project.json exists but cannot be read is
   * rejected so a real (possibly newer or corrupt) project is never
   * overwritten. Initialization requires exclusive, same-filesystem hard-link
   * publication; unsupported filesystems fail safely rather than replacing. A
   * published project is retained if retryable location registration fails.
   */
  async openOrInitializeFolder(directory: string, now = new Date(), projectType: import('../shared/projectTypes').ProjectType = 'editing'): Promise<OpenOrInitializeFolderResult | null> {
    if (projectType !== 'editing' && projectType !== 'generation') throw new ProjectStoreError('Invalid project type.');
    if (this.locations === null) {
      throw new ProjectStoreError('Folder-backed projects are not configured.');
    }
    const resolved = resolve(directory);
    const existing = await readProjectSnapshotAtDirectory(resolved, null);
    if (existing !== null) {
      await this.locations.register(existing.id, resolved);
      return { project: existing, created: false };
    }
    const id = randomUUID();
    const timestamp = now.toISOString();
    const snapshot: LocalProjectSnapshot = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id,
      name: sanitizeFolderName(basename(resolved)),
      projectType,
      createdAt: timestamp,
      updatedAt: timestamp,
      assets: [],
      timeline: createInitialTimeline(),
      ai: createEmptyAiProjectDocument()
    };
    try {
      await writeProjectSnapshotAtDirectory(resolved, snapshot, 'create');
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      // Another initializer may have published a valid project since our read.
      // Invalid/newer files, directories and symlinks are never ours to replace.
      const winner = await readProjectSnapshotAtDirectory(resolved, null);
      if (winner === null) return null;
      await this.locations.register(winner.id, resolved);
      return { project: winner, created: false };
    }
    // Registration is retryable metadata. Once published, keep the project even
    // if registration fails: deleting it could also erase a concurrent edit.
    await this.locations.register(id, resolved);
    return { project: snapshot, created: true };
  }

  async create(input: CreateProjectInput, now = new Date()): Promise<LocalProjectSnapshot> {
    const parsedInput = parseCreateProjectInput(input);
    if (parsedInput === null) {
      throw new ProjectStoreError('Invalid project creation input.');
    }
    await this.ensureRoot();
    const id = randomUUID();
    const directory = projectDirectory(this.rootDirectory, id);
    const timestamp = now.toISOString();
    const snapshot: LocalProjectSnapshot = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id,
      name: parsedInput.name,
      projectType: parsedInput.projectType ?? 'editing',
      createdAt: timestamp,
      updatedAt: timestamp,
      assets: [],
      timeline: createInitialTimeline(),
      ai: createEmptyAiProjectDocument()
    };
    await mkdir(directory, { mode: 0o700 });
    try {
      await writeProjectSnapshotAtDirectory(directory, snapshot);
      return snapshot;
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  }

  /** Persist an independent edit while retaining the source project's asset identities. */
  async createEditVersion(
    projectId: string,
    openAsset: (projectId: string, assetId: string) => Promise<FileHandle | null>,
    now = new Date(),
    editTimeline?: (source: LocalProjectSnapshot) => TimelineDocument,
    copyOptions?: { readonly signal?: AbortSignal; readonly onProgress?: (percent: number) => void; readonly extraAssets?: readonly ProjectEditAssetCopy[] }
  ): Promise<LocalProjectSnapshot> {
    const initial = await this.requireProject(projectId);
    const rootProjectId = initial.editVersion?.rootProjectId ?? initial.id;
    return this.mutateProject(rootProjectId, async () => {
      const create = async (): Promise<LocalProjectSnapshot> => {
        const source = await this.requireProject(projectId);
        copyOptions?.signal?.throwIfAborted();
        const extraAssets = copyOptions?.extraAssets ?? [];
        const assets = [...source.assets, ...extraAssets.map(copy => copy.asset)];
        if (new Set(assets.map(asset => asset.id)).size !== assets.length || new Set(assets.map(asset => asset.projectRelativePath)).size !== assets.length) throw new ProjectStoreError('Imported media IDs and paths must be unique.');
        if (extraAssets.length) assertAssetImportQuota({ selectedFileBytes: extraAssets.map(copy => copy.asset.byteLength), existingProjectBytes: source.assets.reduce((sum, asset) => sum + asset.byteLength, 0) }, DEFAULT_ASSET_IMPORT_LIMITS);
        const timeline = editTimeline ? editTimeline({ ...source, assets }) : source.timeline;
        if (editTimeline) {
          const invalid = findInvalidAssetRelation(timeline, assets);
          if (invalid) throw new ProjectStoreError(invalidAssetRelationMessage(invalid));
        }
        const number = await this.nextEditVersionNumber(rootProjectId);
        const id = randomUUID();
        const directory = projectDirectory(this.rootDirectory, id);
        const timestamp = now.toISOString();
        const snapshot: LocalProjectSnapshot = {
          ...source,
          timeline,
          assets,
          id,
          name: `편집 ${number}`,
          editVersion: { rootProjectId, parentProjectId: source.id, number, ...(source.editVersion?.kind === 'shorts' ? { kind: 'shorts' } : {}) },
          createdAt: timestamp,
          updatedAt: timestamp
        };

        if (!parsePersistedProject(snapshot, id)) throw new ProjectStoreError('The assembled edit contains invalid media or exceeds project limits.');
        await mkdir(directory, { mode: 0o700 });
        try {
          const totalBytes = assets.reduce((total, asset) => total + asset.byteLength, 0);
          let copiedBytes = 0;
          for (const asset of assets) {
            const destination = projectAssetPathWithinDirectory(directory, asset.projectRelativePath);
            await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
            const imported = extraAssets.find(copy => copy.asset.id === asset.id);
            const file = await openAsset(imported?.sourceProjectId ?? source.id, imported?.sourceAssetId ?? asset.id);
            if (file === null) throw new ProjectStoreError('A source asset is unavailable.');
            try {
              const sourceStream = file.createReadStream({ autoClose: false });
              const output = createWriteStream(destination, { flags: 'wx', mode: 0o600 });
              const options = copyOptions?.signal ? { signal: copyOptions.signal } : {};
              let fileBytes = 0;
              const meter = new Transform({
                transform(chunk: Buffer, _encoding, callback) {
                  fileBytes += chunk.length;
                  if (fileBytes > asset.byteLength) { callback(new ProjectStoreError('Source media changed while copying.')); return; }
                  copiedBytes += chunk.length;
                  const percent = measuredToolPercent(copiedBytes, totalBytes);
                  if (percent !== undefined) copyOptions?.onProgress?.(percent);
                  callback(null, chunk);
                }
              });
              await pipeline(sourceStream, meter, output, options);
              if (fileBytes !== asset.byteLength) throw new ProjectStoreError('Source media changed while copying.');
            } finally {
              await file.close();
            }
          }
          copyOptions?.signal?.throwIfAborted();
          await writeProjectSnapshotAtDirectory(directory, snapshot);
          copyOptions?.signal?.throwIfAborted();
          return snapshot;
        } catch (error) {
          await rm(directory, { recursive: true, force: true });
          throw error;
        }
      };
      return projectId === rootProjectId ? create() : this.mutateProject(projectId, create);
    });
  }

  private async nextEditVersionNumber(rootProjectId: string): Promise<number> {
    const projects = await this.list();
    const number = projects.reduce((maximum, item) =>
      item.editVersion?.rootProjectId === rootProjectId ? Math.max(maximum, item.editVersion.number) : maximum, 1) + 1;
    if (!Number.isSafeInteger(number)) throw new ProjectStoreError('No more edit version numbers are available.');
    return number;
  }

  /** Publish the rendered recipe as an editable child of the original project's tab group. */
  async createShortsChild(sourceProjectId: string, name: string, runId: string): Promise<LocalProjectSnapshot> {
    const source = await this.requireProject(sourceProjectId);
    if (this.locations === null) return this.create({ name });
    if (!/^[a-f0-9-]{36}$/u.test(runId)) throw new ProjectStoreError('Invalid AutoClip run.');
    const root = await this.resolveDirectory(source.editVersion?.rootProjectId ?? source.id);
    const parentDirectory = join(root, `AutoClip-${runId}`);
    await mkdir(parentDirectory, { recursive: true });
    if (!(await lstat(parentDirectory)).isDirectory()) throw new ProjectStoreError('Invalid AutoClip folder.');
    return this.createInFolder({ name, parentDirectory });
  }

  async saveShortsEdit(projectId: string, sourceProjectId: string, timeline: TimelineDocument, beforePublish: () => void, autoClipRunId?: string,
    preserveName = false): Promise<LocalProjectSnapshot> {
    const source = await this.requireProject(sourceProjectId);
    const rootProjectId = source.editVersion?.rootProjectId ?? source.id;
    if (rootProjectId === projectId) throw new ProjectStoreError('A shorts edit must use a separate project.');
    return this.mutateProject(rootProjectId, async () => {
      const number = await this.nextEditVersionNumber(rootProjectId);
      return this.saveTimeline(projectId, timeline, new Date(), beforePublish, {
        name: `쇼츠 ${number - 1}`,
        editVersion: { rootProjectId, parentProjectId: sourceProjectId, number, kind: 'shorts', ...(autoClipRunId ? { autoClipRunId } : {}) }
      });
    });
  }

  async saveGeneratedShotEdit(projectId: string, sourceProjectId: string, timeline: TimelineDocument, signal: AbortSignal,
    shotNotes?: import('../shared/productionAssets').ShotNotes): Promise<LocalProjectSnapshot> {
    const source = await this.requireProject(sourceProjectId);
    const rootProjectId = source.editVersion?.rootProjectId ?? source.id;
    if (rootProjectId === projectId || sourceProjectId === projectId) throw new ProjectStoreError('A generated shot must use a separate project.');
    return this.mutateProject(rootProjectId, async () => {
      const [number, generated] = await Promise.all([this.nextEditVersionNumber(rootProjectId), this.requireProject(projectId)]);
      return this.saveTimeline(projectId, timeline, new Date(), () => signal.throwIfAborted(), {
        name: generated.name,
        editVersion: { rootProjectId, parentProjectId: sourceProjectId, number, ...(shotNotes ? { shotNotes } : {}) }
      });
    });
  }

  async list(): Promise<readonly LocalProjectSummary[]> {
    await this.ensureRoot();
    const externalLocations = await this.locations?.entries() ?? new Map<string, string>();
    const entries = await readdir(this.rootDirectory, { withFileTypes: true });
    const internalSnapshots = await Promise.all(
      entries
        .filter((entry) => entry.isDirectory() && isOpaqueId(entry.name) && !externalLocations.has(entry.name))
        .map((entry) => readProjectSnapshotAtDirectory(projectDirectory(this.rootDirectory, entry.name), entry.name))
    );
    const externalSnapshots = await Promise.all(
      [...externalLocations.entries()].map(async ([projectId, directory]) => {
        const snapshot = await readProjectSnapshotAtDirectory(directory, projectId).catch((error: unknown) => {
          // A cloud-backed file may time out while being downloaded. Keep its
          // registration so the next refresh can retry it.
          if (error instanceof Error && 'code' in error && error.code === 'ETIMEDOUT') return null;
          throw error;
        });
        return snapshot === null ? null : { snapshot, directory };
      })
    );
    const internalSummaries = internalSnapshots
      .filter((snapshot): snapshot is LocalProjectSnapshot => snapshot !== null)
      .map(({ id, name, createdAt, updatedAt, projectType, editVersion }): LocalProjectSummary => ({ id, name, createdAt, updatedAt, ...(editVersion === undefined ? {} : { editVersion }), ...(projectType === undefined ? {} : { projectType }), storage: 'internal' }));
    const externalSummaries = externalSnapshots
      .filter((entry): entry is { snapshot: LocalProjectSnapshot; directory: string } => entry !== null)
      .map(({ snapshot: { id, name, createdAt, updatedAt, projectType, editVersion }, directory }): LocalProjectSummary => ({
        id,
        ...(editVersion === undefined ? {} : { editVersion }),
        ...(projectType === undefined ? {} : { projectType }),
        name,
        createdAt,
        updatedAt,
        storage: 'external',
        folderName: basename(directory)
      }));
    return [...internalSummaries, ...externalSummaries]
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id));
  }

  async open(projectId: string): Promise<LocalProjectSnapshot | null> {
    return readProjectSnapshotAtDirectory(await this.resolveDirectory(projectId), projectId);
  }

  /**
   * Renames a project. The folder on disk is untouched: an external project
   * lives where the user put it, and renaming its directory would move their
   * files out from under them.
   */
  async rename(projectId: string, name: string, now = new Date()): Promise<LocalProjectSnapshot> {
    const parsed = parseCreateProjectInput({ name });
    if (parsed === null) {
      throw new ProjectStoreError('A project name is required.');
    }
    return this.mutateProject(projectId, async () => {
      const current = await this.requireProject(projectId);
      return this.persist({ ...current, name: parsed.name, updatedAt: now.toISOString() });
    });
  }

  async saveBrandStyle(projectId: string, guidelines: string, now = new Date()): Promise<LocalProjectSnapshot> {
    const brandStyle = parseProjectBrandStyle(guidelines);
    if (brandStyle === null) throw new ProjectStoreError('Invalid brand style guidelines.');
    return this.mutateProject(projectId, async () => {
      const current = await this.requireProject(projectId);
      return this.persist({ ...current, brandStyle, updatedAt: now.toISOString() });
    });
  }

  async saveTimeline(projectId: string, timeline: TimelineDocument, now = new Date(), beforePublish?: (current: LocalProjectSnapshot) => void,
    edit?: Pick<LocalProjectSnapshot, 'name' | 'editVersion'>): Promise<LocalProjectSnapshot> {
    const parsedTimeline = parseTimelineDocument(timeline);
    if (parsedTimeline === null) {
      throw new ProjectStoreError('Invalid timeline document.');
    }
    return this.mutateProject(projectId, async () => {
      const current = await this.requireProject(projectId);
      const invalidRelation = findInvalidAssetRelation(parsedTimeline, current.assets);
      if (invalidRelation !== null) {
        throw new ProjectStoreError(invalidAssetRelationMessage(invalidRelation));
      }
      return this.persist({ ...current, ...edit, updatedAt: now.toISOString(), timeline: parsedTimeline }, () => beforePublish?.(current));
    });
  }

  async saveAiProjectDocument(projectId: string, ai: AiProjectDocument, now = new Date()): Promise<LocalProjectSnapshot> {
    return this.mutateProject(projectId, async () => {
      const current = await this.requireProject(projectId);
      const parsedAi = parseAiProjectDocument(ai, new Set(current.assets.map((asset) => asset.id)));
      if (parsedAi === null) {
        throw new ProjectStoreError('Invalid AI project document.');
      }
      return this.persist({ ...current, updatedAt: now.toISOString(), ai: parsedAi });
    });
  }

  async registerAsset(projectId: string, asset: MediaAsset, now = new Date()): Promise<MediaAsset> {
    const registered = await this.registerAssets(
      { projectId, assets: [asset], limits: DEFAULT_ASSET_IMPORT_LIMITS },
      now
    );
    const firstAsset = registered[0];
    if (firstAsset === undefined) {
      throw new ProjectStoreError('Asset registration produced no asset.');
    }
    return firstAsset;
  }

  async registerAssets(input: RegisterAssetsInput, now = new Date()): Promise<readonly MediaAsset[]> {
    return this.mutateProject(input.projectId, async () => {
      const current = await this.requireProject(input.projectId);
      const incomingIds = new Set(input.assets.map((asset) => asset.id));
      if (incomingIds.size !== input.assets.length || current.assets.some((asset) => incomingIds.has(asset.id))) {
        throw new ProjectStoreError('Asset registration contains a duplicate asset id.');
      }
      const currentOrigins = new Set(current.assets.flatMap((asset) => asset.resultOrigin === undefined ? [] : [resultAssetOriginKey(asset.resultOrigin)]));
      const incomingOrigins = input.assets.flatMap((asset) => asset.resultOrigin === undefined ? [] : [resultAssetOriginKey(asset.resultOrigin)]);
      if (new Set(incomingOrigins).size !== incomingOrigins.length || incomingOrigins.some((origin) => currentOrigins.has(origin))) {
        throw new ProjectStoreError('That completed result is already registered in this project.');
      }
      assertAssetImportQuota(
        {
          selectedFileBytes: input.assets.map((asset) => asset.byteLength),
          existingProjectBytes: current.assets.reduce((total, asset) => total + asset.byteLength, 0)
        },
        input.limits
      );
      await this.persist({ ...current, updatedAt: now.toISOString(), assets: [...current.assets, ...input.assets] });
      return input.assets;
    });
  }

  async updateAssetMetadata(input: UpdateAssetMetadataInput, now = new Date()): Promise<MediaAsset> {
    const parsedInput = parseUpdateAssetMetadataInput(input);
    if (parsedInput === null) {
      throw new ProjectStoreError('Invalid asset metadata input.');
    }
    return this.mutateProject(parsedInput.projectId, async () => {
      const current = await this.requireProject(parsedInput.projectId);
      const asset = current.assets.find((candidate) => candidate.id === parsedInput.assetId);
      if (asset === undefined) {
        throw new ProjectStoreError(`Asset ${parsedInput.assetId} was not found.`);
      }
      const timestamp = now.toISOString();
      const updatedAsset: MediaAsset = {
        ...asset,
        metadata: {
          durationMs: parsedInput.durationMs,
          ...('width' in parsedInput ? { width: parsedInput.width } : {}),
          ...('height' in parsedInput ? { height: parsedInput.height } : {})
        },
        updatedAt: timestamp
      };
      const assets = current.assets.map((candidate) => candidate.id === updatedAsset.id ? updatedAsset : candidate);
      await this.persist({ ...current, updatedAt: timestamp, assets });
      return updatedAsset;
    });
  }

  async removeAsset(projectId: string, assetId: string): Promise<LocalProjectSnapshot> {
    return this.mutateProject(projectId, async () => {
      const project = await this.requireProject(projectId);
      if (timelineUsesMediaAsset(project.timeline, assetId)) {
        throw new ProjectStoreError('Remove the file’s clips from the timeline or canvas first.');
      }
      const assets = project.assets.filter(asset => asset.id !== assetId);
      if (assets.length === project.assets.length) return project;
      return this.persist({
        ...project,
        assets,
        ai: removeAssetFromAiProjectDocument(project.ai, assetId),
        updatedAt: new Date().toISOString()
      });
    });
  }

  async getAsset(projectId: string, assetId: string): Promise<MediaAsset | null> {
    const project = await this.open(projectId);
    return project?.assets.find((asset) => asset.id === assetId) ?? null;
  }

  async delete(projectId: string): Promise<boolean> {
    return this.mutateProject(projectId, async () => {
      const externalDirectory = await this.locations?.get(projectId) ?? null;
      if (externalDirectory !== null) {
        // The project lives in the user's real folder: never delete their
        // files recursively — only forget the location.
        return await this.locations?.unregister(projectId) ?? false;
      }
      const current = await this.open(projectId);
      if (current === null) {
        return false;
      }
      await rm(projectDirectory(this.rootDirectory, current.id), { recursive: true });
      return true;
    });
  }

  private async requireProject(projectId: string): Promise<LocalProjectSnapshot> {
    const project = await this.open(projectId);
    if (project === null) {
      throw new ProjectStoreError(`Project ${projectId} was not found.`);
    }
    return project;
  }

  private async persist(snapshot: LocalProjectSnapshot, beforePublish?: () => void): Promise<LocalProjectSnapshot> {
    const parsed = parsePersistedProject(snapshot, snapshot.id);
    if (parsed === null) {
      throw new ProjectStoreError('Invalid project snapshot.');
    }
    await writeProjectSnapshotAtDirectory(await this.resolveDirectory(parsed.id), parsed, 'replace', beforePublish);
    return parsed;
  }

  private async ensureRoot(): Promise<void> {
    await mkdir(this.rootDirectory, { recursive: true, mode: 0o700 });
    await chmod(this.rootDirectory, 0o700);
  }

  private async mutateProject<T>(projectId: string, operation: () => Promise<T>): Promise<T> {
    assertOpaqueIdForMutation(projectId);
    const mutationKey = `${this.rootDirectory}::${projectId}`;
    const previousMutation = projectMutationGates.get(mutationKey) ?? Promise.resolve();
    let releaseMutation = (): void => undefined;
    const currentMutation = new Promise<void>((resolveMutation) => {
      releaseMutation = resolveMutation;
    });
    projectMutationGates.set(mutationKey, currentMutation);
    await previousMutation;
    try {
      return await operation();
    } finally {
      releaseMutation();
      if (projectMutationGates.get(mutationKey) === currentMutation) {
        projectMutationGates.delete(mutationKey);
      }
    }
  }
}

function assertOpaqueIdForMutation(projectId: string): void {
  if (!isOpaqueId(projectId)) {
    throw new ProjectStoreError('Invalid project id.');
  }
}
