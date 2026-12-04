import { constants, type Stats } from 'node:fs';
import { lstat, realpath, open, type FileHandle } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export const MAX_SUBTITLE_BYTES = 16 * 1024 * 1024;
export type SubtitleDirectory = { readonly path: string; readonly dev: number; readonly ino: number; readonly ancestors: readonly { path: string; dev: number; ino: number }[] };
const same = (left: { dev: number; ino: number }, right: { dev: number; ino: number }): boolean => left.dev === right.dev && left.ino === right.ino;
const invalid = (): Error => new Error('Subtitle location changed or is not a contained regular file.');

export async function assertSubtitleDirectories(directories: readonly SubtitleDirectory[]): Promise<void> {
  for (const directory of directories.flatMap(directory => [...directory.ancestors, directory])) {
    const stats = await lstat(directory.path);
    if (stats.isSymbolicLink() || !stats.isDirectory() || !same(stats, directory) || await realpath(directory.path) !== directory.path) throw invalid();
  }
}

export async function subtitleDirectory(path: string, parent?: SubtitleDirectory): Promise<SubtitleDirectory | undefined> {
  if (parent) await assertSubtitleDirectories([parent]);
  let stats: Stats;
  try { stats = await lstat(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  if (stats.isSymbolicLink() || !stats.isDirectory()) throw invalid();
  const ancestors: { path: string; dev: number; ino: number }[] = [];
  for (let ancestor = dirname(resolve(path));;) {
    const entry = await lstat(ancestor);
    if (entry.isSymbolicLink() || !entry.isDirectory() || await realpath(ancestor) !== ancestor) throw invalid();
    ancestors.push({ path: ancestor, dev: entry.dev, ino: entry.ino });
    const next = dirname(ancestor); if (next === ancestor) break; ancestor = next;
  }
  const canonical = await realpath(path);
  if (parent && dirname(canonical) !== parent.path) throw invalid();
  const directory = { path: resolve(canonical), dev: stats.dev, ino: stats.ino, ancestors };
  await assertSubtitleDirectories(parent ? [parent, directory] : [directory]);
  return directory;
}

export async function subtitleLeaf(path: string, directories: readonly SubtitleDirectory[]): Promise<Stats> {
  await assertSubtitleDirectories(directories);
  const stats = await lstat(path);
  if (stats.isSymbolicLink() || !stats.isFile() || stats.size > MAX_SUBTITLE_BYTES || dirname(await realpath(path)) !== directories.at(-1)?.path) throw invalid();
  await assertSubtitleDirectories(directories);
  return stats;
}

export async function openSubtitle(path: string, directories: readonly SubtitleDirectory[]): Promise<FileHandle> {
  const expected = await subtitleLeaf(path, directories);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stats = await file.stat();
    if (!stats.isFile() || stats.size > MAX_SUBTITLE_BYTES || !same(stats, expected)) throw invalid();
    await assertSubtitleDirectories(directories);
    if (!same(await subtitleLeaf(path, directories), stats)) throw invalid();
    return file;
  } catch (error) { await file.close(); throw error; }
}

export async function readBoundedSubtitle(file: FileHandle): Promise<Buffer> {
  const chunks: Buffer[] = []; let total = 0;
  for (;;) {
    const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, MAX_SUBTITLE_BYTES + 1 - total));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, total);
    if (!bytesRead) return Buffer.concat(chunks, total);
    total += bytesRead;
    if (total > MAX_SUBTITLE_BYTES) throw new Error('Subtitle files must be at most 16 MiB.');
    chunks.push(buffer.subarray(0, bytesRead));
  }
}
