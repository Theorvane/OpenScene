import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const builderRequire = createRequire(require.resolve('electron-builder/cli.js'));
const yaml = builderRequire('js-yaml') as { load(source: string): { jobs: { build: { steps: { name?: string; run?: string }[] } } } };
const workflow = yaml.load(readFileSync('.github/workflows/release.yml', 'utf8'));
const gate = workflow.jobs.build.steps.find(step => step.name?.startsWith('Verify the macOS build'))!.run!;

// This is a macOS workflow's POSIX shell, not an installed Windows app flow.
// Windows still runs the config contracts and its native ownership/package gates.
it.runIf(process.platform !== 'win32').each([
  ['valid', 'developer', 'runtime', true],
  ['invalid', 'developer', 'runtime', false],
  ['valid', 'adhoc', 'runtime', false],
  ['valid', 'developer', 'none', false]
])('checks the real signature gate: %s/%s/%s', (signature, authority, flags, passes) => {
  const root = mkdtempSync(join(tmpdir(), 'openscene-signature-gate-'));
  try {
    mkdirSync(join(root, 'dist/mac-arm64/OpenScene.app'), { recursive: true });
    mkdirSync(join(root, 'bin'));
    writeFileSync(join(root, 'bin/codesign'), '#!/bin/sh\nif [ "$1" = "--verify" ]; then [ "$SIGNATURE" = "valid" ]; exit $?; fi\nif [ "$AUTHORITY" = "developer" ]; then echo "Authority=Developer ID Application: Inert fixture" >&2; fi\necho "flags=$FLAGS" >&2\n', { mode: 0o700 });
    for (const command of ['xcrun', 'spctl']) writeFileSync(join(root, 'bin', command), '#!/bin/sh\nexit 77\n', { mode: 0o700 });
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', gate], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}`, SIGNATURE: signature as string, AUTHORITY: authority as string, FLAGS: flags as string }
    });
    expect(result.error).toBeUndefined();
    expect(result.status === 0, result.stderr).toBe(passes);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
