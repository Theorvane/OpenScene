import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { AGY_CHAT_UNAVAILABLE, OPENCODE_CHAT_UNAVAILABLE, LOCAL_CHAT_MODEL_NAME, localReasoningLevels, type LocalChatModel, type LocalChatRuntime, type LocalChatRuntimeStatus } from '../shared/agentChat';
import { IPC_CHANNELS } from '../shared/ipc';
import { fail, ok } from './ipcResponses';
import { discoverClaudeCodeModels, localChatExecutable, openCodeWindowsInstallPath } from './localCliChat';
import { executeInstaller } from './localRuntimeInstaller';
import { requestCodexAppServer } from './localCliUsage';

const run = promisify(execFile);
const installSources: Record<LocalChatRuntime, string> = {
  codex: 'https://chatgpt.com/codex/install',
  'claude-code': 'https://claude.ai/install',
  agy: 'https://antigravity.google/cli/install',
  opencode: 'https://opencode.ai/v2/install'
};
const statusArgs: Record<LocalChatRuntime, string[]> = {
  codex: ['login', 'status'],
  'claude-code': ['auth', 'status'],
  agy: ['usage', '--json'],
  opencode: ['auth', 'list', '--format', 'json', '--standalone']
};
const loginArgs: Record<LocalChatRuntime, string[]> = {
  codex: ['login'], 'claude-code': ['auth', 'login'], agy: [], opencode: ['auth', 'login']
};
const windows = process.platform === 'win32';
const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

export function parseAgyModels(output: string): LocalChatModel[] {
  const models = new Map<string, LocalChatModel>();
  for (const line of output.split(/\r?\n/u)) {
    const [id, label] = line.split('\t').map(part => part.trim());
    if (!id || !LOCAL_CHAT_MODEL_NAME.test(id) || !label) continue;
    const variant = /^(.*)-(low|medium|high|xhigh|max)$/u.exec(id);
    const labelVariant = /^(.*?)\s+\((low|medium|high|xhigh|max)\)$/iu.exec(label);
    const effort = variant?.[2] === labelVariant?.[2]?.toLowerCase() ? variant?.[2] : undefined;
    const baseId = effort ? variant![1]! : id;
    const baseLabel = effort ? labelVariant![1]! : label;
    const efforts = localReasoningLevels([...(models.get(baseId)?.efforts ?? []), effort]);
    models.set(baseId, { id: baseId, label: baseLabel.slice(0, 120), ...(efforts.length ? { efforts } : {}) });
  }
  return [...models.values()];
}

async function discoverCodexModels(): Promise<LocalChatModel[]> {
  const result = await requestCodexAppServer('model/list', { limit: 50, includeHidden: false }) as {
    data?: { model?: string; displayName?: string; isDefault?: boolean; supportedReasoningEfforts?: { reasoningEffort?: string }[] }[];
  } | undefined;
  if (!Array.isArray(result?.data)) return [];
  return result.data.flatMap(row => {
    if (typeof row?.model !== 'string' || !LOCAL_CHAT_MODEL_NAME.test(row.model) || typeof row.displayName !== 'string') return [];
    const efforts = localReasoningLevels(Array.isArray(row.supportedReasoningEfforts) ? row.supportedReasoningEfforts.map(item => item?.reasoningEffort) : []);
    return [{ id: row.model, label: row.displayName.slice(0, 120), efforts, ...(row.isDefault === true ? { isDefault: true } : {}) }];
  });
}

async function discoverOpenCodeDefault(): Promise<LocalChatModel[]> {
  const opts = { cwd: tmpdir(), windowsHide: true, timeout: 12_000, maxBuffer: 4 * 1024 * 1024 };
  const bin = localChatExecutable('opencode');
  const result = await run(bin, ['api', 'GET', '/api/model/default', '--standalone'], opts);
  const active = (JSON.parse(result.stdout) as { data?: { id?: string; providerID?: string; name?: string; variants?: { id?: string }[] } }).data;
  if (!active?.id || !active.providerID || !LOCAL_CHAT_MODEL_NAME.test(active.id) || !LOCAL_CHAT_MODEL_NAME.test(active.providerID)) return [];
  if (typeof active.name !== 'string') return [];
  const efforts = localReasoningLevels(Array.isArray(active.variants) ? active.variants.map(variant => variant?.id) : []);
  return [{ id: `${active.providerID}/${active.id}`, label: active.name.slice(0, 120), efforts, isDefault: true }];
}

