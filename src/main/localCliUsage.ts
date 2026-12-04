import { spawnProcessTree } from './windowsProcessTree';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import type { ProviderQuotaWindow, ProviderUsageSnapshot } from '../shared/providerUsage';
import { localChatExecutable } from './localCliChat';
import { localProcesses } from './localProcesses';

const run = promisify(execFile);
type AgyQuota = { command?: { data?: { groups?: { name?: string; buckets?: {
  name?: string; window?: string; remaining_fraction?: number; reset_time?: string;
}[] }[] } } };
type CodexWindow = { usedPercent?: number; windowDurationMins?: number; resetsAt?: number };
type CodexRateLimits = { rateLimits?: { primary?: CodexWindow; secondary?: CodexWindow } };

export function parseAgyQuota(value: unknown): ProviderQuotaWindow[] {
  const groups = (value as AgyQuota | null)?.command?.data?.groups;
  if (!Array.isArray(groups)) return [];
  return groups.slice(0, 12).flatMap(group => Array.isArray(group?.buckets) ? group.buckets.slice(0, 8).flatMap(bucket => {
    const fraction = bucket?.remaining_fraction;
    if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return [];
    const labels = [group.name, bucket.window ?? bucket.name].filter(label => typeof label === 'string');
    const reset = typeof bucket.reset_time === 'string' ? Date.parse(bucket.reset_time) : NaN;
    return [{ usedPercent: (1 - fraction) * 100, label: labels.join(' · ').slice(0, 140),
      ...(Number.isFinite(reset) && reset > 0 ? { resetsAt: reset } : {}) }];
  }) : []);
}

export function parseCodexCliQuota(value: unknown): ProviderQuotaWindow[] {
  const limits = (value as CodexRateLimits | null)?.rateLimits;
  return [limits?.primary, limits?.secondary].flatMap(window => {
    const percent = window?.usedPercent;
    if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100) return [];
    const duration = window?.windowDurationMins;
    const reset = window?.resetsAt;
    return [{ usedPercent: percent,
      ...(typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? { windowSeconds: duration * 60 } : {}),
      ...(typeof reset === 'number' && reset > 0 && reset < 8_640_000_000_000 ? { resetsAt: reset * 1000 } : {}) }];
  });
}

async function readAgyQuota(): Promise<ProviderQuotaWindow[]> {
  try {
    const { stdout } = await run(localChatExecutable('agy'), ['usage', '--json'], {
      cwd: tmpdir(), timeout: 10_000, windowsHide: true, maxBuffer: 256 * 1024
    });
    return parseAgyQuota(JSON.parse(stdout));
  } catch { return []; }
}

export async function requestCodexAppServer(method: 'account/rateLimits/read' | 'model/list', params?: Record<string, unknown>): Promise<unknown> {
  try {
    const child = localProcesses.launch(() => spawnProcessTree(localChatExecutable('codex'), ['app-server', '--listen', 'stdio://'], {
      cwd: tmpdir(), windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'ignore']
    }), true);
    try {
      return await new Promise<unknown>(resolve => {
        const lines = createInterface({ input: child.stdout });
        const finish = (result?: unknown): void => { clearTimeout(timer); lines.close(); resolve(result); };
        const timer = setTimeout(finish, 10_000);
        const send = (value: unknown): void => { child.stdin.write(`${JSON.stringify(value)}\n`); };
        child.stdin.on('error', () => finish());
        child.once('error', () => finish());
        child.once('close', () => finish());
        lines.on('line', line => {
          try {
            const message = JSON.parse(line) as { id?: number; error?: unknown; result?: unknown };
            if (message.id === 0) {
              if (message.error) { finish(); return; }
              send({ method: 'initialized', params: {} });
              send({ method, id: 1, ...(params ? { params } : {}) });
            }
            if (message.id === 1) finish(message.result);
          } catch { /* Ignore unrelated output. */ }
        });
        send({ method: 'initialize', id: 0, params: { clientInfo: { name: 'openscene', title: 'OpenScene', version: '1.0' } } });
      });
    } finally { await localProcesses.terminate(child); }
  } catch { return undefined; }
}

type LocalCliQuotas = NonNullable<ProviderUsageSnapshot['cliQuotas']>;
let pending: Promise<LocalCliQuotas> | undefined;
export function readLocalCliQuotas(): Promise<LocalCliQuotas> {
  pending ??= Promise.all([requestCodexAppServer('account/rateLimits/read'), readAgyQuota()]).then(([limits, agy]) => {
    const codex = parseCodexCliQuota(limits);
    return { ...(codex.length ? { codex } : {}), ...(agy.length ? { agy } : {}) };
  }).finally(() => { pending = undefined; });
  return pending;
}
