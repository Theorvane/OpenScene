import { spawnProcessTree } from './windowsProcessTree';
import { spawn, type ChildProcess } from 'node:child_process';
import { access, lstat, mkdir, readFile, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { delimiter, extname, isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { localProcesses } from './localProcesses';

const FLOW_HOME = 'https://flow.google.com/';
const FLOW_PACKAGE = '@park-sang-gwon/google-flow-mcp@0.3.1';

export function flowChromeProjectUrl(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
    const path = url.hostname === 'flow.google.com' ? url.pathname :
      url.hostname === 'labs.google' ? url.pathname.replace(/^\/fx\/(?:[a-z]{2}(?:-[a-z]+)?\/)?tools\/flow(?=\/project\/)/iu, '') : '';
    const id = /^\/project\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/iu.exec(path)?.[1];
    if (id) return new URL(`project/${id}`, FLOW_HOME).href;
  } catch { /* Invalid URL. */ }
  return undefined;
}

async function findChrome(): Promise<string> {
  const candidates = process.platform === 'win32'
    ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
      .filter((value): value is string => Boolean(value && isAbsolute(value))).map(root => join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] :
      (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).map(root => join(root, 'google-chrome'));
  for (const file of candidates) {
    try { await access(file, constants.X_OK); return file; } catch { /* Try next install. */ }
  }
  throw new Error('Install Google Chrome to use Flow credits.');
}

const flowReply = z.object({
  ok: z.boolean(), code: z.string().optional(), logged_in: z.boolean().optional(),
  status: z.string().optional(), files: z.array(z.string()).optional()
});

export class GoogleFlowChrome {
  private session: Promise<{ executable: string; port: number }> | undefined;
  private chrome: ChildProcess | undefined;
  private busy = false;

  constructor(private readonly profile: string, private readonly stateDirectory: string) {}

  async open(): Promise<void> {
    if (this.session) {
      const { executable } = await this.session;
      // Hand the URL to this same dedicated profile, including when its window is behind OpenScene.
      const child = localProcesses.launch(() => spawn(executable,
        [`--user-data-dir=${this.profile}`, FLOW_HOME], { stdio: 'ignore' }));
      child.on('error', () => undefined);
      return;
    }
    await this.chromeSession();
  }

  private chromeSession(): Promise<{ executable: string; port: number }> {
    if (this.session) return this.session;
    const start = this.startChrome().catch(error => {
      if (this.session === start) this.session = undefined;
      throw error;
    });
    this.session = start;
    return start;
  }

  private async startChrome(): Promise<{ executable: string; port: number }> {
    const executable = await findChrome();
    await mkdir(this.profile, { recursive: true });
    const [profile] = await Promise.all([realpath(this.profile), mkdir(this.stateDirectory, { recursive: true })]);
    const debugFile = join(profile, 'DevToolsActivePort');
    const previous = await readFile(debugFile, 'utf8').catch(() => '');
    const chrome = localProcesses.launch(() => spawnProcessTree(executable, [
      `--user-data-dir=${profile}`, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      '--no-first-run', '--no-default-browser-check', FLOW_HOME
    ], { stdio: 'ignore', detached: process.platform !== 'win32' }), true);
    this.chrome = chrome;
    let failed = false;
    chrome.once('error', () => { failed = true; });
    chrome.once('close', () => {
      if (this.chrome !== chrome) return;
      this.chrome = undefined;
      this.session = undefined;
    });
    try {
      for (let attempt = 0; attempt < 80; attempt++) {
        if (failed || chrome.exitCode !== null || chrome.signalCode !== null) break;
        const current = await readFile(debugFile, 'utf8').catch(() => '');
        const [rawPort, browserPath] = current.trim().split(/\r?\n/u);
        const port = Number(rawPort);
        if (current !== previous && Number.isInteger(port) && port > 0 && port < 65536 && /^\/devtools\/browser\/[\w-]+$/u.test(browserPath ?? '')) {
          const version = await fetch(`http://127.0.0.1:${port}/json/version`, { redirect: 'error', signal: AbortSignal.timeout(750) })
            .then(result => result.ok ? result.json() : null).catch(() => null);
          if (typeof version?.webSocketDebuggerUrl === 'string' && new URL(version.webSocketDebuggerUrl).pathname === browserPath) {
            return { executable, port };
          }
        }
        await delay(150);
      }
      throw new Error('Could not start the dedicated Chrome window for Google Flow. Close that window and try again.');
    } catch (error) {
      await localProcesses.terminate(chrome).catch(() => undefined);
      throw error;
    }
  }

  async generate(input: { projectUrl: string; prompt: string; duration: number; ratio: string; referencePath?: string; directory: string }, signal: AbortSignal): Promise<string> {
    if (this.busy) throw new Error('A Google Flow Chrome request is already running.');
    this.busy = true;
    try {
      const { executable, port } = await this.chromeSession();
      signal.throwIfAborted();
      const windows = process.platform === 'win32';
      const args = ['--yes', FLOW_PACKAGE];
      // Only fixed arguments go through cmd on Windows. All Flow inputs are sent over MCP.
      const worker = localProcesses.launch(() => spawnProcessTree(
        windows ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe') : 'npx',
        windows ? ['/d', '/c', 'npx', ...args] : args, {
          cwd: input.directory, windowsHide: true, detached: !windows, stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env, FLOW_MCP_CHROME_PATH: executable, FLOW_MCP_USER_DATA_DIR: this.profile,
            FLOW_MCP_STATE_DIR: this.stateDirectory, FLOW_MCP_CDP_PORT: String(port),
            FLOW_MCP_GENERATION_TIMEOUT_MS: '420000' }
        }
      ), true);
      const transport = new StdioServerTransport(worker.stdout, worker.stdin, { maxBufferSize: 1024 * 1024 });
      const client = new Client({ name: 'OpenScene Google Flow', version: '1' });
      let failed = false;
      worker.stderr.resume();
      worker.on('error', () => { failed = true; transport.onclose?.(); });
      worker.stdin.on('error', () => undefined);
      worker.once('close', () => transport.onclose?.());
      const call = async (name: string, args: Record<string, unknown>, timeout: number) => {
        const result = await client.callTool({ name, arguments: args }, undefined, { signal, timeout });
        const contents = result.content;
        const text = Array.isArray(contents) ? contents.find(block => block?.type === 'text')?.text : undefined;
        if (typeof text !== 'string') throw new Error('Google Flow MCP returned an invalid response.');
        const reply = flowReply.parse(JSON.parse(text));
        if (reply.code === 'NOT_LOGGED_IN' || reply.logged_in === false) throw new Error('Sign in to Google in the dedicated Flow Chrome window, then retry.');
        if (!reply.ok || result.isError === true) {
          const code = reply.code;
          throw new Error(code && /^[A-Z_]{1,40}$/u.test(code) ? `Google Flow reported ${code}.` : 'Google Flow could not complete the request.');
        }
        return reply;
      };
      try {
        await client.connect(transport, { signal, timeout: 60_000 });
        await call('flow_connect', { open_url: input.projectUrl }, 35_000);
        const generated = await call('flow_generate_video', {
          project_url: input.projectUrl,
          prompt: input.prompt, ratio: input.ratio, duration: input.duration, model: 'omni-flash',
          output_dir: input.directory, auto_confirm: true, resume: false, edit_mode: false,
          reference_images: input.referencePath ? [input.referencePath] : []
        }, 450_000);
        const file = generated.files?.[0];
        if (generated.status !== 'completed' || !file || !isAbsolute(file) || extname(file).toLowerCase() !== '.mp4' || !(await lstat(file)).isFile()) {
          throw new Error('Google Flow did not return a downloadable MP4.');
        }
        const safePath = await realpath(file);
        const inside = relative(await realpath(input.directory), safePath);
        if (!inside || inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside)) {
          throw new Error('Google Flow returned a file outside its output folder.');
        }
        return safePath;
      } catch (error) {
        signal.throwIfAborted();
        if (failed) throw new Error('Install Node.js 20+ and npm to run Google Flow MCP.');
        if (error instanceof z.ZodError || error instanceof SyntaxError) throw new Error('Google Flow MCP returned an invalid response.');
        throw error;
      } finally {
        await client.close().catch(() => undefined);
        await localProcesses.terminate(worker).catch(() => undefined);
      }
    } finally {
      this.busy = false;
    }
  }
}
