import { spawn, spawnSync } from 'node:child_process';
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

const testHost = join(process.cwd(), '.native/windows-supervisor-tests', process.arch, 'job-test-host.exe');

function blockedByLocalApplicationControl(executable: string): boolean {
  const probe = spawnSync(executable, [], { timeout: 5000, windowsHide: true });
  const error = probe.error as NodeJS.ErrnoException | undefined;
  if (error?.code !== 'UNKNOWN' && error?.code !== 'EACCES') return false;
  // libuv can map the native Application Control error to UNKNOWN. Confirm
  // the Windows error code so a missing or broken binary still fails the tests.
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', [
    '$info = New-Object System.Diagnostics.ProcessStartInfo',
    '$info.FileName = $env:OPENSCENE_TEST_NATIVE_EXE',
    '$info.UseShellExecute = $false',
    '$info.CreateNoWindow = $true',
    'try { $child = [System.Diagnostics.Process]::Start($info); $child.WaitForExit() } catch { $_.Exception.GetBaseException().NativeErrorCode }'
  ].join('; ')], {
    env: { ...process.env, OPENSCENE_TEST_NATIVE_EXE: executable },
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true
  });
  return result.status === 0 && result.stdout.trim() === '4551';
}

const isWindows = process.platform === 'win32';
const supervisorBlocked = isWindows && !process.env.CI && blockedByLocalApplicationControl(windowsSupervisorPath());

describe.skipIf(!isWindows || supervisorBlocked)('native Windows Job ownership', () => {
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
      const leaf = `const fs=require('fs'); setInterval(()=>fs.appendFileSync(${JSON.stringify(heartbeat)},String(Date.now())+'\\n'),20); setTimeout(()=>process.exit(),6000);`;
      const script = `const {spawn}=require('child_process'); const fs=require('fs'); const leaf=spawn(process.execPath,['-e',${JSON.stringify(leaf)}],{stdio:['ignore',1,2]}); leaf.once('spawn',()=>{const poll=setInterval(()=>{if(fs.statSync(${JSON.stringify(heartbeat)},{throwIfNoEntry:false})?.size>0){clearInterval(poll); console.log('ready'); ${reason === 'leader-exit' ? 'setTimeout(()=>process.exit(0),30);' : ''}}},10);}); setTimeout(()=>process.exit(),6000);`;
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

  it.skipIf(isWindows && !process.env.CI && !supervisorBlocked && blockedByLocalApplicationControl(testHost))('fails closed before target execution when an enclosing job forbids another process', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'openscene-job-failure-'));
    const marker = join(directory, 'must-not-exist');
    const child = spawn(testHost, [windowsSupervisorPath(), process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)},'unowned')`], { stdio: ['pipe', 'pipe', 'pipe', 'pipe'], windowsHide: true });
    let diagnostic = ''; child.stderr.on('data', b => { diagnostic += b; }); child.stdout.resume();
    const closed = once(child, 'close');
    try {
      expect((await bounded(closed))[0]).toBe(125);
      expect(diagnostic).toMatch(/job ownership|owned target startup/);
      expect(await readFile(marker, 'utf8').catch(() => null)).toBeNull();
    } finally { child.kill(); await bounded(closed); await rm(directory, { recursive: true, force: true }); }
  });
});
