// Opt-in offline service acceptance; no Electron launch or provider client.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate } from './shorts-offline-media.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const test = join(root, 'tests/shortsOffline.generated.test.ts');
let created = false;
try {
  const ffmpeg = process.env.VIDEO_TOOL_FFMPEG_PATH, ffprobe = process.env.FFPROBE_PATH;
  if (!ffmpeg || !ffprobe || !isAbsolute(ffmpeg) || !isAbsolute(ffprobe) || process.env.FFMPEG_PATH !== ffmpeg) throw new Error('Require matching absolute VIDEO_TOOL_FFMPEG_PATH/FFMPEG_PATH and absolute FFPROBE_PATH.');
  if (existsSync(test)) throw new Error('Refusing to replace generated test');
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  if (git.status !== 0) throw new Error('Cannot identify tested Git SHA');
  const sha = git.stdout.trim();
  const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root, encoding: 'utf8' });
  if (status.status !== 0 || status.stdout.trim()) throw new Error('Commit tracked harness edits before exact-head acceptance.');
  const artifacts = mkdtempSync(join(tmpdir(), 'openscene-the6-'));
  const fixtures = join(artifacts, 'fixtures');
  const source = generate(fixtures);
  const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
  writeFileSync(join(artifacts, 'execution.json'), JSON.stringify({ sha, paidExecutionAllowed: false, source, node: process.version,
    ffmpeg, ffprobe, binaryHashes: { ffmpeg: hash(ffmpeg), ffprobe: hash(ffprobe) },
    harnessHashes: Object.fromEntries(['shorts-offline-media.mjs', 'verify-shorts-offline.mjs', 'shorts-offline.integration.ts.template', 'shorts-media.mjs'].map(n => [n, hash(join(root, 'scripts', n))])),
    scope: 'Authored captions and deterministic ranking; actual approval graph and FFmpeg; no model/ASR quality or native GUI claim' }, null, 2));
  writeFileSync(test, readFileSync(join(root, 'scripts/shorts-offline.integration.ts.template')), { flag: 'wx' }); created = true;
  console.log(`THE-6 artifacts: ${artifacts}; SHA: ${sha}`);
  const result = spawnSync(process.execPath, [join(root, 'node_modules/vitest/vitest.mjs'), 'run', test], { cwd: root, stdio: 'inherit', timeout: 180000, detached: process.platform !== 'win32',
    env: { ...process.env, OPENSCENE_OFFLINE_ROOT: artifacts } });
  if (result.error || result.status !== 0) {
    if (process.platform !== 'win32' && result.pid) {
      try { process.kill(-result.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    throw new Error(`Acceptance failed: ${result.error?.message ?? result.status}; preserve ${artifacts}. Cleanup is not verified after failure.`);
  }
  console.log('Service fixture checks passed. Read acceptance.json for blocked/failed product requirements; this is not full THE-6 completion.');
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { if (created) unlinkSync(test); }
