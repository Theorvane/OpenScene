import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type { IpcMain } from 'electron';
import { IPC_CHANNELS } from '../shared/ipc';
import { fail, ok } from './ipcResponses';
import { isOpaqueId } from './projectStoreSupport';
import { parseWhisperSrt } from './whisperCppAdapter';

export function registerProjectSubtitleFiles(
  ipc: IpcMain,
  root: string,
  resolveProjectDirectory: (projectId: string) => Promise<string>,
  projectExists: (projectId: string) => Promise<boolean>,
  reveal: (filePath: string) => void,
  notify: (projectId: string) => void,
  selectSubtitle?: () => Promise<string | undefined>
) {
  const directory = async (projectId: string): Promise<string> => join(await resolveProjectDirectory(projectId), 'subtitles');
  const findFile = async (projectId: string, id: string): Promise<string> => {
    const path = join(await directory(projectId), id);
    try {
      await lstat(path);
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return join(root, projectId, id);
    }
  };
  const validProject = (projectId: unknown): projectId is string => typeof projectId === 'string' && isOpaqueId(projectId);
  const validFileId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9-]{36}-[^\\/:]+\.srt$/iu.test(id);
  const addFile = async (projectId: string, name: string, save: (path: string) => Promise<void>): Promise<string> => {
    if (!validProject(projectId) || !await projectExists(projectId)) throw new Error('Invalid project.');
    const fileName = basename(name).replace(/\.srt$/iu, '').slice(0, 120) || 'subtitles';
    const folder = await directory(projectId);
    await mkdir(folder, { recursive: true });
    if (!(await lstat(folder)).isDirectory()) throw new Error('Invalid subtitles directory.');
    const id = `${randomUUID()}-${fileName}.srt`;
    await save(join(folder, id));
    notify(projectId);
    return id;
  };

  ipc.handle(IPC_CHANNELS.projectSubtitlesList, async (event, projectId: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !validProject(projectId)) return fail('INVALID_INPUT', 'Invalid project.');
    try {
      const entries = await Promise.all([await directory(projectId), join(root, projectId)].map(async folder => {
        try {
          return await readdir(folder, { withFileTypes: true });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
          throw error;
        }
      }));
      const ids = new Set(entries.flat().filter(entry => entry.isFile() && validFileId(entry.name)).map(entry => entry.name));
      return ok(Array.from(ids, id => ({ id, name: id.slice(37) })));
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? ok([]) : fail('UNKNOWN_ERROR', 'Could not load project subtitles.');
    }
  });

  ipc.handle(IPC_CHANNELS.projectSubtitleReveal, async (event, projectId: unknown, id: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !validProject(projectId) || !validFileId(id)) return fail('INVALID_INPUT', 'Invalid subtitle file.');
    try {
      const file = await findFile(projectId, id);
      if (!(await lstat(file)).isFile()) return fail('ASSET_NOT_FOUND', 'Subtitle file was not found.');
      reveal(file);
      return ok(true);
    } catch {
      return fail('ASSET_NOT_FOUND', 'Subtitle file was not found.');
    }
  });

  ipc.handle(IPC_CHANNELS.projectSubtitleImport, async (event, projectId: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !validProject(projectId)) return fail('INVALID_INPUT', 'Invalid project.');
    try {
      const path = await selectSubtitle?.();
      if (!path) return ok(false);
      const stats = await lstat(path);
      if (extname(path).toLowerCase() !== '.srt' || !stats.isFile()) {
        return fail('INVALID_INPUT', 'Select an SRT subtitle file.');
      }
      await addFile(projectId, basename(path), destination => copyFile(path, destination, constants.COPYFILE_EXCL));
      return ok(true);
    } catch {
      return fail('INVALID_INPUT', 'Could not import this SRT subtitle file.');
    }
  });

  ipc.handle(IPC_CHANNELS.projectSubtitleRead, async (event, projectId: unknown, id: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !validProject(projectId) || !validFileId(id)) return fail('INVALID_INPUT', 'Invalid subtitle file.');
    try {
      const path = await findFile(projectId, id);
      if (!(await lstat(path)).isFile()) return fail('ASSET_NOT_FOUND', 'Subtitle file was not found.');
      const bytes = await readFile(path);
      const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
        : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
      return ok(parseWhisperSrt(new TextDecoder(encoding, { fatal: true }).decode(bytes), { allowOverlap: true }));
    } catch {
      return fail('INVALID_INPUT', 'Could not read the SRT timestamps or text.');
    }
  });

  ipc.handle(IPC_CHANNELS.projectSubtitleRemove, async (event, projectId: unknown, id: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !validProject(projectId) || !validFileId(id)) return fail('INVALID_INPUT', 'Invalid subtitle file.');
    try {
      await unlink(await findFile(projectId, id));
      notify(projectId);
      return ok(true);
    } catch {
      return fail('ASSET_NOT_FOUND', 'Subtitle file was not found.');
    }
  });

  return (projectId: string, name: string, content: string): Promise<string> =>
    addFile(projectId, name, path => writeFile(path, content, { flag: 'wx', encoding: 'utf8' }));
}
