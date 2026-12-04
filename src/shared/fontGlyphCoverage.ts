type FontReader = { view: DataView; tables: ReadonlyMap<string, number>; glyphIndex: (code: number) => number };

/** Read the first face of an allowlisted SFNT/TTC without browser font fallback. */
function readFont(bytes: Uint8Array): FontReader {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at);
  const u32 = (at: number) => view.getUint32(at);
  const base = u32(0) === 0x74746366 ? u32(12) : 0;
  const count = u16(base + 4);
  if (count > 256) throw new Error('Invalid font tables.');
  const tables = new Map<string, number>();
  for (let index = 0; index < count; index++) {
    const at = base + 12 + index * 16;
    tables.set(String.fromCharCode(...bytes.subarray(at, at + 4)), u32(at + 8));
  }
  const cmap = tables.get('cmap');
  if (cmap === undefined || u16(cmap + 2) > 256) throw new Error('Missing font cmap.');
  let selected = -1, format = 0;
  for (let index = 0; index < u16(cmap + 2); index++) {
    const at = cmap + 4 + index * 8, platform = u16(at), encoding = u16(at + 2);
    if (platform !== 0 && !(platform === 3 && (encoding === 1 || encoding === 10))) continue;
    const table = cmap + u32(at + 4), candidate = u16(table);
    if ((candidate === 4 || candidate === 12) && candidate > format) { selected = table; format = candidate; }
  }
  if (selected < 0) throw new Error('Unsupported font cmap.');
  const glyphIndex = (code: number): number => {
    if (format === 12) {
      const groups = u32(selected + 12);
      if (groups > 1_000_000) throw new Error('Invalid font groups.');
      let low = 0, high = groups - 1;
      while (low <= high) {
        const mid = (low + high) >>> 1, at = selected + 16 + mid * 12;
        if (code < u32(at)) high = mid - 1;
        else if (code > u32(at + 4)) low = mid + 1;
        else return u32(at + 8) + code - u32(at);
      }
      return 0;
    }
    if (code > 0xffff) return 0;
    const segments = u16(selected + 6) / 2;
    if (segments < 1 || segments > 8192) throw new Error('Invalid font segments.');
    let low = 0, high = segments - 1;
    while (low < high) { const mid = (low + high) >>> 1; if (u16(selected + 14 + mid * 2) < code) low = mid + 1; else high = mid; }
    const start = selected + 16 + segments * 2, deltas = start + segments * 2, ranges = deltas + segments * 2;
    if (code < u16(start + low * 2) || code > u16(selected + 14 + low * 2)) return 0;
    const delta = u16(deltas + low * 2), range = u16(ranges + low * 2);
    if (range === 0) return (code + delta) & 0xffff;
    const glyph = u16(ranges + low * 2 + range + 2 * (code - u16(start + low * 2)));
    return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
  };
  return { view, tables, glyphIndex };
}

export function unsupportedFontCharacters(bytes: Uint8Array, text: string): readonly string[] | null {
  try {
    const { glyphIndex } = readFont(bytes);
    return [...new Set([...text])].filter(character => !/[\r\n\t]/.test(character) && glyphIndex(character.codePointAt(0)!) === 0);
  } catch { return null; }
}

export type MeasureFontText = (text: string, sizePx: number) => number;
/** Identical advance widths for preview and FFmpeg. A small layout reserve covers shaping/ink overhang. */
export function createFontTextMeasurer(bytes: Uint8Array): MeasureFontText | null {
  try {
    const { view, tables, glyphIndex } = readFont(bytes);
    const head = tables.get('head'), hhea = tables.get('hhea'), hmtx = tables.get('hmtx'), maxp = tables.get('maxp');
    if (head === undefined || hhea === undefined || hmtx === undefined || maxp === undefined) return null;
    const units = view.getUint16(head + 18), metrics = view.getUint16(hhea + 34), glyphs = view.getUint16(maxp + 4);
    if (units === 0 || metrics === 0 || metrics > glyphs || hmtx + metrics * 4 > view.byteLength) return null;
    return (text, sizePx) => {
      let advance = 0;
      for (const character of text) {
        if (/[\r\n]/.test(character)) continue;
        const glyph = glyphIndex(character.codePointAt(0)!);
        if (glyph >= glyphs) throw new Error('Invalid font glyph.');
        advance += view.getUint16(hmtx + Math.min(glyph, metrics - 1) * 4);
      }
      return advance * sizePx / units;
    };
  } catch { return null; }
}
