import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { escapeDrawtext } from '../src/shared/ffmpegTimelineCompiler';

// Opt-in real filter parser and pixel regression. No network or source media.
const ffmpeg = process.env.OPENSCENE_TEST_FFMPEG;
const font = process.env.OPENSCENE_TEST_FONT;
it.skipIf(!ffmpeg || !font)('renders punctuation literally, matching textfile pixels', () => {
  const directory = mkdtempSync(join(tmpdir(), 'openscene-drawtext-'));
  try {
    const path = join(directory, 'caption.txt');
    const render = (option: string) => {
      const result = spawnSync(ffmpeg!, ['-nostdin', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=black:s=640x120:r=1:d=1',
        '-vf', `drawtext=fontfile='${font}':${option}:fontsize=24:fontcolor=white:x=5:y=5`,
        '-frames:v', '1', '-f', 'framemd5', '-'], { encoding: 'utf8' });
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      return result.stdout.split('\n').filter(line => line && !line.startsWith('#')).join('\n');
    };
    for (const text of ["It's often misused, we've found.", "TLA+: [a,b]; 'quoted' \\ 50% %{pts}", '  spaces: 한글  ']) {
      writeFileSync(path, text);
      expect(render(`text=${escapeDrawtext(text)}:expansion=none`)).toBe(render(`textfile='${path}':expansion=none`));
    }
  } finally { rmSync(directory, {recursive:true, force:true}); }
});
