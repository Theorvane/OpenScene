import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import type { IpcMain } from 'electron';
import { IPC_CHANNELS } from '../shared/ipc';
import { discoverFfmpeg } from './ffmpegDiscovery';
import { fail, ok } from './ipcResponses';
import { FFMPEG_CONFIGURED_CAPTION_UNAVAILABLE, FFMPEG_CAPTION_UNAVAILABLE, supportsCaptionRendering } from './ffmpegCaptionReadiness';
import { localProcesses } from './localProcesses';
import { spawnProcessTree } from './windowsProcessTree';

const installOptions = { windowsHide: true, timeout: 20 * 60_000, maxBuffer: 2 * 1024 * 1024 };

export async function executeInstaller(executable: string, args: string[]): Promise<void> {
  localProcesses.assertAvailable();
  if (process.platform === 'win32') {
    const child = spawnProcessTree(executable, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    localProcesses.track(child, true);
    child.stdin.end();
    await new Promise<void>((resolve, reject) => {
      let bytes = 0;
      let diagnostic = '';
      let failure: Error | undefined;
      const stop = (message: string): void => {
        failure ??= new Error(message);
        void localProcesses.terminate(child);
      };
      const timer = setTimeout(() => stop('Windows runtime installation timed out.'), installOptions.timeout);
      const output = (chunk: Buffer): void => {
        bytes += chunk.length;
        diagnostic = (diagnostic + chunk.toString('utf8')).slice(-4096);
        if (bytes > installOptions.maxBuffer) stop('Windows installer output exceeded the supported size.');
      };
      child.stdout.on('data', output); child.stderr.on('data', output);
      child.stdin.on('error', () => { /* Process exit reports startup failure. */ });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => {
        clearTimeout(timer);
        if (failure) reject(failure);
        else if (code === 0) resolve();
        else reject(new Error(`Windows runtime installer failed (${code}): ${diagnostic}`));
      });
    });
    return;
  }
  const child = spawn(executable, args, { detached: true, stdio: 'ignore' });
  localProcesses.track(child, true);
  const killGroup = () => {
    if (child.pid !== undefined) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Group already exited. */ }
    }
  };
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      timeout = setTimeout(() => {
        killGroup();
        reject(new Error('Runtime installation timed out. A system package installation may still be running; wait for it to finish before trying again.'));
      }, installOptions.timeout);
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve() : reject(new Error(process.platform === 'linux' ? 'Linux runtime installation failed. Check your network, system packages and authorization, then try again.' : 'macOS runtime installation failed. Check Homebrew and your network connection, then try again.')));
    });
  } finally {
    clearTimeout(timeout);
    killGroup();
  }
}

