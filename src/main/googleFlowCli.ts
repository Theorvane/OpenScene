import { constants } from 'node:fs';
import { access, lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { dirname, isAbsolute, join, posix, relative, sep, win32 } from 'node:path';
import { homedir } from 'node:os';
import { z } from 'zod';
import {
  DEFAULT_GOOGLE_FLOW_SETTINGS,
  GOOGLE_FLOW_BROWSER_VISIBILITIES,
  GOOGLE_FLOW_IMAGE_ASPECTS,
  GOOGLE_FLOW_IMAGE_MODEL_IDS,
  GOOGLE_FLOW_VIDEO_MODEL_IDS,
  GOOGLE_FLOW_VIDEO_RESOLUTIONS,
  type GoogleFlowImageAspect,
  type GoogleFlowImageModelId,
  type GoogleFlowSettings,
  type GoogleFlowSettingsUpdate,
  type GoogleFlowStatus,
  type GoogleFlowVideoModelId,
  type GoogleFlowVideoResolution
} from '../shared/googleFlow';
import { extractFlowProjectId } from './googleFlowChrome';
import { localProcesses } from './localProcesses';
import { spawnProcessTree } from './windowsProcessTree';

const PROFILE_REGEX = /^[A-Za-z0-9_-]{1,64}$/u;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const DEFAULT_STATUS_TIMEOUT_MS = 45_000;
const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60_000;
const DEFAULT_INSTALL_TIMEOUT_MS = 15 * 60_000;
const DEFAULT_GENERATION_TIMEOUT_MS = 15 * 60_000;

export const PINNED_GFLOW_CLI_VERSION = '0.118.0';
export const PINNED_GFLOW_CLI_SPEC = `gflow-cli==${PINNED_GFLOW_CLI_VERSION}`;
/**
 * Pinned Playwright version compatible with gflow-cli==0.118.0 (`playwright<1.66.0,>=1.65.2`).
 * Driver commit `be480cb5adbb37990e8c7042025ae2dedfdc330a` bundles `browsers.json` pinning
 * immutable Chromium revision `1255` (Chrome for Testing `159.0.8154.6`), fetched over HTTPS
 * from `https://cdn.playwright.dev` (with `PLAYWRIGHT_DOWNLOAD_HOST` pinned in env and verified
 * via `playwright install --dry-run chromium` before download). Upgrades require bumping these
 * constants in a reviewed PR.
 */
export const PINNED_PLAYWRIGHT_VERSION = '1.65.3';
export const PINNED_PLAYWRIGHT_SPEC = `playwright==${PINNED_PLAYWRIGHT_VERSION}`;
export const PINNED_PLAYWRIGHT_CHROMIUM_REVISION = '1255';
export const PINNED_PLAYWRIGHT_DOWNLOAD_HOST = 'https://cdn.playwright.dev';
export const GFLOW_INSTALL_HINT =
  `Install uv (https://docs.astral.sh/uv/) and run \`uv tool install ${PINNED_GFLOW_CLI_SPEC} --with ${PINNED_PLAYWRIGHT_SPEC}\` and \`uv tool run --from ${PINNED_PLAYWRIGHT_SPEC} playwright install chromium\`.`;

const settingsFileSchema = z.object({
  profile: z.string().regex(PROFILE_REGEX).default('default'),
  browserVisibility: z.enum(GOOGLE_FLOW_BROWSER_VISIBILITIES).default('auto'),
  projectId: z.string().optional(),
  maxCredits: z.number().int().min(1).max(10000).optional()
});

export const googleFlowSettingsUpdateSchema = z.strictObject({
  profile: z.string().trim().regex(PROFILE_REGEX).optional(),
  browserVisibility: z.enum(GOOGLE_FLOW_BROWSER_VISIBILITIES).optional(),
  projectId: z.string().trim().max(512).nullable().optional(),
  maxCredits: z.number().int().min(1).max(10000).nullable().optional()
});

export type GflowCommandResult = {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
};

export type GflowCommandRunner = (input: {
  readonly executable: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly signal?: AbortSignal;
  readonly timeoutMs: number;
}) => Promise<GflowCommandResult>;

export type GenerationGuard = {
  (): boolean | Promise<boolean>;
  readonly workspaceIsCurrent?: () => boolean;
};

type FlowApproval = {
  readonly settings: GoogleFlowSettings;
  readonly userEmail: string;
  readonly workspaceIsCurrent?: () => boolean;
};

export type GflowVideoGenerateRequest = {
  readonly prompt: string;
  readonly model: GoogleFlowVideoModelId;
  readonly aspectRatio: '16:9' | '9:16';
  readonly durationSeconds?: number;
  readonly resolution?: GoogleFlowVideoResolution;
  readonly initialFramePath?: string;
  readonly endFramePath?: string;
  readonly referenceImagePaths?: readonly string[];
  readonly projectId?: string;
  readonly maxCredits?: number;
  readonly outputDirectory: string;
  readonly outputFilePath?: string;
  readonly approval?: FlowApproval;
};

export type GflowImageGenerateRequest = {
  readonly prompt: string;
  readonly model: GoogleFlowImageModelId;
  readonly aspectRatio: GoogleFlowImageAspect;
  readonly referenceImagePaths?: readonly string[];
  readonly projectId?: string;
  readonly outputDirectory: string;
  readonly outputFilePath?: string;
  readonly approval?: FlowApproval;
};

export type GflowErrorDetails = {
  readonly message: string;
  readonly charged?: 'yes' | 'no' | 'maybe';
  readonly nextAction?: string;
  readonly exitCode?: number | null;
};

const MAX_GFLOW_ERROR_LENGTH = 800;

export function creditSafetySuffix(charged?: 'yes' | 'no' | 'maybe', nextAction?: string): string | undefined {
  if (charged === 'yes') return 'Flow credits were charged for this request.';
  if (charged === 'maybe') return 'Flow credits may have been charged; check your Google Flow project before retrying.';
  if (nextAction === 'reauth') return 'Sign in to Google Flow again in Settings.';
  if (nextAction === 'reconcile') return 'Check your Google Flow project before retrying to avoid spending credits twice.';
  return undefined;
}

export function formatGoogleFlowErrorMessage(
  body: string,
  charged?: 'yes' | 'no' | 'maybe',
  nextAction?: string
): string {
  const trimmedBody = body.trim();
  const suffix = creditSafetySuffix(charged, nextAction);
  if (!suffix) return trimmedBody.slice(0, MAX_GFLOW_ERROR_LENGTH);
  if (trimmedBody.includes(suffix)) {
    const suffixIndex = trimmedBody.indexOf(suffix);
    if (trimmedBody.length <= MAX_GFLOW_ERROR_LENGTH) return trimmedBody;
    const prefixBudget = Math.max(0, MAX_GFLOW_ERROR_LENGTH - suffix.length - 1);
    const prefix = trimmedBody.slice(0, suffixIndex).trim().slice(0, prefixBudget).trimEnd();
    return prefix ? `${prefix} ${suffix}` : suffix;
  }
  const bodyBudget = Math.max(0, MAX_GFLOW_ERROR_LENGTH - suffix.length - 1);
  const clippedBody = trimmedBody.slice(0, bodyBudget).trimEnd();
  return clippedBody ? `${clippedBody} ${suffix}` : suffix;
}

export class GoogleFlowError extends Error {
  readonly charged?: 'yes' | 'no' | 'maybe';
  readonly nextAction?: string;
  readonly exitCode?: number | null;

  constructor(details: GflowErrorDetails) {
    super(formatGoogleFlowErrorMessage(details.message, details.charged, details.nextAction));
    this.name = 'GoogleFlowError';
    if (details.charged !== undefined) this.charged = details.charged;
    if (details.nextAction !== undefined) this.nextAction = details.nextAction;
    if (details.exitCode !== undefined) this.exitCode = details.exitCode;
  }
}

export function buildGflowVideoArgs(input: GflowVideoGenerateRequest, settings: GoogleFlowSettings, outputPath: string): string[] {
  if (!GOOGLE_FLOW_VIDEO_MODEL_IDS.includes(input.model)) {
    throw new GoogleFlowError({ message: 'Choose a supported Google Flow video model.' });
  }
  if (input.endFramePath && !input.initialFramePath) {
    throw new GoogleFlowError({ message: 'Choose a first-frame image when providing an end-frame image.' });
  }
  if (input.initialFramePath && input.referenceImagePaths?.length) {
    throw new GoogleFlowError({ message: 'Choose either frame images or reference images, not both.' });
  }
  const args: string[] = [
    'video', 'generate', input.prompt,
    '--model', input.model,
    '--aspect', input.aspectRatio
  ];
  if (input.durationSeconds !== undefined) {
    args.push('--duration', String(input.durationSeconds));
  }
  if (input.resolution !== undefined && input.model === 'omni-1.2' && GOOGLE_FLOW_VIDEO_RESOLUTIONS.includes(input.resolution)) {
    args.push('--resolution', input.resolution);
  }
  if (input.initialFramePath) {
    args.push('--initial-frame', input.initialFramePath);
  }
  if (input.endFramePath) {
    args.push('--end-frame', input.endFramePath);
  }
  for (const refPath of input.referenceImagePaths ?? []) {
    args.push('--ref', refPath);
  }
  const projectId = input.projectId ?? settings.projectId;
  if (projectId) {
    args.push('--project', projectId);
  }
  const maxCredits = input.maxCredits ?? settings.maxCredits;
  if (maxCredits !== undefined) {
    args.push('--max-credits', String(maxCredits));
  }
  args.push(
    '--browser-visibility', settings.browserVisibility,
    '--profile', settings.profile,
    '--out-file', outputPath,
    '-o', 'json'
  );
  return args;
}

export function buildGflowImageArgs(input: GflowImageGenerateRequest, settings: GoogleFlowSettings, outputPath: string): string[] {
  if (!GOOGLE_FLOW_IMAGE_MODEL_IDS.includes(input.model)) {
    throw new GoogleFlowError({ message: 'Choose a supported Google Flow image model.' });
  }
  if (!GOOGLE_FLOW_IMAGE_ASPECTS.includes(input.aspectRatio)) {
    throw new GoogleFlowError({ message: 'Choose a supported aspect ratio.' });
  }
  const args: string[] = [
    'image', 'generate', input.prompt,
    '--model', input.model,
    '--aspect', input.aspectRatio
  ];
  for (const refPath of input.referenceImagePaths ?? []) {
    args.push('--ref', refPath);
  }
  const projectId = input.projectId ?? settings.projectId;
  if (projectId) {
    args.push('--project', projectId);
  }
  args.push(
    '--browser-visibility', settings.browserVisibility,
    '--profile', settings.profile,
    '--out-file', outputPath,
    '-o', 'json'
  );
  return args;
}

export function parseGflowJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch { /* Look for trailing JSON object in mixed stdout/log lines. */ }
  const lines = trimmed.split(/\r?\n/u);
  for (let start = lines.length - 1; start >= 0; start -= 1) {
    const candidate = lines.slice(start).join('\n').trim();
    if (!candidate.startsWith('{')) continue;
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch { /* Continue scanning upward. */ }
  }
  return null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function parseGflowError(result: GflowCommandResult, fallback: string): GoogleFlowError {
  const payload = parseGflowJson(result.stdout) ?? parseGflowJson(result.stderr);
  const nested = typeof payload?.error === 'object' && payload.error !== null && !Array.isArray(payload.error)
    ? payload.error as Record<string, unknown> : undefined;
  const source = nested ?? payload;
  const rawCharged = asString(source?.charged ?? payload?.charged);
  const charged = rawCharged === 'yes' || rawCharged === 'no' || rawCharged === 'maybe' ? rawCharged : undefined;
  const nextAction = asString(source?.next_action ?? payload?.next_action);
  const detail = asString(source?.message) ?? asString(source?.detail) ?? asString(payload?.detail) ?? asString(payload?.message);
  const hint = asString(source?.remediation_hint) ?? asString(payload?.remediation_hint);

  // Never echo raw unsanitized stderr lines (which may contain Chrome profile paths,
  // cookies, or tokens); rely on structured JSON fields or the sanitized fallback.
  const bodyParts: string[] = [];
  if (detail) {
    bodyParts.push(detail);
  } else if (typeof result.exitCode === 'number' && result.exitCode !== 0) {
    bodyParts.push(`${fallback} (exit code ${result.exitCode})`);
  } else {
    bodyParts.push(fallback);
  }
  if (hint && !bodyParts[0]?.includes(hint)) bodyParts.push(hint);

  return new GoogleFlowError({
    message: bodyParts.join(' '),
    ...(charged ? { charged } : {}),
    ...(nextAction ? { nextAction } : {}),
    exitCode: result.exitCode
  });
}

export function candidateExecutableNames(base: string, platform: NodeJS.Platform): readonly string[] {
  // Windows native process supervisor launches executables directly via CreateProcessW
  // without cmd.exe, so only native PE executables (.exe / bare) are discoverable.
  return platform === 'win32' ? [`${base}.exe`, base] : [base];
}

export function candidateBinaryDirectories(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir()
): readonly string[] {
  const pathImpl = platform === 'win32' ? win32 : posix;
  const sepChar = platform === 'win32' ? ';' : ':';
  const pathDirs = (env.PATH ?? '').split(sepChar).filter(dir => dir.length > 0 && pathImpl.isAbsolute(dir));
  const extra = platform === 'win32'
    ? [
      env.USERPROFILE ? pathImpl.join(env.USERPROFILE, '.local', 'bin') : undefined,
      env.LOCALAPPDATA ? pathImpl.join(env.LOCALAPPDATA, 'uv', 'tools', 'gflow-cli', 'Scripts') : undefined,
      env.USERPROFILE ? pathImpl.join(env.USERPROFILE, '.cargo', 'bin') : undefined,
      env.LOCALAPPDATA ? pathImpl.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links') : undefined
    ]
    : [
      pathImpl.join(home, '.local', 'bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      pathImpl.join(home, '.cargo', 'bin')
    ];
  return [...new Set([...pathDirs, ...extra.filter((dir): dir is string => Boolean(dir && pathImpl.isAbsolute(dir)))])];
}

async function isExecutableFile(filePath: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    await access(filePath, platform === 'win32' ? constants.F_OK : constants.X_OK);
    const stat = await lstat(filePath);
    return stat.isFile() || stat.isSymbolicLink();
  } catch {
    return false;
  }
}

export async function discoverExecutable(
  baseName: string,
  envOverrideKey: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir()
): Promise<string | undefined> {
  const configured = env[envOverrideKey]?.trim();
  if (configured && isAbsolute(configured) && await isExecutableFile(configured, platform)) {
    return configured;
  }
  const names = candidateExecutableNames(baseName, platform);
  for (const directory of candidateBinaryDirectories(env, platform, home)) {
    for (const name of names) {
      const candidate = join(directory, name);
      if (await isExecutableFile(candidate, platform)) return candidate;
    }
  }
  return undefined;
}

export const defaultGflowRunner: GflowCommandRunner = async ({ executable, args, env, signal, timeoutMs }) => {
  if (signal?.aborted) throw new GoogleFlowError({ message: 'Google Flow request was canceled.' });
  localProcesses.assertAvailable();
  const windows = process.platform === 'win32';
  const child = localProcesses.launch(() => windows
    ? spawnProcessTree(executable, [...args], { windowsHide: true, env, stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn(executable, [...args], { detached: true, windowsHide: true, env, stdio: ['pipe', 'pipe', 'pipe'] }), true);
  child.stdin.end();
  child.stdin.on('error', () => undefined);

  return await new Promise<GflowCommandResult>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let totalBytes = 0;
    let settled = false;
    let failure: Error | undefined;

    const finish = (callback: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      callback();
    };

    const terminate = (reason: Error): void => {
      failure ??= reason;
      void localProcesses.terminate(child).catch(() => undefined);
    };

    const onAbort = (): void => {
      terminate(new GoogleFlowError({ message: 'Google Flow request was canceled.', charged: 'maybe', nextAction: 'reconcile' }));
    };

    if (signal?.aborted) {
      onAbort();
    } else {
      signal?.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      terminate(new GoogleFlowError({
        message: 'Google Flow timed out while waiting for the result.',
        charged: 'maybe',
        nextAction: 'reconcile'
      }));
    }, timeoutMs);

    const append = (chunk: Buffer, target: 'stdout' | 'stderr'): void => {
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_OUTPUT_BYTES) {
        terminate(new GoogleFlowError({ message: 'Google Flow returned more output than supported.' }));
        return;
      }
      const text = chunk.toString('utf8');
      if (target === 'stdout') stdout += text;
      else stderr += text;
    };

    child.stdout.on('data', (chunk: Buffer) => append(chunk, 'stdout'));
    child.stderr.on('data', (chunk: Buffer) => append(chunk, 'stderr'));
    child.once('error', error => finish(() => reject(error)));
    child.once('close', exitCode => finish(() => {
      if (failure) reject(failure);
      else resolve({ exitCode, stdout, stderr });
    }));
  });
};

