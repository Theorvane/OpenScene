import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, readdir, realpath, open, unlink } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type { IpcMain } from 'electron';
import { IPC_CHANNELS } from '../shared/ipc';
import { fail, ok } from './ipcResponses';
import { isOpaqueId } from './projectStoreSupport';
import { parseWhisperSrt } from './whisperCppAdapter';
import { assertSubtitleDirectories, MAX_SUBTITLE_BYTES, openSubtitle, readBoundedSubtitle, subtitleDirectory, subtitleLeaf, type SubtitleDirectory } from './subtitlePathBoundary';

export function registerProjectSubtitleFiles(
  ipc: IpcMain, root: string, resolveProjectDirectory: (projectId: string) => Promise<string>,
  projectExists: (projectId: string) => Promise<boolean>, reveal: (filePath: string) => void,
  notify: (projectId: string) => void, selectSubtitle?: () => Promise<string | undefined>
) {
  const validProject = (id: unknown): id is string => typeof id === 'string' && isOpaqueId(id);
  const validFileId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9-]{36}-[^\\/:]+\.srt$/iu.test(id);
  const folders = async (projectId: string, create = false): Promise<SubtitleDirectory[][]> => {
    if (!validProject(projectId) || !await projectExists(projectId)) throw new Error('Invalid project.');
    const project = await subtitleDirectory(await resolveProjectDirectory(projectId));
    if (!project) throw new Error('Project directory was not found.');
    const path = join(project.path, 'subtitles');
    let primary = await subtitleDirectory(path, project);
    if (!primary && create) {
      await assertSubtitleDirectories([project]);
      await mkdir(path).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
      primary = await subtitleDirectory(path, project);
      if (!primary) throw new Error('Subtitle directory was not created.');
    }
    const result = primary ? [[project, primary]] : [];
    if (create) return result;
    const legacyRoot = await subtitleDirectory(root);
    if (legacyRoot) {
      const legacy = await subtitleDirectory(join(legacyRoot.path, projectId), legacyRoot);
      if (legacy) result.push([legacyRoot, legacy]);
    }
    return result;
  };
  const findFile = async (projectId: string, id: string) => {
    for (const directories of await folders(projectId)) {
      const path = join(directories.at(-1)!.path, id);
      try { await subtitleLeaf(path, directories); return { path, directories }; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    throw new Error('Subtitle file was not found.');
  };
  const addFile = async (projectId: string, name: string, content: string | Buffer): Promise<string> => {
    if (Buffer.byteLength(content) > MAX_SUBTITLE_BYTES) throw new Error('Subtitle files must be at most 16 MiB.');
    const directories = (await folders(projectId, true))[0]!;
    const fileName = basename(name).replace(/\.srt$/iu, '').replace(/[\\/:]/gu, '-').slice(0, 120) || 'subtitles';
    const id = `${randomUUID()}-${fileName}.srt`;
    const path = join(directories.at(-1)!.path, id);
    await assertSubtitleDirectories(directories);
    const file = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      const stats = await file.stat(); const leaf = await subtitleLeaf(path, directories);
      if (stats.dev !== leaf.dev || stats.ino !== leaf.ino) throw new Error('Subtitle destination changed.');
      await file.writeFile(content); await file.sync();
      await assertSubtitleDirectories(directories);
      const saved = await subtitleLeaf(path, directories);
      if (stats.dev !== saved.dev || stats.ino !== saved.ino) throw new Error('Subtitle destination changed.');
    } finally { await file.close(); }
    notify(projectId); return id;
  };

  ipc.handle(IPC_CHANNELS.projectSubtitlesList, async (event, projectId: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !validProject(projectId)) return fail('INVALID_INPUT', 'Invalid project.');
    try {
      const ids = new Set<string>();
      for (const directories of await folders(projectId)) {
        await assertSubtitleDirectories(directories);
        const entries = await readdir(directories.at(-1)!.path, { withFileTypes: true });
        await assertSubtitleDirectories(directories);
        for (const entry of entries) if (entry.isFile() && validFileId(entry.name)) {
          await subtitleLeaf(join(directories.at(-1)!.path, entry.name), directories);
          ids.add(entry.name);
        }
      }
      return ok(Array.from(ids, id => ({ id, name: id.slice(37) })));
    } catch { return fail('INVALID_INPUT', 'Could not load contained project subtitles.'); }
  });

  ipc.handle(IPC_CHANNELS.projectSubtitleReveal, async (event, projectId: unknown, id: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !validProject(projectId) || !validFileId(id)) return fail('INVALID_INPUT', 'Invalid subtitle file.');
    try {
      const { path, directories } = await findFile(projectId, id);
      const file = await openSubtitle(path, directories);
      try { await subtitleLeaf(path, directories); reveal(path); }
      finally { await file.close(); }
      return ok(true);
    } catch { return fail('ASSET_NOT_FOUND', 'Contained subtitle file was not found.'); }
  });

  ipc.handle(IPC_CHANNELS.projectSubtitleImport, async (event, projectId: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !validProject(projectId)) return fail('INVALID_INPUT', 'Invalid project.');
    try {
      const path = await selectSubtitle?.(); if (!path) return ok(false);
      const stats = await lstat(path);
      if (extname(path).toLowerCase() !== '.srt' || stats.isSymbolicLink() || !stats.isFile() || stats.size > MAX_SUBTITLE_BYTES) return fail('INVALID_INPUT', 'Select an SRT file of at most 16 MiB.');
      const canonical = await realpath(path);
      const file = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      let bytes: Buffer;
      try {
        const opened = await file.stat();
        if (!opened.isFile() || opened.dev !== stats.dev || opened.ino !== stats.ino) throw new Error('Selected subtitle changed.');
        bytes = await readBoundedSubtitle(file);
      } finally { await file.close(); }
      await addFile(projectId, basename(path), bytes); return ok(true);
    } catch { return fail('INVALID_INPUT', 'Could not import this SRT subtitle file.'); }
  });

  ipc.handle(IPC_CHANNELS.projectSubtitleRead, async (event, projectId: unknown, id: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !validProject(projectId) || !validFileId(id)) return fail('INVALID_INPUT', 'Invalid subtitle file.');
    try {
      const { path, directories } = await findFile(projectId, id);
      const file = await openSubtitle(path, directories);
      let bytes: Buffer;
      try { bytes = await readBoundedSubtitle(file); await assertSubtitleDirectories(directories); }
      finally { await file.close(); }
      const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
      return ok(parseWhisperSrt(new TextDecoder(encoding, { fatal: true }).decode(bytes), { allowOverlap: true }));
    } catch { return fail('INVALID_INPUT', 'Could not read contained SRT timestamps or text.'); }
  });

  ipc.handle(IPC_CHANNELS.projectSubtitleRemove, async (event, projectId: unknown, id: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !validProject(projectId) || !validFileId(id)) return fail('INVALID_INPUT', 'Invalid subtitle file.');
    try {
      const { path, directories } = await findFile(projectId, id);
      const file = await openSubtitle(path, directories);
      try {
        const checked = await subtitleLeaf(path, directories); const opened = await file.stat();
        if (checked.dev !== opened.dev || checked.ino !== opened.ino) throw new Error('Subtitle changed.');
        await assertSubtitleDirectories(directories);
        // Node lacks portable handle-relative unlink. Observed replacement is
        // rejected; a malicious same-user rename after this check is not atomic.
        await unlink(path);
      } finally { await file.close(); }
      notify(projectId); return ok(true);
    } catch { return fail('ASSET_NOT_FOUND', 'Contained subtitle file was not found.'); }
  });
  return (projectId: string, name: string, content: string): Promise<string> => addFile(projectId, name, content);
}
