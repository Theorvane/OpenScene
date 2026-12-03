import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
it('ships a macOS installer with verified model download and managed executable layout', () => {
  const script = readFileSync('scripts/install-transcription-runtime.sh', 'utf8');
  expect(script).toContain('shasum -a 256');
  expect(script).toContain('bin/Release');
  expect(script).toContain('brew');
});