function flowSettingsEqual(left: GoogleFlowSettings, right: GoogleFlowSettings): boolean {
  return left.profile === right.profile
    && left.browserVisibility === right.browserVisibility
    && left.projectId === right.projectId
    && left.maxCredits === right.maxCredits;
}

async function verifyContainedFile(directory: string, filePath: string): Promise<string> {
  const safeDirectory = await realpath(directory);
  const safePath = await realpath(filePath);
  const rel = relative(safeDirectory, safePath);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new GoogleFlowError({ message: 'Google Flow returned a file outside its output folder.' });
  }
  const stat = await lstat(safePath);
  if (!stat.isFile() || stat.size <= 0) {
    throw new GoogleFlowError({ message: 'Google Flow returned an empty output file.' });
  }
  return safePath;
}

function extractOutputFileFromPayload(payload: Record<string, unknown> | null): string | undefined {
  if (!payload) return undefined;
  const direct = asString(payload.out_file) ?? asString(payload.output_path) ?? asString(payload.file) ?? asString(payload.path);
  if (direct) return direct;
  const files = payload.files;
  if (Array.isArray(files)) {
    const first = files.find((item): item is string => typeof item === 'string' && item.trim().length > 0);
    if (first) return first.trim();
  }
  const images = payload.images;
  if (Array.isArray(images)) {
    for (const item of images) {
      if (typeof item === 'object' && item !== null) {
        const file = asString((item as Record<string, unknown>).path ?? (item as Record<string, unknown>).file);
        if (file) return file;
      }
    }
  }
  return undefined;
}

