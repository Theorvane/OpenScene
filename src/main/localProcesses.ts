import { execFile, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

type RunningProcess = { readonly child: ChildProcess; readonly closed: Promise<void>; readonly tree: boolean };

/** Tracks only subprocesses launched by this app's local tools. */
export class LocalProcessRegistry {
  private readonly running = new Set<RunningProcess>();
  private stopping = false;
  private shutdownTask: Promise<void> | undefined;

  assertAvailable(): void {
    if (this.stopping) throw new Error('OpenScene is shutting down.');
  }

  track<T extends ChildProcess>(child: T, tree = false): T {
    let resolveClosed!: () => void;
    const closed = new Promise<void>(resolve => { resolveClosed = resolve; });
    const process = { child, closed, tree };
    this.running.add(process);
    child.once('close', () => {
      this.running.delete(process);
      resolveClosed();
    });
    return child;
  }

  launch<T extends ChildProcess>(launch: () => T): T {
    this.assertAvailable();
    return this.track(launch());
  }

  shutdown(): Promise<void> {
    this.stopping = true;
    this.shutdownTask ??= Promise.all([...this.running].map(async process => {
      const { child, closed, tree } = process;
      if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return closed;
      if (tree && globalThis.process.platform === 'win32') {
        const systemRoot = globalThis.process.env.SystemRoot ?? 'C:\\Windows';
        await new Promise<void>(resolve => {
          execFile(join(systemRoot, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'],
            { windowsHide: true, timeout: 5000 }, () => resolve());
        });
      }
      // tree=true POSIX children are launched detached in their own process group.
      if (tree && globalThis.process.platform !== 'win32') {
        try { globalThis.process.kill(-child.pid, 'SIGKILL'); } catch { /* Group already exited. */ }
      }
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await closed;
    })).then(() => undefined);
    return this.shutdownTask;
  }
}

export const localProcesses = new LocalProcessRegistry();
