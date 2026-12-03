import { execFile, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

type RunningProcess = { readonly child: ChildProcess; readonly closed: Promise<void>; readonly tree: boolean };

/** Tracks only subprocesses launched by this app's local tools. */
export class LocalProcessRegistry {
  private readonly running = new Set<RunningProcess>();
  private readonly terminating = new WeakMap<ChildProcess, Promise<void>>();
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

  launch<T extends ChildProcess>(launch: () => T, tree = false): T {
    this.assertAvailable();
    return this.track(launch(), tree);
  }

  terminate(child: ChildProcess): Promise<void> {
    const previous = this.terminating.get(child);
    if (previous) return previous;
    const entry = [...this.running].find(item => item.child === child);
    if (!entry) return Promise.resolve();
    const { tree } = entry;
    const stopping = (async () => {
      const pid = child.pid;
      if (pid === undefined) return entry.closed;
      // An exited leader may leave descendants holding its pipes open. Its
      // detached POSIX group still belongs to this tracked launch.
      // Windows has no retained tree handle here. Never taskkill an exited
      // PID: it can be reused by an unrelated process. A job supervisor is needed.
      if ((!tree || process.platform === 'win32') && (child.exitCode !== null || child.signalCode !== null)) return entry.closed;
      if (tree && process.platform === 'win32') {
        const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
        await new Promise<void>(resolve => {
          execFile(join(systemRoot, 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'],
            { windowsHide: true, timeout: 5000 }, () => resolve());
        });
      } else if (tree) {
        // POSIX tree workers launch detached in their own process group.
        try { process.kill(-pid, 'SIGKILL'); } catch { /* The process group may already have exited. */ }
      }
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await entry.closed;
    })();
    this.terminating.set(child, stopping);
    return stopping;
  }

  shutdown(): Promise<void> {
    this.stopping = true;
    this.shutdownTask ??= Promise.all([...this.running].map(({ child }) => this.terminate(child))).then(() => undefined);
    return this.shutdownTask;
  }
}

export const localProcesses = new LocalProcessRegistry();
