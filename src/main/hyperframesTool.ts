import { spawnProcessTree } from './windowsProcessTree';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { parseEditAgentProjectContext } from '../shared/editAgentContext';
import { discoverFfmpeg } from './ffmpegDiscovery';
import { measureExportedFile } from './exportMeasurement';
import type { AssetLibraryStore } from './assetLibraryStore';
import { localProcesses } from './localProcesses';
import { toolProgressReporter } from './agentToolProgress';

const HYPERFRAMES_PACKAGE = 'hyperframes@0.10.10';
const inputSchema = z.object({
  projectId: z.string().min(1).max(128),
  title: z.string().trim().min(1).max(100),
  subtitle: z.string().trim().max(140).optional(),
  durationSeconds: z.number().int().min(2).max(15).default(4),
  format: z.enum(['landscape', 'portrait', 'square']).default('landscape'),
  theme: z.enum(['indigo', 'amber', 'mono']).default('indigo')
}).strict();

const frames = { landscape: [1920, 1080], portrait: [1080, 1920], square: [1080, 1080] } as const;
const palettes = { indigo: ['#15132d', '#a89aff'], amber: ['#271811', '#ffc16e'], mono: ['#16191e', '#e5eaf0'] } as const;
const escapeText = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function motionTitleComposition(input: z.output<typeof inputSchema>): string {
  const [width, height] = frames[input.format];
  const [background, accent] = palettes[input.theme];
  const duration = input.durationSeconds;
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>OpenScene Motion Title</title>
<style>
body{margin:0} #stage{width:${width}px;height:${height}px;overflow:hidden;box-sizing:border-box;display:grid;align-content:center;padding:10%;font-family:system-ui,sans-serif;color:#fff;background:radial-gradient(ellipse at 100% 0%,${background},#090a0e 75%)}
#copy{width:100%;overflow-wrap:anywhere} .accent{display:block;width:12%;height:7px;background:${accent};margin-bottom:4%}
h1{margin:0;font-size:${input.format === 'landscape' ? 114 : 80}px;letter-spacing:-.045em;line-height:1.07}
p{margin:3% 0 0;color:${accent};font-size:${input.format === 'landscape' ? 46 : 38}px;line-height:1.25}
</style></head><body>
<main id="stage" data-composition-id="openscene-title" data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}">
  <div id="copy" class="clip" data-start="0" data-duration="${duration}" data-track-index="0"><i class="accent"></i><h1>${escapeText(input.title)}</h1>${input.subtitle ? `<p>${escapeText(input.subtitle)}</p>` : ''}</div>
</main>
<script>
const copy = document.querySelector('#copy');
const applyFrame = (seconds) => {
  const progress = Math.max(0, Math.min(1, seconds / 0.65));
  const ease = 1 - Math.pow(1 - progress, 3);
  copy.style.opacity = String(ease);
  copy.style.translate = '0 ' + ((1 - ease) * 46) + 'px';
};
const timeline = { duration: () => ${duration}, totalDuration: () => ${duration}, pause: () => timeline,
  seek: (seconds) => { applyFrame(seconds); return timeline; },
  time: (seconds) => { applyFrame(seconds); return timeline; },
  totalTime: (seconds) => { applyFrame(seconds); return timeline; } };
window.__timelines = { 'openscene-title': timeline };
applyFrame(0);
</script></body></html>`;
}

async function renderTitle(directory: string, ffmpegPath: string, signal: AbortSignal, onProgress: (percent: number) => void): Promise<void> {
  signal.throwIfAborted();
  // Fixed argv only. The Windows shell is needed for npm.cmd on standard Node installs.
  const command = ['--yes', HYPERFRAMES_PACKAGE, 'render', '.', '--output', 'motion-title.mp4', '--quality', 'looks', '--workers', '1'];
  const windows = process.platform === 'win32';
  const child = localProcesses.launch(() => spawnProcessTree(
    windows ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe') : 'npx',
    windows ? ['/d', '/c', 'npx', ...command] : command,
    {
      cwd: directory, windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PATH: dirname(ffmpegPath) + delimiter + (process.env.PATH ?? ''),
        HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_NO_UPDATE_CHECK: '1' }
    }
  ), true);
  const stop = () => { void localProcesses.terminate(child).catch(() => undefined); };
  try {
    await new Promise<void>((resolve, reject) => {
      const lines = createInterface({ input: child.stdout });
      lines.on('line', line => {
        if (!line.startsWith('@hf-progress ')) return;
        try {
          const { pct } = JSON.parse(line.slice(13));
          if (typeof pct === 'number' && Number.isFinite(pct) && pct >= 0 && pct <= 100) onProgress(pct);
        } catch { /* Ignore malformed diagnostics. */ }
      });
      let diagnostics = '';
      child.stderr.on('data', chunk => { diagnostics = (diagnostics + String(chunk)).slice(-4096); });
      child.once('error', () => reject(new Error('HyperFrames needs Node.js 22.19+ with npm available on PATH.')));
      child.once('close', code => {
        lines.close();
        if (code === 0) resolve();
        else {
          console.warn('[OpenScene][HyperFrames] Render failed:', diagnostics);
          reject(new Error('HyperFrames could not render the clip. Check Node.js 22.19+, npm, local Chrome, and FFmpeg.'));
        }
      });
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
    });
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

export function createHyperframesTool(assets: AssetLibraryStore, notify: (projectId: string) => void) {
  return tool(async (input, config) => {
    const context = config?.configurable?.editProjectContext;
    const project = typeof context === 'string' ? parseEditAgentProjectContext(JSON.parse(context)) : null;
    if (project?.projectId !== input.projectId) return { success: false, error: 'Open the project that will receive the motion title.' };
    const signal = AbortSignal.any([AbortSignal.timeout(5 * 60_000), ...(config?.signal ? [config.signal] : [])]);
    const report = toolProgressReporter(config);
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') return { success: false, error: ffmpeg.reason };
    signal.throwIfAborted();
    const directory = await mkdtemp(join(tmpdir(), 'openscene-hyperframes-'));
    try {
      await writeFile(join(directory, 'index.html'), motionTitleComposition(input), 'utf8');
      await renderTitle(directory, ffmpeg.executablePath, signal, percent => report?.({ stage: 'rendering', percent }));
      signal.throwIfAborted();
      const filePath = join(directory, 'motion-title.mp4');
      const measured = await measureExportedFile({ ffmpegPath: ffmpeg.executablePath, filePath });
      if (!measured || measured.durationMs <= 0) throw new Error('The rendered MP4 could not be verified.');
      signal.throwIfAborted();
      const asset = await assets.import({ projectId: input.projectId, sourcePath: filePath, displayName: `${input.title}.mp4`, kind: 'video', mimeType: 'video/mp4' });
      await assets.updateMetadata({ projectId: input.projectId, assetId: asset.id, durationMs: measured.durationMs, width: measured.widthPx, height: measured.heightPx });
      notify(input.projectId);
      return { success: true, assetId: asset.id, name: asset.displayName, durationMs: measured.durationMs };
    } catch (error) {
      config?.signal?.throwIfAborted();
      return { success: false, error: signal.aborted ? 'HyperFrames rendering timed out.' : error instanceof Error && !('code' in error) ? error.message : 'The motion title could not be saved.' };
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    }
  }, {
    name: 'renderHyperframesTitle',
    description: 'Render an animated intro, chapter title, or end card with the local HyperFrames CLI and import the MP4 into the active project media library. First use may download the pinned CLI and its browser runtime. Requires approval. Use plain title and subtitle text only.',
    schema: inputSchema
  });
}
