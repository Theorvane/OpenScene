import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ execute: vi.fn(), spawn: vi.fn(), access: vi.fn(), discover: vi.fn(), track: vi.fn(), captions: vi.fn() }));
vi.mock('node:child_process', () => ({ spawn: mocks.spawn, execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: mocks.execute }) }));
vi.mock('node:fs/promises', () => ({ access: mocks.access }));
vi.mock('../src/main/ffmpegCaptionReadiness', () => ({ FFMPEG_CONFIGURED_CAPTION_UNAVAILABLE: 'Update VIDEO_TOOL_FFMPEG_PATH.', FFMPEG_CAPTION_UNAVAILABLE: 'Caption rendering is unavailable.', supportsCaptionRendering: mocks.captions }));
vi.mock('../src/main/ffmpegDiscovery', () => ({ discoverFfmpeg: mocks.discover }));
vi.mock('../src/main/localProcesses', () => ({ localProcesses: { assertAvailable: vi.fn(), track: mocks.track } }));
vi.mock('../src/main/windowsProcessTree', () => ({ spawnProcessTree: mocks.spawn }));
import { registerLocalRuntimeInstaller } from '../src/main/localRuntimeInstaller';
import type { IpcMain } from 'electron';
afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });
function setup() {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
  vi.spyOn(process, 'arch', 'get').mockReturnValue('arm64');
  mocks.access.mockResolvedValue(undefined);
  mocks.captions.mockResolvedValue(true);
  mocks.execute.mockImplementation(() => Object.assign(Promise.resolve({}), { child: {} }));
  mocks.spawn.mockImplementation(() => { const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() }); queueMicrotask(() => child.emit('close', 0)); return child; });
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
  expect(mocks.spawn).toHaveBeenCalledWith(expect.stringMatching(/\/brew$/), ['install', 'ffmpeg-full'], expect.any(Object));
  expect(mocks.discover).toHaveBeenCalledTimes(2);
});
it('runs the managed Whisper installer on macOS without the Windows x64 restriction', async () => {
  const { invoke } = setup();
  vi.spyOn(process, 'arch', 'get').mockReturnValue('arm64');
  expect(await invoke('whisper')).toMatchObject({ ok: true });
  expect(mocks.spawn).toHaveBeenCalledWith('/bin/bash', [join('/resources', 'scripts', 'install-transcription-runtime.sh'), '/opt/homebrew/bin/brew', '/userdata'], expect.any(Object));
});
it('reports missing Homebrew without launching an installer', async () => {
  const { invoke } = setup();
  mocks.discover.mockResolvedValue({ kind: 'unavailable' });
  mocks.access.mockRejectedValue(new Error('ENOENT'));
  expect(await invoke('ffmpeg')).toMatchObject({ ok: false });
  expect(mocks.spawn).not.toHaveBeenCalled();
});

it.each(['x64', 'arm64'] as const)('installs a managed Linux Whisper runtime for %s', async arch => {
  const { invoke } = setup();
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
  vi.spyOn(process, 'arch', 'get').mockReturnValue(arch);
  expect(await invoke('whisper')).toMatchObject({ ok: true });
  expect(mocks.spawn).toHaveBeenCalledWith('/bin/bash', [expect.stringContaining('install-transcription-runtime-linux.sh'), arch, '/userdata'], expect.any(Object));
});
it('installs Linux FFmpeg through a graphical system authorization request', async () => {
  const { invoke } = setup();
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
  mocks.discover.mockResolvedValueOnce({ kind: 'unavailable' }).mockResolvedValue({ kind: 'system' });
  expect(await invoke('ffmpeg')).toMatchObject({ ok: true });
  expect(mocks.spawn).toHaveBeenCalledWith('/usr/bin/pkexec', ['--disable-internal-agent', '/usr/bin/apt-get', 'install', '-y', 'ffmpeg'], expect.any(Object));
});

it('does not start a Linux installer when Whisper is already ready', async () => {
  const handle = vi.fn();
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
  registerLocalRuntimeInstaller({ handle } as unknown as IpcMain, '/resources', '/userdata', async () => ({ ready: true }));
  const frame = {};
  expect(await handle.mock.calls[0]![1]({ senderFrame: frame, sender: { mainFrame: frame } }, 'whisper')).toMatchObject({ ok: true });
  expect(mocks.spawn).not.toHaveBeenCalled();
});
it('reports unavailable Linux authorization without launching a process', async () => {
  const { invoke } = setup();
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
  mocks.discover.mockResolvedValue({ kind: 'unavailable' });
  mocks.access.mockImplementation((path: string) => path === '/usr/bin/pkexec' ? Promise.reject(new Error('ENOENT')) : Promise.resolve());
  expect(await invoke('ffmpeg')).toMatchObject({ ok: false, error: { message: expect.stringContaining('polkit') } });
  expect(mocks.spawn).not.toHaveBeenCalled();
});

it.each(['ffmpeg', 'whisper'] as const)('preserves the Windows %s installation route', async runtime => {
  const { invoke } = setup();
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
  vi.spyOn(process, 'arch', 'get').mockReturnValue('x64');
  vi.stubEnv('LOCALAPPDATA', tmpdir());
  vi.stubEnv('SystemRoot', tmpdir());
  mocks.discover.mockResolvedValueOnce({ kind: 'unavailable' }).mockResolvedValue({ kind: 'system' });
  expect(await invoke(runtime)).toMatchObject({ ok: true });
  expect(mocks.execute).not.toHaveBeenCalled();
  expect(mocks.spawn).toHaveBeenCalledWith(expect.stringMatching(runtime === 'ffmpeg' ? /winget.exe$/ : /powershell.exe$/), expect.any(Array), expect.objectContaining({ stdio: ['pipe', 'pipe', 'pipe'] }));
});

it('returns a timeout even if a privileged installer does not close', async () => {
  const { invoke } = setup();
  vi.useFakeTimers();
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
  mocks.discover.mockResolvedValue({ kind: 'unavailable' });
  mocks.spawn.mockImplementation(() => new EventEmitter());
  const result = invoke('ffmpeg');
  await vi.advanceTimersByTimeAsync(1);
  await vi.advanceTimersByTimeAsync(20 * 60_000);
  expect(await result).toMatchObject({ ok: false, error: { message: expect.stringContaining('timed out') } });
});

it('does not install packages when an incompatible explicit FFmpeg override must be changed', async () => {
  const { invoke } = setup();
  mocks.discover.mockResolvedValue({ kind: 'configured', executablePath: '/configured/ffmpeg' });
  mocks.captions.mockResolvedValue(false);
  expect(await invoke('ffmpeg')).toMatchObject({ ok: false, error: { message: expect.stringContaining('VIDEO_TOOL_FFMPEG_PATH') } });
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(mocks.execute).not.toHaveBeenCalled();
});
it('replaces a present but caption-incapable macOS runtime with ffmpeg-full', async () => {
  const { invoke } = setup();
  mocks.discover.mockResolvedValue({ kind: 'system', executablePath: '/ffmpeg' });
  mocks.captions.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect(await invoke('ffmpeg')).toMatchObject({ ok: true });
  expect(mocks.spawn).toHaveBeenCalledWith(expect.stringMatching(/brew$/), ['install', 'ffmpeg-full'], expect.any(Object));
});
