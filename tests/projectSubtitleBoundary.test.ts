import { resolve, join, sep, dirname } from 'node:path';
import type { IpcMain } from 'electron';
import { beforeEach, expect, it, vi } from 'vitest';
import { IPC_CHANNELS } from '../src/shared/ipc';
import { registerProjectSubtitleFiles } from '../src/main/projectSubtitleFiles';

const state = vi.hoisted(() => ({ linked: '', escaped: '', primaryMissing: false, folderVersion: 1, replaceAtLeaf: false, handleMismatch: false, replaceOnSecondStat: false,
  read: vi.fn(), readHandle: vi.fn(), unlink: vi.fn(), open: vi.fn(), write: vi.fn(), copy: vi.fn(), readdir: vi.fn() }));
const project = resolve('inert-project'); const folder = join(project, 'subtitles');
const legacy = resolve('inert-legacy'); const legacyProject = join(legacy, 'project-1');
const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa-captions.srt';
vi.mock('node:fs/promises', () => {
  const missing = () => Object.assign(new Error('missing fixture'), { code: 'ENOENT' });
  const stats = (path: string) => {
    if (state.primaryMissing && (path === folder || path.startsWith(folder + sep))) throw missing();
    const directory = [project, folder, legacy, legacyProject].includes(path) || project.startsWith(path.endsWith(sep) ? path : path + sep);
    if (!directory && state.replaceAtLeaf) { state.replaceAtLeaf = false; state.folderVersion++; }
    return { dev: 1, ino: path === folder ? state.folderVersion : directory ? 5 : 20, size: 40,
      isDirectory: () => directory && path !== state.linked, isFile: () => !directory && path !== state.linked, isSymbolicLink: () => path === state.linked };
  };
  return {
    lstat: vi.fn(async (path: string) => stats(path)), realpath: vi.fn(async (path: string) => path === state.escaped ? resolve('outside-fixture') : path),
    mkdir: vi.fn(), readdir: state.readdir, readFile: state.read, unlink: state.unlink, writeFile: state.write, copyFile: state.copy,
    open: state.open.mockImplementation(async (path: string) => {
      let statCalls = 0;
      return { stat: async () => {
        if (++statCalls === 2 && state.replaceOnSecondStat) state.folderVersion++;
        return { ...stats(path), ino: state.handleMismatch ? 99 : 20 };
      }, readFile: state.readHandle,
      read: async (buffer: Buffer, offset: number, length: number, position: number) => {
        state.readHandle();
        const bytes = Buffer.from('1\n00:00:00,000 --> 00:00:01,000\nFixture\n');
        return { bytesRead: bytes.copy(buffer, offset, position, Math.min(bytes.length, position + length)) };
      }, writeFile: state.write, close: vi.fn(), sync: vi.fn() };
    })
  };
});
beforeEach(() => {
  vi.clearAllMocks(); Object.assign(state, { linked: '', escaped: '', primaryMissing: false, folderVersion: 1, replaceAtLeaf: false, handleMismatch: false, replaceOnSecondStat: false });
  state.read.mockResolvedValue(Buffer.from('1\n00:00:00,000 --> 00:00:01,000\nFixture\n'));
  state.readHandle.mockImplementation(state.read); state.readdir.mockResolvedValue([]); state.unlink.mockResolvedValue(undefined);
});
function fixture() {
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>(); const reveal = vi.fn();
  const save = registerProjectSubtitleFiles({ handle: (name: string, callback: (...args: unknown[]) => Promise<unknown>) => handlers.set(name, callback) } as unknown as IpcMain,
    legacy, async () => project, async () => true, reveal, vi.fn());
  const frame = {}; const event = { senderFrame: frame, sender: { mainFrame: frame } };
  return { save, reveal, invoke: (channel: string) => handlers.get(channel)!(event, 'project-1', id) };
}
it.each(['project', 'subtitles', 'legacy-root', 'legacy-project'] as const)('rejects a linked %s before content read or deletion', async location => {
  state.linked = { project, subtitles: folder, 'legacy-root': legacy, 'legacy-project': legacyProject }[location];
  state.primaryMissing = location.startsWith('legacy');
  const f = fixture();
  for (const channel of [IPC_CHANNELS.projectSubtitleRead, IPC_CHANNELS.projectSubtitleRemove]) expect(await f.invoke(channel)).toMatchObject({ ok: false });
  expect(state.read).not.toHaveBeenCalled(); expect(state.readHandle).not.toHaveBeenCalled(); expect(state.unlink).not.toHaveBeenCalled();
});
it('rejects canonical parent escape for listing, reveal and writes without accessing the leaf', async () => {
  state.escaped = folder; const f = fixture();
  expect(await f.invoke(IPC_CHANNELS.projectSubtitlesList)).toMatchObject({ ok: false });
  expect(await f.invoke(IPC_CHANNELS.projectSubtitleReveal)).toMatchObject({ ok: false });
  await expect(f.save('project-1', 'captions', 'fixture')).rejects.toThrow();
  expect(state.readdir).not.toHaveBeenCalled(); expect(f.reveal).not.toHaveBeenCalled(); expect(state.write).not.toHaveBeenCalled(); expect(state.copy).not.toHaveBeenCalled();
});
it('rejects a parent identity change before remove or content access', async () => {
  state.replaceAtLeaf = true;
  expect(await fixture().invoke(IPC_CHANNELS.projectSubtitleRemove)).toMatchObject({ ok: false });
  expect(state.unlink).not.toHaveBeenCalled();
});
it('does not read content from a handle whose identity differs from the checked leaf', async () => {
  state.handleMismatch = true;
  expect(await fixture().invoke(IPC_CHANNELS.projectSubtitleRead)).toMatchObject({ ok: false });
  expect(state.readHandle).not.toHaveBeenCalled();
});
it.each([false, true])('reads a stable project/legacy subtitle through its verified handle, legacy=%s', async legacy => {
  state.primaryMissing = legacy;
  expect(await fixture().invoke(IPC_CHANNELS.projectSubtitleRead)).toMatchObject({ ok: true, value: [{ text: 'Fixture' }] });
  expect(state.readHandle).toHaveBeenCalled();
});
it('rejects parent replacement observed on the final handle check before unlink', async () => {
  state.replaceOnSecondStat = true;
  expect(await fixture().invoke(IPC_CHANNELS.projectSubtitleRemove)).toMatchObject({ ok: false });
  expect(state.unlink).not.toHaveBeenCalled();
});

it("rejects a linked ancestor before content access or deletion", async () => {
  state.linked = dirname(project);
  const f = fixture();
  for (const channel of [IPC_CHANNELS.projectSubtitleRead, IPC_CHANNELS.projectSubtitleRemove]) expect(await f.invoke(channel)).toMatchObject({ ok: false });
  expect(state.readHandle).not.toHaveBeenCalled(); expect(state.unlink).not.toHaveBeenCalled();
});