export class GoogleFlowCliService {
  private readonly activeProfiles = new Set<string>();
  private installing = false;
  private cachedSettings: GoogleFlowSettings | undefined;
  private pendingSettingsWrite: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly settingsPath: string,
    private readonly runner: GflowCommandRunner = defaultGflowRunner,
    private readonly findGflow: () => Promise<string | undefined> = () => discoverExecutable('gflow', 'GFLOW_EXECUTABLE_PATH'),
    private readonly findUv: () => Promise<string | undefined> = () => discoverExecutable('uv', 'UV_EXECUTABLE_PATH'),
    private readonly baseEnv: Readonly<Record<string, string | undefined>> = process.env
  ) {}

  private buildEnv(settings: GoogleFlowSettings): Record<string, string | undefined> {
    return {
      ...this.baseEnv,
      DO_NOT_TRACK: '1',
      GFLOW_CLI_TELEMETRY: '0',
      GFLOW_CLI_BROWSER_VISIBILITY: settings.browserVisibility,
      GFLOW_CLI_EXIT_CODES: '2',
      PLAYWRIGHT_DOWNLOAD_HOST: PINNED_PLAYWRIGHT_DOWNLOAD_HOST
    };
  }

  async getSettings(): Promise<GoogleFlowSettings> {
    if (this.cachedSettings) return this.cachedSettings;
    try {
      const raw = JSON.parse(await readFile(this.settingsPath, 'utf8'));
      const parsed = settingsFileSchema.parse(raw);
      const projectId = parsed.projectId ? extractFlowProjectId(parsed.projectId) : undefined;
      this.cachedSettings = {
        profile: parsed.profile,
        browserVisibility: parsed.browserVisibility,
        ...(projectId ? { projectId } : {}),
        ...(parsed.maxCredits !== undefined ? { maxCredits: parsed.maxCredits } : {})
      };
      return this.cachedSettings;
    } catch {
      this.cachedSettings = { ...DEFAULT_GOOGLE_FLOW_SETTINGS };
      return this.cachedSettings;
    }
  }

  async updateSettings(rawInput: unknown): Promise<GoogleFlowSettings> {
    const parsed = googleFlowSettingsUpdateSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new GoogleFlowError({ message: 'Enter valid Google Flow settings.' });
    }
    const update: GoogleFlowSettingsUpdate = parsed.data;
    let nextProjectId: string | undefined | null = update.projectId;
    if (typeof update.projectId === 'string') {
      if (update.projectId.length === 0) {
        nextProjectId = null;
      } else {
        const extracted = extractFlowProjectId(update.projectId);
        if (!extracted) {
          throw new GoogleFlowError({ message: 'Enter a valid Google Flow project URL or UUID, or leave it blank.' });
        }
        nextProjectId = extracted;
      }
    }

    const write = this.pendingSettingsWrite.then(async () => {
      const current = await this.getSettings();
      const next: GoogleFlowSettings = {
        profile: update.profile ?? current.profile,
        browserVisibility: update.browserVisibility ?? current.browserVisibility,
        ...(nextProjectId === null ? {} : nextProjectId !== undefined ? { projectId: nextProjectId } : current.projectId ? { projectId: current.projectId } : {}),
        ...(update.maxCredits === null ? {} : update.maxCredits !== undefined ? { maxCredits: update.maxCredits } : current.maxCredits !== undefined ? { maxCredits: current.maxCredits } : {})
      };
      await mkdir(dirname(this.settingsPath), { recursive: true });
      const temporary = `${this.settingsPath}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(next, null, 2), { flag: 'wx', mode: 0o600 });
        await rename(temporary, this.settingsPath);
      } finally {
        await rm(temporary, { force: true }).catch(() => undefined);
      }
      this.cachedSettings = next;
      return next;
    });
    this.pendingSettingsWrite = write.catch(() => undefined);
    return write;
  }

  private async withProfileLock<T>(profile: string, work: () => Promise<T>): Promise<T> {
    if (this.activeProfiles.has(profile)) {
      throw new GoogleFlowError({
        message: 'Another Google Flow action is already running on this profile. Wait for it to finish before starting a new one.',
        charged: 'no',
        nextAction: 'wait'
      });
    }
    this.activeProfiles.add(profile);
    try {
      return await work();
    } finally {
      this.activeProfiles.delete(profile);
    }
  }

  private async readAuth(gflow: string, settings: GoogleFlowSettings, signal?: AbortSignal) {
    const authResult = await this.runner({
      executable: gflow,
      args: ['auth', 'status', '--profile', settings.profile, '--json'],
      env: this.buildEnv(settings),
      ...(signal ? { signal } : {}),
      timeoutMs: DEFAULT_STATUS_TIMEOUT_MS
    }).catch(() => ({ exitCode: 1, stdout: '', stderr: '' }));
    if (!flowSettingsEqual(settings, await this.getSettings())) {
      throw new GoogleFlowError({ message: 'Google Flow settings changed while checking status. Review the request again.', charged: 'no' });
    }

    const authJson = parseGflowJson(authResult.stdout);
    const authStatusText = asString(authJson?.status);
    const authenticated = authResult.exitCode === 0 && authJson?.authenticated !== false && (
      authStatusText === undefined || authStatusText === 'authenticated' || authStatusText === 'ok' || authJson?.authenticated === true
    );
    const userEmail = asString(authJson?.user_email) ?? asString(authJson?.email);
    return { authResult, authenticated, userEmail };
  }

  async getStatus(options: { readonly checkCredits?: boolean; readonly signal?: AbortSignal } = {}): Promise<GoogleFlowStatus> {
    const settings = { ...(await this.getSettings()) };
    const [gflow, uv] = await Promise.all([this.findGflow(), this.findUv()]);
    if (!gflow) {
      return {
        installed: false,
        uvAvailable: Boolean(uv),
        authenticated: false,
        settings,
        message: uv
          ? 'Install gflow-cli to generate videos and 0-credit Nano Banana images with your Google Flow account.'
          : GFLOW_INSTALL_HINT
      };
    }

    if (this.activeProfiles.has(settings.profile)) {
      return {
        installed: true,
        uvAvailable: Boolean(uv),
        authenticated: true,
        settings,
        message: 'A Google Flow action is currently running on this profile.'
      };
    }

    const env = this.buildEnv(settings);
    const { authResult, authenticated, userEmail } = await this.readAuth(gflow, settings, options.signal);
    if (!authenticated) {
      const authError = parseGflowError(authResult, 'Sign in to Google Flow with Chrome to use your Flow credits.');
      return {
        installed: true,
        uvAvailable: Boolean(uv),
        authenticated: false,
        settings,
        message: authError.message
      };
    }

    let credits: number | null | undefined;
    let creditsError: string | undefined;
    if (options.checkCredits !== false) {
      const creditsResult = await this.runner({
        executable: gflow,
        args: ['credits', 'user', '--profile', settings.profile, '--json'],
        env,
        ...(options.signal ? { signal: options.signal } : {}),
        timeoutMs: DEFAULT_STATUS_TIMEOUT_MS
      }).catch(() => null);
      if (creditsResult && creditsResult.exitCode === 0) {
        const creditsJson = parseGflowJson(creditsResult.stdout);
        credits = asNumber(creditsJson?.credits) ?? asNumber(creditsJson?.balance) ?? null;
      } else if (creditsResult) {
        creditsError = parseGflowError(creditsResult, 'Could not read the current Flow credit balance.').message;
      }
    }

    if (!flowSettingsEqual(settings, await this.getSettings())) {
      throw new GoogleFlowError({ message: 'Google Flow settings changed while checking status. Review the request again.', charged: 'no' });
    }

    return {
      installed: true,
      uvAvailable: Boolean(uv),
      authenticated: true,
      ...(userEmail ? { userEmail } : {}),
      ...(credits !== undefined ? { credits } : {}),
      ...(creditsError ? { creditsError } : {}),
      settings
    };
  }

  async install(signal?: AbortSignal): Promise<GoogleFlowStatus> {
    if (this.installing) {
      throw new GoogleFlowError({ message: 'Google Flow installation is already running.' });
    }
    this.installing = true;
    try {
      const uv = await this.findUv();
      if (!uv) {
        throw new GoogleFlowError({ message: GFLOW_INSTALL_HINT });
      }
      const settings = await this.getSettings();
      const env = this.buildEnv(settings);
      const installResult = await this.runner({
        executable: uv,
        args: ['tool', 'install', '--upgrade', PINNED_GFLOW_CLI_SPEC, '--with', PINNED_PLAYWRIGHT_SPEC],
        env,
        ...(signal ? { signal } : {}),
        timeoutMs: DEFAULT_INSTALL_TIMEOUT_MS
      });
      if (installResult.exitCode !== 0) {
        throw parseGflowError(installResult, 'Could not install gflow-cli with uv.');
      }
      const dryRunResult = await this.runner({
        executable: uv,
        args: ['tool', 'run', '--from', PINNED_PLAYWRIGHT_SPEC, 'playwright', 'install', '--dry-run', 'chromium'],
        env,
        ...(signal ? { signal } : {}),
        timeoutMs: DEFAULT_STATUS_TIMEOUT_MS
      });
      const expectedRevisionToken = `chromium-${PINNED_PLAYWRIGHT_CHROMIUM_REVISION}`;
      const downloadUrls = [...dryRunResult.stdout.matchAll(/Download url:\s*(\S+)/giu)].map(match => match[1]!);
      const validHost = downloadUrls.every(url => url.startsWith(`${PINNED_PLAYWRIGHT_DOWNLOAD_HOST}/`));
      if (dryRunResult.exitCode !== 0 || !dryRunResult.stdout.includes(expectedRevisionToken) || !validHost) {
        throw new GoogleFlowError({
          message: `Playwright Chromium revision check failed (expected ${expectedRevisionToken} from ${PINNED_PLAYWRIGHT_DOWNLOAD_HOST}).`
        });
      }
      const browserResult = await this.runner({
        executable: uv,
        args: ['tool', 'run', '--from', PINNED_PLAYWRIGHT_SPEC, 'playwright', 'install', 'chromium'],
        env,
        ...(signal ? { signal } : {}),
        timeoutMs: DEFAULT_INSTALL_TIMEOUT_MS
      });
      if (browserResult.exitCode !== 0) {
        throw parseGflowError(browserResult, 'gflow-cli was installed, but Playwright Chromium could not be downloaded.');
      }
      return await this.getStatus({ checkCredits: false, ...(signal ? { signal } : {}) });
    } finally {
      this.installing = false;
    }
  }

  async login(signal?: AbortSignal): Promise<GoogleFlowStatus> {
    const gflow = await this.findGflow();
    if (!gflow) {
      throw new GoogleFlowError({ message: 'Install gflow-cli in Settings → Video generation APIs first.' });
    }
    const settings = await this.getSettings();
    return await this.withProfileLock(settings.profile, async () => {
      const result = await this.runner({
        executable: gflow,
        args: ['auth', 'login', '--browser', 'chrome', '--profile', settings.profile],
        env: this.buildEnv(settings),
        ...(signal ? { signal } : {}),
        timeoutMs: DEFAULT_LOGIN_TIMEOUT_MS
      });
      if (result.exitCode !== 0) {
        throw parseGflowError(result, 'Google Flow Chrome sign-in did not complete.');
      }
      return await this.getStatus({ checkCredits: true, ...(signal ? { signal } : {}) });
    });
  }

  // Called inside the profile lock so login cannot change accounts between auth and spawn.
  private async runGeneration(gflow: string, args: string[], settings: GoogleFlowSettings, approval?: FlowApproval, signal?: AbortSignal) {
    if (approval) {
      if (approval.workspaceIsCurrent?.() === false) {
        throw new GoogleFlowError({ message: 'The workspace is no longer active.', charged: 'no' });
      }
      const { authenticated, userEmail } = await this.readAuth(gflow, settings, signal);
      if (!authenticated || !userEmail || userEmail !== approval.userEmail) {
        throw new GoogleFlowError({ message: 'The Google Flow account changed or could not be verified. Review the request again.', charged: 'no' });
      }
      if (approval.workspaceIsCurrent?.() === false) {
        throw new GoogleFlowError({ message: 'The workspace is no longer active.', charged: 'no' });
      }
    }
    return this.runner({
      executable: gflow,
      args,
      env: this.buildEnv(settings),
      ...(signal ? { signal } : {}),
      timeoutMs: DEFAULT_GENERATION_TIMEOUT_MS
    });
  }

  async generateVideo(input: GflowVideoGenerateRequest, signal?: AbortSignal): Promise<{
    readonly filePath: string;
    readonly mediaId?: string;
    readonly projectId?: string;
  }> {
    const gflow = await this.findGflow();
    if (!gflow) {
      throw new GoogleFlowError({ message: 'Install gflow-cli in Settings → Video generation APIs before generating with Google Flow.' });
    }
    const currentSettings = await this.getSettings();
    if (input.approval && !flowSettingsEqual(input.approval.settings, currentSettings)) {
      throw new GoogleFlowError({ message: 'Google Flow settings changed after approval. Review the request again.', charged: 'no' });
    }
    const settings: GoogleFlowSettings = { ...(input.approval?.settings ?? currentSettings) };
    const targetPath = input.outputFilePath ?? join(input.outputDirectory, `flow-${randomUUID()}.mp4`);
    const args = buildGflowVideoArgs(input, settings, targetPath);

    return await this.withProfileLock(settings.profile, async () => {
      const result = await this.runGeneration(gflow, args, settings, input.approval, signal);
      if (result.exitCode !== 0) {
        throw parseGflowError(result, 'Google Flow could not generate the video.');
      }
      const payload = parseGflowJson(result.stdout);
      const candidatePath = await lstat(targetPath).then(() => targetPath, () => extractOutputFileFromPayload(payload));
      if (!candidatePath) {
        throw new GoogleFlowError({
          message: 'Google Flow completed without saving an MP4 file.',
          charged: 'maybe',
          nextAction: 'reconcile'
        });
      }
      const filePath = await verifyContainedFile(input.outputDirectory, candidatePath);
      const mediaId = asString(payload?.media_id) ?? asString(payload?.mediaId);
      const projectId = asString(payload?.project_id) ?? asString(payload?.projectId);
      return {
        filePath,
        ...(mediaId ? { mediaId } : {}),
        ...(projectId ? { projectId } : {})
      };
    });
  }

  async generateImage(input: GflowImageGenerateRequest, signal?: AbortSignal): Promise<{
    readonly filePath: string;
    readonly mediaId?: string;
    readonly projectId?: string;
  }> {
    const gflow = await this.findGflow();
    if (!gflow) {
      throw new GoogleFlowError({ message: 'Install gflow-cli in Settings → Video generation APIs before generating images with Google Flow.' });
    }
    const currentSettings = await this.getSettings();
    if (input.approval && !flowSettingsEqual(input.approval.settings, currentSettings)) {
      throw new GoogleFlowError({ message: 'Google Flow settings changed after approval. Review the request again.', charged: 'no' });
    }
    const settings: GoogleFlowSettings = { ...(input.approval?.settings ?? currentSettings) };
    const targetPath = input.outputFilePath ?? join(input.outputDirectory, `flow-image-${randomUUID()}.png`);
    const args = buildGflowImageArgs(input, settings, targetPath);

    return await this.withProfileLock(settings.profile, async () => {
      const result = await this.runGeneration(gflow, args, settings, input.approval, signal);
      if (result.exitCode !== 0) {
        throw parseGflowError(result, 'Google Flow could not generate the image.');
      }
      const payload = parseGflowJson(result.stdout);
      const candidatePath = await lstat(targetPath).then(() => targetPath, () => extractOutputFileFromPayload(payload));
      if (!candidatePath) {
        throw new GoogleFlowError({ message: 'Google Flow completed without saving an image file.' });
      }
      const filePath = await verifyContainedFile(input.outputDirectory, candidatePath);
      const mediaId = asString(payload?.media_id) ?? asString(payload?.mediaId);
      const projectId = asString(payload?.project_id) ?? asString(payload?.projectId);
      return {
        filePath,
        ...(mediaId ? { mediaId } : {}),
        ...(projectId ? { projectId } : {})
      };
    });
  }
}