export function registerLocalRuntimeInstaller(
  ipcMain: IpcMain,
  resourceDirectory: string,
  userDataDirectory: string,
  whisperStatus: () => Promise<{ ready: boolean; reason?: string }>
): void {
  const ffmpegReady = async (): Promise<boolean> => {
    const runtime = await discoverFfmpeg();
    if (runtime.kind === 'unavailable') return false;
    const ready = await supportsCaptionRendering(runtime.executablePath);
    if (!ready && runtime.kind === 'configured') throw new Error(FFMPEG_CONFIGURED_CAPTION_UNAVAILABLE);
    return ready;
  };
  const verifyFfmpeg = async (): Promise<void> => {
    if (!await ffmpegReady()) throw new Error(FFMPEG_CAPTION_UNAVAILABLE);
  };
  let installing = false;
  ipcMain.handle(IPC_CHANNELS.installLocalRuntime, async (event, runtime: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || (runtime !== 'ffmpeg' && runtime !== 'whisper')) {
      return fail('INVALID_INPUT', 'Invalid runtime installation request.');
    }
    if (process.platform !== 'win32' && process.platform !== 'darwin' && process.platform !== 'linux') return fail('INVALID_INPUT', 'In-app installation is available on Windows, macOS and Linux.');
    if (process.platform === 'win32' && runtime === 'whisper' && process.arch !== 'x64') return fail('INVALID_INPUT', 'This Whisper.cpp installer requires Windows x64.');
    if (installing) return fail('INVALID_INPUT', 'An installation is already running.');
    installing = true;
    try {
      if (process.platform === 'linux') {
        if (runtime === 'ffmpeg') {
          if (await ffmpegReady()) return ok(true);
          const managers: readonly [string, string[]][] = [
            ['/usr/bin/apt-get', ['install', '-y', 'ffmpeg']],
            ['/usr/bin/dnf', ['install', '-y', 'ffmpeg-free']],
            ['/usr/bin/pacman', ['-S', '--needed', '--noconfirm', 'ffmpeg']],
            ['/usr/bin/zypper', ['--non-interactive', 'install', 'ffmpeg']]
          ];
          let manager: (typeof managers)[number] | undefined;
          for (const entry of managers) {
            if (await access(entry[0], constants.X_OK).then(() => true, () => false)) { manager = entry; break; }
          }
          if (!manager) throw new Error('Install FFmpeg using your Linux distribution package manager, then check again.');
          if (!await access('/usr/bin/pkexec', constants.X_OK).then(() => true, () => false)) throw new Error('Linux installation requires a desktop polkit authentication agent. Install FFmpeg using your system package manager, then check again.');
          await executeInstaller('/usr/bin/pkexec', ['--disable-internal-agent', manager[0], ...manager[1]]);
          await verifyFfmpeg();
        } else {
          if ((await whisperStatus()).ready) return ok(true);
          if (process.arch !== 'x64' && process.arch !== 'arm64') throw new Error('The Linux Whisper.cpp installer supports x64 and arm64.');
          await executeInstaller('/bin/bash', [join(resourceDirectory, 'scripts', 'install-transcription-runtime-linux.sh'), process.arch, userDataDirectory]);
          const status = await whisperStatus();
          if (!status.ready) throw new Error(status.reason ?? 'Whisper.cpp was installed but failed its readiness check.');
        }
      } else if (process.platform === 'darwin') {
        if (runtime === 'ffmpeg' ? await ffmpegReady() : (await whisperStatus()).ready) return ok(true);
        const candidates = process.arch === 'arm64' ? ['/opt/homebrew/bin/brew', '/usr/local/bin/brew'] : ['/usr/local/bin/brew', '/opt/homebrew/bin/brew'];
        let brew: string | undefined;
        for (const candidate of candidates) {
          if (await access(candidate, constants.X_OK).then(() => true, () => false)) { brew = candidate; break; }
        }
        if (!brew) throw new Error('Install Homebrew first, then try in-app installation again.');
        if (runtime === 'ffmpeg') {
          await executeInstaller(brew, ['install', 'ffmpeg-full']);
          await verifyFfmpeg();
        } else {
          await executeInstaller('/bin/bash', [join(resourceDirectory, 'scripts', 'install-transcription-runtime.sh'), brew, userDataDirectory]);
          const status = await whisperStatus();
          if (!status.ready) throw new Error(status.reason ?? 'Whisper.cpp was installed but failed its readiness check.');
        }
      } else if (runtime === 'ffmpeg') {
        const appData = process.env.LOCALAPPDATA;
        if (!appData || !isAbsolute(appData)) throw new Error('Windows App Installer (WinGet) is unavailable.');
        const winget = join(appData, 'Microsoft', 'WindowsApps', 'winget.exe');
        if (await ffmpegReady()) return ok(true);
        await executeInstaller(winget, ['install', '--id', 'Gyan.FFmpeg', '--exact', '--source', 'winget',
          '--scope', 'user', '--no-upgrade', '--disable-interactivity', '--accept-source-agreements',
          '--accept-package-agreements']);
        await verifyFfmpeg();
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
        ? (process.platform === 'linux' ? 'Linux runtime installation failed. Check your network, system packages and authorization, then try again.' : process.platform === 'darwin' ? 'macOS runtime installation failed. Check Homebrew and your network connection, then try again.' : runtime === 'ffmpeg' ? 'WinGet could not install FFmpeg. Check Windows App Installer and try again.'
          : 'Whisper.cpp installation failed. Check your network connection and try again.')
        : failure.message);
    } finally {
      installing = false;
    }
  });
}
