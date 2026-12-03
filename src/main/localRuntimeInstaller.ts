import { execFile } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import type { IpcMain } from 'electron';
import { IPC_CHANNELS } from '../shared/ipc';
import { discoverFfmpeg } from './ffmpegDiscovery';
import { fail, ok } from './ipcResponses';
import { localProcesses } from './localProcesses';

const execute = promisify(execFile);
const installOptions = { windowsHide: true, timeout: 20 * 60_000, maxBuffer: 2 * 1024 * 1024 };

async function executeInstaller(executable: string, args: string[]): Promise<void> {
  localProcesses.assertAvailable();
  const pending = execute(executable, args, installOptions);
  localProcesses.track(pending.child, true);
  await pending;
}

export function registerLocalRuntimeInstaller(
  ipcMain: IpcMain,
  resourceDirectory: string,
  userDataDirectory: string,
  whisperStatus: () => Promise<{ ready: boolean; reason?: string }>
): void {
  let installing = false;
  ipcMain.handle(IPC_CHANNELS.installLocalRuntime, async (event, runtime: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || (runtime !== 'ffmpeg' && runtime !== 'whisper')) {
      return fail('INVALID_INPUT', 'Invalid runtime installation request.');
    }
    if (process.platform !== 'win32') return fail('INVALID_INPUT', 'In-app installation is currently available on Windows.');
    if (runtime === 'whisper' && process.arch !== 'x64') return fail('INVALID_INPUT', 'This Whisper.cpp installer requires Windows x64.');
    if (installing) return fail('INVALID_INPUT', 'An installation is already running.');
    installing = true;
    try {
      if (runtime === 'ffmpeg') {
        const appData = process.env.LOCALAPPDATA;
        if (!appData || !isAbsolute(appData)) throw new Error('Windows App Installer (WinGet) is unavailable.');
        const winget = join(appData, 'Microsoft', 'WindowsApps', 'winget.exe');
        if ((await discoverFfmpeg()).kind !== 'unavailable') return ok(true);
        await executeInstaller(winget, ['install', '--id', 'Gyan.FFmpeg', '--exact', '--source', 'winget',
          '--scope', 'user', '--no-upgrade', '--disable-interactivity', '--accept-source-agreements',
          '--accept-package-agreements']);
        const status = await discoverFfmpeg();
        if (status.kind === 'unavailable') throw new Error(status.reason);
      } else {
        if ((await whisperStatus()).ready) return ok(true);
        const systemRoot = process.env.SystemRoot;
        if (!systemRoot || !isAbsolute(systemRoot)) throw new Error('Windows PowerShell is unavailable.');
        const powershell = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        await executeInstaller(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
          join(resourceDirectory, 'scripts', 'install-transcription-runtime.ps1'), '-RuntimeParent', userDataDirectory]);
        const status = await whisperStatus();
        if (!status.ready) throw new Error(status.reason ?? 'Whisper.cpp was installed but failed its readiness check.');
      }
      return ok(true);
    } catch (error) {
      const failure = error as Error & { code?: unknown };
      return fail('UNKNOWN_ERROR', typeof failure.code === 'number' || failure.code === 'ENOENT'
        ? (runtime === 'ffmpeg' ? 'WinGet could not install FFmpeg. Check Windows App Installer and try again.'
          : 'Whisper.cpp installation failed. Check your network connection and try again.')
        : failure.message);
    } finally {
      installing = false;
    }
  });
}
