import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import type { ProjectStore, ProjectEditAssetCopy } from './projectStore';
import type { ProjectAssetImport } from '../shared/projectEditBatch';
import { areSavedProjectVersionsRelated } from './projectEditFamily';
import { supportedAssetExtension } from './assetLibrarySupport';

export async function prepareProjectAssetImports(projects: ProjectStore, targetProjectId: string, imports: readonly ProjectAssetImport[], signal?: AbortSignal) {
  const copies: ProjectEditAssetCopy[] = [];
  const aliases = new Map<string, string>();
  const target = await projects.open(targetProjectId);
  if (!target) throw new Error('Open an existing target edit.');
  for (const entry of imports) {
    signal?.throwIfAborted();
    if (aliases.has(entry.as) || target.assets.some(asset => asset.id === entry.as)) throw new Error('Use unique import aliases that do not replace existing asset IDs.');
    if (!await areSavedProjectVersionsRelated(projects, targetProjectId, entry.sourceProjectId)) throw new Error('Import media only from a verified edit in this project.');
    const source = await projects.open(entry.sourceProjectId);
    const asset = source?.assets.find(asset => asset.id === entry.assetId);
    if (!asset) throw new Error('Choose an existing media asset from the source edit.');
    const extension = supportedAssetExtension(extname(asset.projectRelativePath).toLowerCase(), asset.kind, asset.mimeType);
    if (!extension) throw new Error('This saved media format cannot be imported.');
    const id = randomUUID();
    const { resultOrigin: _origin, ...metadata } = asset;
    copies.push({ asset: { ...metadata, id, projectRelativePath: `assets/${id}/original${extension}` }, sourceProjectId: source!.id, sourceAssetId: asset.id });
    aliases.set(entry.as, id);
  }
  return { copies, aliases };
}

/** Only asset operands are aliases; clip/track IDs and text are never rewritten. */
export function resolveImportedAssetAliases(operations: readonly Record<string, unknown>[], aliases: ReadonlyMap<string, string>): readonly Record<string, unknown>[] {
  return operations.map(operation => operation.action === 'clip.add' && typeof operation.assetId === 'string' && aliases.has(operation.assetId)
    ? { ...operation, assetId: aliases.get(operation.assetId)! } : operation);
}
