import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = 'resources/brand/open-slate/';
const manifest = JSON.parse(readFileSync(root + 'manifest.json', 'utf8'));
const mapping = JSON.parse(readFileSync(root + 'asset-map.json', 'utf8')) as Record<string, { source: string; sha256: string }>;
const originals = { ...manifest.files.svg, ...manifest.files.png };

describe('Signal Magenta Open Slate asset integrity', () => {
  for (const [destination, entry] of Object.entries(mapping)) {
    it(destination + ' matches the recolored canonical source', () => {
      expect(entry.sha256).toBe(originals[entry.source].sha256);
      expect(createHash('sha256').update(readFileSync(destination)).digest('hex')).toBe(entry.sha256);
    });
  }
  it('retains every canonical SVG and PNG', () => {
    expect(Object.keys(originals)).toHaveLength(15);
    for (const name of Object.keys(originals)) expect(mapping[root + name]?.source).toBe(name);
  });
  it('preserves the approved SVG geometry and monochrome bytes', () => {
    for (const name of Object.keys(manifest.files.svg)) {
      const bytes = readFileSync(root + name);
      const normalized = bytes.toString('utf8').replaceAll('#FF4D94', '#ACCENT').replaceAll('#EA1C6F', '#ACCENT');
      expect(createHash('sha256').update(normalized).digest('hex')).toBe(manifest.recolor.accentNeutralSvgSha256[name]);
      if (name.includes('-mono-')) expect(createHash('sha256').update(bytes).digest('hex')).toBe(manifest.recolor.originalFileHashes[name]);
      else {
        expect(bytes.toString()).not.toMatch(/#FF6A4D|#F24E32/);
        expect(bytes.toString()).toContain(name.includes('light') ? '#EA1C6F' : '#FF4D94');
      }
    }
  });
  it('keeps canonical PNG dimensions and alpha support', () => {
    for (const [name, entry] of Object.entries(manifest.files.png) as [string, { size: string }][]) {
      const png = readFileSync(root + name);
      expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(entry.size);
      // RGBA PNGs retain alpha; the Apple touch variant is checked opaque in raster evidence.
      expect(png[25]).toBe(6);
    }
  });
});
