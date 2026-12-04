import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const { verifySupervisorResources } = createRequire(import.meta.url)('../scripts/verify-windows-package.cjs') as { verifySupervisorResources(directory: string): void };

it('requires both packaged architectures and rejects accidentally shipped test harnesses', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'openscene-package-fixture-'));
  try {
    await mkdir(join(directory, 'x64'));
    await writeFile(join(directory, 'x64', 'openscene-process-supervisor.exe'), 'fixture');
    expect(() => verifySupervisorResources(directory)).toThrow('arm64');
    await mkdir(join(directory, 'arm64'));
    await writeFile(join(directory, 'arm64', 'openscene-process-supervisor.exe'), 'fixture');
    expect(() => verifySupervisorResources(directory)).not.toThrow();
    await writeFile(join(directory, 'x64', 'job-test-host.exe'), 'must not ship');
    expect(() => verifySupervisorResources(directory)).toThrow('test harness');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
