// THE-6 authored synthetic source, never provider/ASR evidence.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run, verify } from './shorts-media.mjs';

export const sections = ['red', 'lime', 'blue', 'yellow'];
export const cues = sections.map((color, n) => ({ id: `authored-${n}`, text: `Authored fixture ${color}`, startMs: n * 6000 + 500, endMs: n * 6000 + 5500 }));
export function generate(directory) {
  mkdirSync(directory); // Refuse an existing fixture directory.
  const ffmpeg = process.env.FFMPEG_PATH;
  const args = sections.flatMap((color, n) => ['-f', 'lavfi', '-i', `color=c=${color}:s=640x360:r=30:d=6`, '-f', 'lavfi', '-i', `sine=frequency=${440 + n * 220}:sample_rate=48000:duration=6`]);
  const filter = sections.map((_, n) => `[${n * 2}:v][${n * 2 + 1}:a]`).join('') + 'concat=n=4:v=1:a=1[v][a]';
  const file = join(directory, 'source.mp4');
  run(ffmpeg, ['-v', 'error', '-nostdin', ...args, '-filter_complex', filter, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-n', file]);
  writeFileSync(join(directory, 'authored-cues.json'), JSON.stringify(cues, null, 2));
  return verify(file, 'source', 24, 'tone');
}