export async function readLocalChatRuntimeStatus(runtime: LocalChatRuntime): Promise<LocalChatRuntimeStatus> {
  if (runtime === 'agy') throw new Error(AGY_CHAT_UNAVAILABLE);
  if (runtime === 'opencode') throw new Error(OPENCODE_CHAT_UNAVAILABLE);
  const bin = localChatExecutable(runtime);
  const options = { cwd: tmpdir(), windowsHide: true, timeout: 12_000, maxBuffer: 256 * 1024 };
  try {
    await run(bin, ['--version'], options);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'not-installed' : 'unknown';
  }
  try {
    await run(bin, statusArgs[runtime], options);
    return 'connected';
  } catch (error) {
    const failure = error as { code?: string | number; stdout?: string; stderr?: string };
    const output = `${failure.stdout ?? ''}\n${failure.stderr ?? ''}`;
    return /not logged in|not signed in|authentication required|login required|unauthorized|"loggedIn"\s*:\s*false/i.test(output)
      ? 'sign-in-required' : 'unknown';
  }
}

async function install(runtime: LocalChatRuntime): Promise<void> {
  const source = installSources[runtime];
  if (runtime === 'opencode' && windows) {
    const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'x64-baseline' : null;
    if (!arch) throw new Error('OpenCode requires Windows ARM64 or x64.');
    const destination = openCodeWindowsInstallPath();
    const directory = dirname(destination);
    await mkdir(directory, { recursive: true });
    const stage = await mkdtemp(join(directory, '.opencode-install-'));
    try {
      const zip = join(stage, 'opencode.zip');
      const url = `https://opencode.ai/update/api/latest/cli/opencode/opencode-windows-${arch}.zip`;
      const command = `$ErrorActionPreference = 'Stop'; Invoke-WebRequest -UseBasicParsing '${url}' -OutFile ${powerShellQuote(zip)}; Expand-Archive -LiteralPath ${powerShellQuote(zip)} -DestinationPath ${powerShellQuote(stage)}`;
      await executeInstaller(powershell, ['-NoProfile', '-NonInteractive', '-Command', command]);
      const binary = join(stage, 'opencode.exe');
      await run(binary, ['--version'], { cwd: stage, windowsHide: true, timeout: 10_000 });
      await rename(binary, destination);
    } finally {
      await rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    }
    return;
  }
  if (windows) {
    const command = `$ErrorActionPreference = 'Stop'; $env:CODEX_NON_INTERACTIVE = '1'; Invoke-RestMethod '${source}.ps1' | Invoke-Expression`;
    await executeInstaller(powershell, ['-NoProfile', '-NonInteractive', '-Command', command]);
  } else {
    const shell = runtime === 'codex' ? 'sh' : 'bash';
    const url = runtime === 'opencode' ? source : `${source}.sh`;
    await executeInstaller('/bin/bash', ['-o', 'pipefail', '-c', `curl -fsSL '${url}' | CODEX_NON_INTERACTIVE=1 ${shell}`]);
  }
}

const shellQuote = (value: string): string => `'${value.replace(/'/g, `'"'"'`)}'`;
const powerShellQuote = (value: string): string => `'${value.replace(/'/g, "''")}'`;

