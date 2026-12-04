import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
it.skipIf(process.platform === 'win32')('rejects a corrupt Linux download before extracting or activating it', () => {
  const root = mkdtempSync(join(tmpdir(), 'openscene-linux-installer-'));
  const bin = join(root, 'tools'); mkdirSync(bin);
  const tool = (name: string, script: string) => { const path = join(bin, name); writeFileSync(path, `#!/bin/bash\n${script}\n`); chmodSync(path, 0o755); };
  tool('curl', 'while [ "$1" != "--output" ]; do shift; done; printf corrupt > "$2"');
  tool('sha256sum', 'printf "0000000000000000000000000000000000000000000000000000000000000000  file\\n"');
  tool('tar', 'touch "$INSTALLER_EXTRACT_MARKER"');
  try {
    expect(() => execFileSync('/bin/bash', [resolve('scripts/install-transcription-runtime-linux.sh'), 'x64', join(root, 'data')], {
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, INSTALLER_EXTRACT_MARKER: join(root, 'extracted') }, stdio: 'pipe'
    })).toThrow();
    expect(existsSync(join(root, 'extracted'))).toBe(false);
    expect(existsSync(join(root, 'data/.local-runtimes/whisper.cpp/b4938/bin/Release/whisper-cli'))).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
it('packages the Linux installer and pins both official architecture checksums', () => {
  const script = readFileSync('scripts/install-transcription-runtime-linux.sh', 'utf8');
  expect(script).toContain('f4cfc1f969a13805908fb72043ce7cc896eb42e0b8afbe841dc8e7298923b061');
  expect(script).toContain('94a33318650c57cc3d9a91439e0e3f0b94ba96bacd34203a06db395cf9204e40');
  expect(readFileSync('electron-builder.yml', 'utf8')).toContain('to: scripts/install-transcription-runtime-linux.sh');
});
