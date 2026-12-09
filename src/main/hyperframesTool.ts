import { spawnProcessTree } from './windowsProcessTree';
import { writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { HYPERFRAMES_FORMATS, HYPERFRAMES_THEMES, type HyperframesTitle } from '../shared/comfyShot';
import { parseEditAgentProjectContext } from '../shared/editAgentContext';
import type { ComfyShotService } from './comfyShotService';
import type { ProjectStore } from './projectStore';
import { setTimeout as delay } from 'node:timers/promises';
import { areSavedProjectVersionsRelated } from './projectEditFamily';
import { timelineDurationMs } from '../shared/timelineLogic';
import { localProcesses } from './localProcesses';
import { toolProgressReporter } from './agentToolProgress';

const HYPERFRAMES_PACKAGE = 'hyperframes@0.10.10';
export const hyperframesTitleSchema = z.strictObject({
  title: z.string().trim().min(1).max(100),
  subtitle: z.string().trim().max(140).optional(),
  durationSeconds: z.number().int().min(2).max(15).default(4),
  format: z.enum(HYPERFRAMES_FORMATS).default('landscape'),
  theme: z.enum(HYPERFRAMES_THEMES).default('indigo')
});
const inputSchema = hyperframesTitleSchema.extend({ projectId: z.string().min(1).max(128) });

const frames = { landscape: [1920, 1080], portrait: [1080, 1920], square: [1080, 1080] } as const;
const palettes = { indigo: ['#15132d', '#a89aff'], amber: ['#271811', '#ffc16e'], mono: ['#16191e', '#e5eaf0'] } as const;
const escapeText = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

type WebsiteTitle = { readonly hostname: string; readonly coverFile?: 'cover.jpg' | 'cover.png' | 'cover.webp' };
export function motionTitleComposition<T extends HyperframesTitle>(input: T, website?: WebsiteTitle): string {
  const [width, height] = frames[input.format];
  const [background, accent] = palettes[input.theme];
  const duration = input.durationSeconds;
  const cover = website?.coverFile ? `<img class="cover" src="${website.coverFile}" alt="">` : '';
  const domain = website ? `<small>${escapeText(website.hostname)}</small>` : '';
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>OpenScene Motion Title</title>
<style>
body{margin:0} #stage{width:${width}px;height:${height}px;overflow:hidden;box-sizing:border-box;display:grid;align-content:center;padding:10%;font-family:system-ui,sans-serif;color:#fff;background:radial-gradient(ellipse at 100% 0%,${background},#090a0e 75%)}
#copy{width:100%;overflow-wrap:anywhere} #stage[data-cover]{padding:6% 9%}
.cover{width:100%;height:${input.format === 'landscape' ? 360 : input.format === 'square' ? 370 : 670}px;object-fit:contain;object-position:left center;display:block;margin:0 0 4%}
small{display:block;color:${accent};font-size:${input.format === 'portrait' ? 32 : 36}px;margin:3% 0 0}
#stage[data-cover] h1{font-size:${input.format === 'landscape' ? 82 : 68}px} .accent{display:block;width:12%;height:7px;background:${accent};margin-bottom:4%}
h1{margin:0;font-size:${input.format === 'landscape' ? 114 : 80}px;letter-spacing:-.045em;line-height:1.07}
p{margin:3% 0 0;color:${accent};font-size:${input.format === 'landscape' ? 46 : 38}px;line-height:1.25}
</style></head><body>
<main id="stage"${cover ? ' data-cover' : ''} data-composition-id="openscene-title" data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}">
  <div id="copy" class="clip" data-start="0" data-duration="${duration}" data-track-index="0">${cover}<i class="accent"></i><h1>${escapeText(input.title)}</h1>${input.subtitle ? `<p>${escapeText(input.subtitle)}</p>` : ''}${domain}</div>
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

export async function renderHyperframesTitle(
  directory: string, input: HyperframesTitle, ffmpegPath: string, signal: AbortSignal, onProgress: (percent: number) => void,
  website?: WebsiteTitle
): Promise<string> {
  signal.throwIfAborted();
  await writeFile(join(directory, 'index.html'), motionTitleComposition(input, website), 'utf8');
  signal.throwIfAborted();
  // Fixed argv only. The Windows shell is needed for npm.cmd on standard Node installs.
  const command = ['--yes', HYPERFRAMES_PACKAGE, 'render', '.', '--output', 'motion-title.mp4', '--quality', 'looks', '--workers', '1'];
  const windows = process.platform === 'win32';
  const child = (() => {
    try {
      return localProcesses.launch(() => spawnProcessTree(
        windows ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe') : 'npx',
        windows ? ['/d', '/c', 'npx', ...command] : command,
        {
          cwd: directory, windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, PATH: dirname(ffmpegPath) + delimiter + (process.env.PATH ?? ''),
            HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_NO_UPDATE_CHECK: '1' }
        }
      ), true);
    } catch (error) {
      if (windows && ['UNKNOWN', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        throw new Error('Windows could not run the OpenScene process supervisor. Check Application Control or use an approved OpenScene installation.');
      }
      throw new Error('HyperFrames needs Node.js 22.19+ with npm available on PATH.');
    }
  })();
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
  signal.throwIfAborted();
  return join(directory, 'motion-title.mp4');
}

export function createHyperframesTool(
  shots: Pick<ComfyShotService, 'start' | 'get' | 'cancel'>, projects: Pick<ProjectStore, 'open'>
) {
  return tool(async (input, config) => {
    const context = config?.configurable?.editProjectContext;
    const project = (() => {
      try { return typeof context === 'string' ? parseEditAgentProjectContext(JSON.parse(context)) : null; }
      catch { return null; }
    })();
    if (!project || (project.projectId !== input.projectId && !await areSavedProjectVersionsRelated(projects, project.projectId, input.projectId))) {
      return { success: false, error: 'Choose a saved edit in this project for the motion title.' };
    }
    const signal = AbortSignal.any([AbortSignal.timeout(5 * 60_000), ...(config?.signal ? [config.signal] : [])]);
    const report = toolProgressReporter(config);
    signal.throwIfAborted();
    const { projectId, ...title } = input;
    const started = shots.start({ projectId, shotName: title.title, hyperframesTitle: title, prompt: '', narration: '' });
    if (!started.ok) return { success: false, error: started.error.message };
    const job = { projectId, jobId: started.value.jobId };
    let lastPercent: number | undefined;
    try {
      for (;;) {
        signal.throwIfAborted();
        const result = shots.get(job);
        if (!result.ok) return { success: false, error: result.error.message };
        const { status, error, progressPercent, resultProjectId } = result.value;
        if (status === 'completed' && resultProjectId) {
          const saved = await projects.open(resultProjectId);
          if (saved) return { success: true, projectId: saved.id, parentProjectId: projectId, name: saved.name, durationMs: timelineDurationMs(saved.timeline) };
          return { success: false, error: 'The motion title could not be opened.' };
        }
        if (status === 'failed' || status === 'canceled') return { success: false, error: error ?? 'The motion title could not be saved.' };
        if (progressPercent !== undefined && progressPercent !== lastPercent) {
          report?.({ stage: 'rendering', percent: progressPercent });
          lastPercent = progressPercent;
        }
        await delay(250, undefined, { signal });
      }
    } catch (error) {
      config?.signal?.throwIfAborted();
      return { success: false, error: signal.aborted ? 'HyperFrames rendering timed out.' : 'The motion title could not be saved.' };
    } finally {
      if (signal.aborted) shots.cancel(job);
    }
  }, {
    name: 'renderHyperframesTitle',
    description: 'Render an animated intro, chapter title, or end card with the local HyperFrames CLI and save it as an editable child of the requested saved edit in the current project family. Inspect getProjectEditTree/getProjectTimeline to resolve an explicit target; no tab switch is needed for verified related versions. First use may download the pinned CLI and its browser runtime. Requires approval. Use plain title and subtitle text only.',
    schema: inputSchema
  });
}