async function openLogin(runtime: LocalChatRuntime): Promise<void> {
  const invocation = [localChatExecutable(runtime), ...loginArgs[runtime]];
  const options = { cwd: tmpdir(), windowsHide: true, timeout: 10_000 };
  if (windows) {
    const script = `Set-Location -LiteralPath ${powerShellQuote(tmpdir())}; Remove-Item Env:CLAUDECODE -ErrorAction SilentlyContinue; & ${invocation.map(powerShellQuote).join(' ')}`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    await run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      `Start-Process -ErrorAction Stop -FilePath ${powerShellQuote(powershell)} -ArgumentList '-NoProfile','-NoExit','-EncodedCommand','${encoded}'`], options);
    return;
  }
  const command = `cd ${shellQuote(tmpdir())} && env -u CLAUDECODE ${invocation.map(shellQuote).join(' ')}`;
  if (process.platform === 'darwin') {
    await run('/usr/bin/osascript', ['-e', 'on run argv', '-e', 'tell application "Terminal"',
      '-e', 'do script (item 1 of argv)', '-e', 'activate', '-e', 'end tell', '-e', 'end run', command], options);
    return;
  }
  for (const [terminal, flag] of [['xdg-terminal-exec', '--'], ['gnome-terminal', '--'], ['konsole', '-e'], ['xterm', '-e']] as const) {
    try {
      const child = spawn(terminal, [flag, '/bin/sh', '-lc', command], { cwd: tmpdir(), detached: true, stdio: 'ignore' });
      await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
      child.unref();
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  throw new Error('No supported terminal was found.');
}

export function registerLocalChatRuntimeSetup(ipcMain: IpcMain, isTrustedSender: (event: IpcMainInvokeEvent) => boolean): void {
  const installing = new Set<LocalChatRuntime>();
  ipcMain.handle(IPC_CHANNELS.localChatModels, async (event, runtime: unknown) => {
    if (!isTrustedSender(event) || (runtime !== 'agy' && runtime !== 'claude-code' && runtime !== 'codex' && runtime !== 'opencode')) return fail('INVALID_INPUT', 'Invalid local model request.');
    if (runtime === 'agy') return fail('INVALID_INPUT', AGY_CHAT_UNAVAILABLE);
    if (runtime === 'opencode') return fail('INVALID_INPUT', OPENCODE_CHAT_UNAVAILABLE);
    try {
      if (runtime === 'claude-code') {
        if (await readLocalChatRuntimeStatus(runtime) !== 'connected') return ok([]);
        return ok(await discoverClaudeCodeModels());
      }
      if (runtime === 'codex') return ok(await discoverCodexModels());
      const { stdout } = await run(localChatExecutable(runtime), ['models'], { cwd: tmpdir(), windowsHide: true, timeout: 12_000, maxBuffer: 256 * 1024 });
      return ok(parseAgyModels(stdout));
    } catch {
      return fail('UNKNOWN_ERROR', 'Could not load local CLI models. Check the CLI connection and try again.');
    }
  });
  ipcMain.handle(IPC_CHANNELS.localChatRuntime, async (event, runtime: unknown, action: unknown) => {
    if (!isTrustedSender(event) || (runtime !== 'codex' && runtime !== 'claude-code' && runtime !== 'agy' && runtime !== 'opencode') ||
      (action !== 'status' && action !== 'install' && action !== 'connect')) return fail('INVALID_INPUT', 'Invalid local CLI request.');
    if (runtime === 'agy') return fail('INVALID_INPUT', AGY_CHAT_UNAVAILABLE);
    if (runtime === 'opencode') return fail('INVALID_INPUT', OPENCODE_CHAT_UNAVAILABLE);
    try {
      if (action === 'install') {
        if (installing.has(runtime)) return fail('INVALID_INPUT', 'This CLI is already being installed.');
        installing.add(runtime);
        try {
          const before = await readLocalChatRuntimeStatus(runtime);
          if (before !== 'not-installed') return ok(before);
          await install(runtime);
          const status = await readLocalChatRuntimeStatus(runtime);
          if (status === 'not-installed') return fail('UNKNOWN_ERROR', 'The CLI is still unavailable. Check the installation and try again.');
          return ok(status);
        } finally { installing.delete(runtime); }
      }
      if (action === 'connect') {
        if (await readLocalChatRuntimeStatus(runtime) === 'not-installed') return fail('INVALID_INPUT', 'Install the CLI before connecting.');
        await openLogin(runtime);
        return ok('unknown' satisfies LocalChatRuntimeStatus);
      }
      return ok(await readLocalChatRuntimeStatus(runtime));
    } catch {
      return fail('UNKNOWN_ERROR', action === 'install' ? 'CLI installation failed. Check the network connection and try again.' : 'Could not open a terminal for CLI sign-in.');
    }
  });
}
