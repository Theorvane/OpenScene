import { hyperframesTitleSchema } from '../shared/motionTitleSchema';
import { motionTitleComposition, type WebsiteTitle } from '../compositions/motionTitleComposition';
import { spawnProcessTree } from './windowsProcessTree';
import { writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { type HyperframesTitle } from '../shared/comfyShot';
import { parseEditAgentProjectContext } from '../shared/editAgentContext';
import type { ComfyShotService } from './comfyShotService';
import type { ProjectStore } from './projectStore';
import { setTimeout as delay } from 'node:timers/promises';
import { areSavedProjectVersionsRelated } from './projectEditFamily';
import { timelineDurationMs } from '../shared/timelineLogic';
import { localProcesses } from './localProcesses';
import { toolProgressReporter } from './agentToolProgress';

const HYPERFRAMES_PACKAGE = 'hyperframes@0.10.10';
export { hyperframesTitleSchema } from '../shared/motionTitleSchema';
export { motionTitleComposition } from '../compositions/motionTitleComposition';
const inputSchema = hyperframesTitleSchema.extend({ projectId: z.string().min(1).max(128) });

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
    if (!project || !await areSavedProjectVersionsRelated(projects, project.projectId, input.projectId)) {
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
    description: 'Render an animated intro, chapter title, or end card with the local HyperFrames CLI and save it as an editable child of the requested saved edit in the current project family. Inspect getProjectEditTree/getProjectTimeline to resolve an explicit target; no tab switch is needed for verified related versions. First use may download the pinned CLI and its browser runtime. Requires approval. Supports editorial/minimal/classic designs, independent chapterNumber (1-999), hex accentColor, subtle/none movement and independent fadeInMs/fadeOutMs (0-30000; proportionally fit to duration). Use plain title/subtitle text, not HTML or CSS; keep subtitle separate from chapter number. New designs use a clean near-black background and white type. Rendering alone does not replace existing timeline cards.',
    schema: inputSchema
  });
}
