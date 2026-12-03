import { isSubtitleCaptionId, resolvedTitleStyle, titleOutputPosition } from './captionStyle';
import type { MeasureFontText } from './fontGlyphCoverage';
import type { TimelineTitle } from './timelineTypes';

export const CAPTION_LINE_HEIGHT = 1.2;
export type CaptionTextLayout = { readonly lines: readonly string[]; readonly fontSizePx: number; readonly lineHeightPx: number; readonly maxWidthPx: number; readonly maxHeightPx: number; readonly blockWidthPx: number };

function wrap(text: string, width: number, size: number, measure: MeasureFontText): string[] {
  const lines: string[] = [];
  // Word boundaries first; graphemes also handle CJK, long URLs and combining marks.
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (const token of paragraph.split(/(\s+)/u).filter(Boolean)) {
      if (measure(line + token, size) <= width) { line += token; continue; }
      if (line.trim()) { lines.push(line.trimEnd()); line = ''; }
      if (/^\s+$/u.test(token)) continue;
      for (const { segment } of graphemes.segment(token)) {
        if (line && measure(line + segment, size) > width) { lines.push(line); line = ''; }
        line += segment;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

/** Display-only wrapping: no words, IDs, timing or saved title geometry are changed. */
export function layoutCaptionText(title: TimelineTitle, frame: { readonly width: number; readonly height: number }, measure: MeasureFontText): CaptionTextLayout {
  const style = resolvedTitleStyle(title), position = titleOutputPosition(title, frame);
  const decoration = style.paddingPx + style.outlineWidthPx + Math.max(Math.abs(style.shadow?.offsetX ?? 0), Math.abs(style.shadow?.offsetY ?? 0));
  const maxWidthPx = Math.max(1, frame.width * 0.84 - Math.abs(position.x) * 2 - decoration * 2);
  const maxHeightPx = Math.max(1, frame.height - Math.abs(position.y) * 2 - frame.height * 0.08 - decoration * 2);
  if (!isSubtitleCaptionId(title.id)) return { lines: title.text.replace(/\r\n?/g, '\n').split('\n'), fontSizePx: title.sizePx, lineHeightPx: title.sizePx * CAPTION_LINE_HEIGHT, maxWidthPx, maxHeightPx, blockWidthPx: Math.max(...title.text.split(/\r?\n/).map(line => measure(line, title.sizePx))) };
  let size = title.sizePx;
  let lines = wrap(title.text, maxWidthPx, size, (text, fontSize) => measure(text, fontSize) * 1.05);
  while (size > 1 && (lines.length * size * CAPTION_LINE_HEIGHT > maxHeightPx || lines.some(line => measure(line, size) * 1.05 > maxWidthPx))) {
    size = Math.max(1, Math.floor(size * 0.9));
    lines = wrap(title.text, maxWidthPx, size, (text, fontSize) => measure(text, fontSize) * 1.05);
  }
  return { lines, fontSizePx: size, lineHeightPx: size * CAPTION_LINE_HEIGHT, maxWidthPx, maxHeightPx, blockWidthPx: Math.max(...lines.map(line => measure(line, size))) * 1.05 };
}
