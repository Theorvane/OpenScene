import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { LocalProcessRegistry } from '../src/main/localProcesses';

it('stops only tracked workers, waits for close, and blocks new workers during shutdown', async () => {
  const registry = new LocalProcessRegistry();
  const spawnWorker = () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true });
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
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
  registry.track(child, true);
  await once(child, 'spawn');
  const closed = once(child, 'close');
  await registry.shutdown();
  expect((await closed)[1]).toBe('SIGKILL');
  expect(() => process.kill(-child.pid!, 0)).toThrow();
});
