import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { LocalProcessRegistry } from '../src/main/localProcesses';

it('stops only tracked workers, waits for close, and blocks new workers during shutdown', async () => {
  const registry = new LocalProcessRegistry();
  const spawnWorker = () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000); setTimeout(()=>process.exit(),8000)'], { windowsHide: true });
  const owned = registry.launch(spawnWorker);
  const other = spawnWorker();
  const otherClosed = once(other, 'close');
  try {
    await Promise.all([once(owned, 'spawn'), once(other, 'spawn')]);
    const closed = once(owned, 'close');
    const shutdown = registry.shutdown();
    expect(registry.shutdown()).toBe(shutdown);
    const launch = vi.fn(spawnWorker);
    expect(() => registry.launch(launch)).toThrow('shutting down');
    expect(launch).not.toHaveBeenCalled();
    await shutdown;
    const [code, signal] = await closed;
    expect(code !== null || signal !== null).toBe(true);
    expect(other.exitCode).toBeNull();
    expect(other.signalCode).toBeNull();
  } finally {
    owned.kill();
    other.kill();
    await otherClosed;
  }
});

it.skipIf(process.platform === 'win32')('kills a detached installer process group on shutdown', async () => {
  const registry = new LocalProcessRegistry();
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000); setTimeout(()=>process.exit(),8000)'], { detached: true, stdio: 'ignore' });
  registry.track(child, true);
  await once(child, 'spawn');
  const closed = once(child, 'close');
  await registry.shutdown();
  expect((await closed)[1]).toBe('SIGKILL');
  expect(() => process.kill(-child.pid!, 0)).toThrow();
});

// Windows taskkill cannot address a tree after its parent PID has exited.
// This regression verifies the detached POSIX group path on macOS and Linux.
for (const reason of ['cancellation', 'timeout', 'shutdown'] as const) {
  it.skipIf(process.platform === 'win32')(`cleans descendants after the leader exits during ${reason}`, async () => {
    const registry = new LocalProcessRegistry();
    const script = `const { spawn } = require('node:child_process');
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000); setTimeout(()=>process.exit(),8000)'], { stdio: ['ignore', 1, 2] });
      child.once('spawn', () => { process.stdout.write(String(child.pid) + '\\n'); process.exit(0); });`;
    const parent = registry.launch(() => spawn(process.execPath, ['-e', script], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] }), true);
    const closed = once(parent, 'close');
    let descendant = 0;
    parent.stdout!.on('data', chunk => { descendant = Number(String(chunk).trim()); });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await once(parent, 'exit');
      expect(descendant).toBeGreaterThan(0);
      expect(parent.exitCode).toBe(0);
      const termination = reason === 'shutdown' ? registry.shutdown() : registry.terminate(parent);
      await Promise.race([termination, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('descendant cleanup timed out')), 2000); })]);
      await closed;
      // Pipes held by the descendant closed; the parent exiting alone cannot do this.
      expect(parent.stdout!.destroyed).toBe(true);
      expect(parent.stderr!.destroyed).toBe(true);
    } finally {
      clearTimeout(timer);
      // The detached group is retained while these inherited pipes are open.
      // Do not recover or kill a descendant by a potentially reused numeric PID.
      if (!parent.stdout!.destroyed) { try { process.kill(-parent.pid!, 'SIGKILL'); } catch {} }
      await closed;
    }
  });
}
