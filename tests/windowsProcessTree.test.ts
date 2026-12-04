import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalProcessRegistry } from '../src/main/localProcesses';
import { spawnProcessTree, windowsSupervisorPath } from '../src/main/windowsProcessTree';

const bounded = <T>(promise: Promise<T>, ms = 5000): Promise<T> => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('owned process did not settle')), ms);
  promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
});

describe.skipIf(process.platform !== 'win32')('native Windows Job ownership', () => {
  it('forwards stdin, Unicode argv, stdout, stderr and exit status', async () => {
    const child = spawnProcessTree(process.execPath, ['-e', 'process.stdin.on("data", b => { process.stdout.write(JSON.stringify([b.toString(), ...process.argv.slice(1)])); process.stderr.write("diagnostic"); }); process.stdin.on("end", () => process.exit(37));', '한글 spaces', 'quote"slash\\'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', b => { out += b; }); child.stderr.on('data', b => { err += b; });
    const closed = once(child, 'close');
    try {
      child.stdin.end('input');
      expect((await bounded(closed))[0]).toBe(37);
      expect(JSON.parse(out)).toEqual(['input', '한글 spaces', 'quote"slash\\']);
      expect(err).toBe('diagnostic');
    } finally { child.kill(); await bounded(closed); }
  });

  for (const reason of ['cancellation', 'timeout', 'shutdown', 'leader-exit', 'owner-pipe'] as const) {
    it(`owns immediately spawned descendants through ${reason}`, async () => {
      const directory = await mkdtemp(join(tmpdir(), 'openscene-job-test-'));
      const heartbeat = join(directory, 'heartbeat');
      // Each inert fixture also has a hard lifetime in case the assertion fails.
      const leaf = `const fs=require('fs'); setInterval(()=>fs.writeFileSync(${JSON.stringify(heartbeat)},String(Date.now())),20); setTimeout(()=>process.exit(),6000);`;
      const script = `const {spawn}=require('child_process'); const fs=require('fs'); const leaf=spawn(process.execPath,['-e',${JSON.stringify(leaf)}],{stdio:['ignore',1,2]}); leaf.once('spawn',()=>{const poll=setInterval(()=>{if(fs.existsSync(${JSON.stringify(heartbeat)})){clearInterval(poll); console.log('ready'); ${reason === 'leader-exit' ? 'setTimeout(()=>process.exit(0),30);' : ''}}},10);}); setTimeout(()=>process.exit(),6000);`;
      const registry = new LocalProcessRegistry();
      const child = registry.launch(() => spawnProcessTree(process.execPath, ['-e', script], { stdio: ['pipe', 'pipe', 'pipe'] }), true);
      const closed = once(child, 'close');
      // This unrelated sentinel must survive tree cancellation.
      const sentinel = spawn(process.execPath, ['-e', 'setTimeout(()=>process.exit(),7000)']);
      const sentinelClosed = once(sentinel, 'close');
      try {
        await bounded(once(child.stdout, 'data'));
        if (reason === 'shutdown') await bounded(registry.shutdown());
        else if (reason === 'timeout') await bounded(new Promise<void>((resolve, reject) => { setTimeout(() => { registry.terminate(child).then(resolve, reject); }, 50); }));
        else if (reason === 'cancellation') await bounded(registry.terminate(child));
        else if (reason === 'owner-pipe') child.stdio[3]?.destroy();
        await bounded(closed);
        expect(child.stdout.destroyed).toBe(true);
        expect(child.stderr.destroyed).toBe(true);
        const before = await readFile(heartbeat, 'utf8').catch(() => '');
        expect(before).not.toBe('');
        await new Promise(resolve => setTimeout(resolve, 100));
        expect(await readFile(heartbeat, 'utf8').catch(() => '')).toBe(before);
        expect(sentinel.exitCode).toBeNull();
      } finally {
        child.kill(); sentinel.kill();
        await bounded(Promise.all([closed, sentinelClosed]));
        await rm(directory, { recursive: true, force: true });
      }
    }, 12000);
  }

  it('fails startup without launching a target when its executable is missing', async () => {
    const child = spawnProcessTree('openscene-nonexistent-fixture.exe', [], { stdio: ['pipe', 'pipe', 'pipe'] });
    child.stderr.resume(); child.stdout.resume();
    const closed = once(child, 'close');
    try { expect((await bounded(closed))[0]).not.toBe(0); }
    finally { child.kill(); await bounded(closed); }
  });

  it('fails closed before target execution when an enclosing job forbids another process', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'openscene-job-failure-'));
    const marker = join(directory, 'must-not-exist');
    const host = join(process.cwd(), '.native/windows-supervisor-tests', process.arch, 'job-test-host.exe');
    const child = spawn(host, [windowsSupervisorPath(), process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)},'unowned')`], { stdio: ['pipe', 'pipe', 'pipe', 'pipe'], windowsHide: true });
    let diagnostic = ''; child.stderr.on('data', b => { diagnostic += b; }); child.stdout.resume();
    const closed = once(child, 'close');
    try {
      expect((await bounded(closed))[0]).toBe(125);
      expect(diagnostic).toMatch(/job ownership|owned target startup/);
      expect(await readFile(marker, 'utf8').catch(() => null)).toBeNull();
    } finally { child.kill(); await bounded(closed); await rm(directory, { recursive: true, force: true }); }
  });
});
