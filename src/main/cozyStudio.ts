import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { localProcesses } from './localProcesses';
import { spawnProcessTree } from './windowsProcessTree';

export const COZY_STUDIO_URL = 'http://127.0.0.1:5180/app/';
let starting: Promise<string> | undefined;

export function startCozyStudio(dataDirectory: string): Promise<string> {
  starting ??= launch(dataDirectory).finally(() => { starting = undefined; });
  return starting;
}

export function createCozyStudioTool(dataDirectory: string) {
  return tool(async () => {
    const url = await startCozyStudio(dataDirectory);
    return { url, nextStep: 'Open CozyClay from the Scene node in the video generation canvas to arrange the scene and camera.' };
  }, {
    name: 'openCozyClayStudio',
    description: 'Start the local CozyClay previs runtime used by the Scene node. The first run installs the pinned CozyClay package.',
    schema: z.object({}).strict()
  });
}

async function ready(): Promise<boolean> {
  try {
    const response = await fetch(COZY_STUDIO_URL, { redirect: 'error', signal: AbortSignal.timeout(900) });
    return response.ok && /cozyclay/i.test(await response.text());
  } catch {
    return false;
  }
}

async function launch(dataDirectory: string): Promise<string> {
  if (await ready()) return COZY_STUDIO_URL;
  const windows = process.platform === 'win32';
  const args = ['--yes', 'cozyclay@3.3.7', '--no-open', '--no-star', '--no-update-check', '--port', '5180'];
  const child = (() => {
    try {
      return localProcesses.launch(() => spawnProcessTree(
        windows ? (process.env.ComSpec ?? join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'cmd.exe')) : 'npx',
        windows ? ['/d', '/c', 'npx', ...args] : args,
        { windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, XDG_CONFIG_HOME: dataDirectory } }
      ), true);
    } catch (error) {
      if (windows && ['UNKNOWN', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        throw new Error('Windows could not run the OpenScene process supervisor. Check Application Control or use an approved OpenScene installation.');
      }
      throw error;
    }
  })();
  child.stdout?.resume();
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-2048); });
  let exitReason: string | undefined;
  child.once('error', error => { exitReason = error.message; });
  child.once('close', code => {
    exitReason ??= `CozyClay exited with code ${code}. Check Node.js 22+, npm and port 5180.`;
    if (code && stderr) console.warn('[OpenScene][CozyClay]', stderr);
  });
  try {
    for (let attempt = 0; attempt < 220 && !exitReason; attempt += 1) {
      if (await ready()) return COZY_STUDIO_URL;
      await delay(500);
    }
    throw new Error(exitReason ?? 'CozyClay did not respond on port 5180.');
  } catch (error) {
    await localProcesses.terminate(child);
    throw error;
  }
}
