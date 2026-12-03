import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ execute: vi.fn(), spawn: vi.fn(), access: vi.fn(), discover: vi.fn(), track: vi.fn() }));
vi.mock('node:child_process', () => ({ spawn: mocks.spawn, execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: mocks.execute }) }));
vi.mock('node:fs/promises', () => ({ access: mocks.access }));
vi.mock('../src/main/ffmpegDiscovery', () => ({ discoverFfmpeg: mocks.discover }));
vi.mock('../src/main/localProcesses', () => ({ localProcesses: { assertAvailable: vi.fn(), track: mocks.track } }));
import { registerLocalRuntimeInstaller } from '../src/main/localRuntimeInstaller';
import type { IpcMain } from 'electron';
afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); });
function setup() {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
  mocks.access.mockResolvedValue(undefined);
  mocks.execute.mockImplementation(() => Object.assign(Promise.resolve({}), { child: {} }));
  mocks.spawn.mockImplementation(() => { const child = new EventEmitter(); queueMicrotask(() => child.emit('close', 0)); return child; });
  const handle = vi.fn();
  const status = vi.fn().mockResolvedValueOnce({ ready: false }).mockResolvedValue({ ready: true });
  registerLocalRuntimeInstaller({ handle } as unknown as IpcMain, '/resources', '/userdata', status);
  const frame = {};
  return { invoke: (runtime: string) => handle.mock.calls[0]![1]({ senderFrame: frame, sender: { mainFrame: frame } }, runtime) };
}
it('installs FFmpeg through Homebrew and checks discovery again', async () => {
  const { invoke } = setup();
  mocks.discover.mockResolvedValueOnce({ kind: 'unavailable' }).mockResolvedValue({ kind: 'system' });
  expect(await invoke('ffmpeg')).toMatchObject({ ok: true });
  expect(mocks.spawn).toHaveBeenCalledWith(expect.stringMatching(/\/brew$/), ['install', 'ffmpeg'], expect.any(Object));
  expect(mocks.discover).toHaveBeenCalledTimes(2);
});
it('runs the managed Whisper installer on macOS without the Windows x64 restriction', async () => {
  const { invoke } = setup();
  vi.spyOn(process, 'arch', 'get').mockReturnValue('arm64');
  expect(await invoke('whisper')).toMatchObject({ ok: true });
  expect(mocks.spawn).toHaveBeenCalledWith('/bin/bash', ['/resources/scripts/install-transcription-runtime.sh', '/opt/homebrew/bin/brew', '/userdata'], expect.any(Object));
});
it('reports missing Homebrew without launching an installer', async () => {
  const { invoke } = setup();
  mocks.discover.mockResolvedValue({ kind: 'unavailable' });
  mocks.access.mockRejectedValue(new Error('ENOENT'));
  expect(await invoke('ffmpeg')).toMatchObject({ ok: false });
  expect(mocks.spawn).not.toHaveBeenCalled();
});
