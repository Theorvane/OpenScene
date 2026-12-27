import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = 'resources/brand/open-slate/';
const manifest = JSON.parse(readFileSync(root + 'manifest.json', 'utf8'));
const mapping = JSON.parse(readFileSync(root + 'asset-map.json', 'utf8')) as Record<string, { source: string; sha256: string }>;
const originals = { ...manifest.files.svg, ...manifest.files.png };

describe('final Open Slate asset integrity', () => {
  for (const [destination, entry] of Object.entries(mapping)) {
    it(destination + ' matches the approved original', () => {
      expect(entry.sha256).toBe(originals[entry.source].sha256);
      expect(createHash('sha256').update(readFileSync(destination)).digest('hex')).toBe(entry.sha256);
    });
  }
  it('retains every canonical SVG and PNG', () => {
    expect(Object.keys(originals)).toHaveLength(15);
    for (const name of Object.keys(originals)) expect(mapping[root + name]?.source).toBe(name);
  });
});
