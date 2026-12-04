import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const supervised = new WeakSet<ChildProcess>();
export const isWindowsSupervised = (child: ChildProcess): boolean => supervised.has(child);

export function windowsSupervisorPath(): string {
  if (process.arch !== 'x64' && process.arch !== 'arm64') throw new Error('Windows process ownership requires x64 or ARM64.');
  return process.versions.electron && !process.defaultApp
    ? join(process.resourcesPath, 'native', process.arch, 'openscene-process-supervisor.exe')
    : resolve(__dirname, '../../.native/windows-supervisor', process.arch, 'openscene-process-supervisor.exe');
}

// Preserve spawn's stream overloads for existing callers; this internal seam
// accepts explicit argv/options and never enables a command interpreter.
export const spawnProcessTree = ((command: string, args: readonly string[], options: SpawnOptions) => {
  if (process.platform !== 'win32') return spawn(command, args, options);
  const streams = Array.isArray(options.stdio) ? options.stdio : Array(3).fill(options.stdio ?? 'pipe');
  if (options.shell || streams.length !== 3 || streams.includes('ipc')) throw new Error('Owned Windows launches require three standard streams and no shell or IPC channel.');
  const executable = windowsSupervisorPath();
  if (!existsSync(executable)) throw new Error('Windows process supervisor is missing. Reinstall OpenScene, or run npm run build with Visual Studio C++ Build Tools for source builds.');
  const child = spawn(executable, [command, ...args], { ...options, detached: false, windowsHide: true, stdio: [...streams, 'pipe'] });
  supervised.add(child);
  // Retain the control stream until close; parent death closes its endpoint.
  child.once('close', () => { child.stdio[3]?.destroy(); });
  return child;
}) as typeof spawn;
