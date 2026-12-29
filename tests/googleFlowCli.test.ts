import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildGflowImageArgs,
  buildGflowVideoArgs,
  candidateBinaryDirectories,
  candidateExecutableNames,
  defaultGflowRunner,
  GoogleFlowCliService,
  GoogleFlowError,
  parseGflowError,
  parseGflowJson,
  PINNED_GFLOW_CLI_SPEC,
  PINNED_PLAYWRIGHT_CHROMIUM_REVISION,
  PINNED_PLAYWRIGHT_DOWNLOAD_HOST,
  PINNED_PLAYWRIGHT_SPEC,
  type GflowCommandRunner
} from '../src/main/googleFlowCli';
import { extractFlowProjectId, flowChromeProjectUrl } from '../src/main/googleFlowChrome';
import { localProcesses } from '../src/main/localProcesses';
import { DEFAULT_GOOGLE_FLOW_SETTINGS } from '../src/shared/googleFlow';

const FLOW_UUID = '11111111-2222-4333-a444-555555555555';

describe('Google Flow CLI adapter', () => {
  it('validates Flow URLs and extracts project UUIDs safely', () => {
    expect(flowChromeProjectUrl(`https://labs.google/fx/ko/tools/flow/project/${FLOW_UUID}?source=copy`))
      .toBe(`https://flow.google.com/project/${FLOW_UUID}`);
    expect(extractFlowProjectId(`https://flow.google.com/project/${FLOW_UUID}`)).toBe(FLOW_UUID);
    expect(extractFlowProjectId(FLOW_UUID.toUpperCase())).toBe(FLOW_UUID);
    expect(extractFlowProjectId('not-a-uuid')).toBeUndefined();
    expect(extractFlowProjectId(`https://flow.google.com.evil.test/project/${FLOW_UUID}`)).toBeUndefined();
  });

  it('builds video and image argv cleanly for active Flow models', () => {
    const settings = { ...DEFAULT_GOOGLE_FLOW_SETTINGS, projectId: FLOW_UUID, maxCredits: 20 };
    expect(buildGflowVideoArgs({
      prompt: 'Ocean waves at dawn',
      model: 'veo-lite-lp',
      aspectRatio: '9:16',
      durationSeconds: 8,
      initialFramePath: '/tmp/start.png',
      endFramePath: '/tmp/end.png',
      outputDirectory: '/tmp'
    }, settings, '/tmp/out.mp4')).toEqual([
      'video', 'generate', 'Ocean waves at dawn',
      '--model', 'veo-lite-lp',
      '--aspect', '9:16',
      '--duration', '8',
      '--initial-frame', '/tmp/start.png',
      '--end-frame', '/tmp/end.png',
      '--project', FLOW_UUID,
      '--max-credits', '20',
      '--browser-visibility', 'auto',
      '--profile', 'default',
      '--out-file', '/tmp/out.mp4',
      '-o', 'json'
    ]);

    expect(buildGflowVideoArgs({
      prompt: 'Product macro sweep',
      model: 'omni-1.2',
      aspectRatio: '16:9',
      durationSeconds: 12,
      resolution: '720p',
      referenceImagePaths: ['/tmp/ref1.png', '/tmp/ref2.jpg'],
      outputDirectory: '/tmp'
    }, DEFAULT_GOOGLE_FLOW_SETTINGS, '/tmp/omni.mp4')).toEqual([
      'video', 'generate', 'Product macro sweep',
      '--model', 'omni-1.2',
      '--aspect', '16:9',
      '--duration', '12',
      '--resolution', '720p',
      '--ref', '/tmp/ref1.png',
      '--ref', '/tmp/ref2.jpg',
      '--browser-visibility', 'auto',
      '--profile', 'default',
      '--out-file', '/tmp/omni.mp4',
      '-o', 'json'
    ]);

    expect(buildGflowImageArgs({
      prompt: 'Minimal ceramic lamp',
      model: 'nano2',
      aspectRatio: '1:1',
      referenceImagePaths: ['/tmp/style.png'],
      outputDirectory: '/tmp'
    }, DEFAULT_GOOGLE_FLOW_SETTINGS, '/tmp/image.png')).toEqual([
      'image', 'generate', 'Minimal ceramic lamp',
      '--model', 'nano2',
      '--aspect', '1:1',
      '--ref', '/tmp/style.png',
      '--browser-visibility', 'auto',
      '--profile', 'default',
      '--out-file', '/tmp/image.png',
      '-o', 'json'
    ]);

    expect(() => buildGflowVideoArgs({
      prompt: 'Invalid',
      model: 'veo-lite',
      aspectRatio: '16:9',
      endFramePath: '/tmp/end.png',
      outputDirectory: '/tmp'
    }, DEFAULT_GOOGLE_FLOW_SETTINGS, '/tmp/out.mp4')).toThrow(/first-frame/i);

    expect(() => buildGflowVideoArgs({
      prompt: 'Invalid mix',
      model: 'omni-1.2',
      aspectRatio: '16:9',
      initialFramePath: '/tmp/start.png',
      referenceImagePaths: ['/tmp/ref.png'],
      outputDirectory: '/tmp'
    }, DEFAULT_GOOGLE_FLOW_SETTINGS, '/tmp/out.mp4')).toThrow(/either frame images or reference images/i);
  });

  it('parses trailing JSON payloads and charged error metadata', () => {
    expect(parseGflowJson('WARNING: checking session\n{"credits": 0, "status": "ok"}')).toEqual({ credits: 0, status: 'ok' });

    const error = parseGflowError({
      exitCode: 45,
      stdout: JSON.stringify({
        error: {
          message: 'Quoted 25 credits exceeds max_credits 10.',
          charged: 'no',
          next_action: 'fix_input'
        }
      }),
      stderr: ''
    }, 'Fallback error');
    expect(error).toBeInstanceOf(GoogleFlowError);
    expect(error.charged).toBe('no');
    expect(error.nextAction).toBe('fix_input');
    expect(error.message).toContain('Quoted 25 credits exceeds max_credits 10.');

    const maybeCharged = parseGflowError({
      exitCode: 1,
      stdout: JSON.stringify({ detail: 'Network interrupted', charged: 'maybe', next_action: 'reconcile' }),
      stderr: ''
    }, 'Fallback');
    expect(maybeCharged.charged).toBe('maybe');
    expect(maybeCharged.message).toMatch(/may have been charged/i);

    // Long detail (>800 chars) must truncate the body first and preserve the credit safety warning intact.
    const longDetail = 'X'.repeat(900);
    const truncated = parseGflowError({
      exitCode: 1,
      stdout: JSON.stringify({ detail: longDetail, charged: 'maybe', next_action: 'reconcile' }),
      stderr: ''
    }, 'Fallback');
    expect(truncated.message.length).toBeLessThanOrEqual(800);
    expect(truncated.message).toContain('Flow credits may have been charged; check your Google Flow project before retrying.');

    // Unstructured raw stderr must never leak cookies, tokens, or local Chrome profile paths.
    const rawStderr = parseGflowError({
      exitCode: 2,
      stdout: '',
      stderr: 'Traceback\nAuthorization: Bearer secret-tok cookie=SID=abc /Users/alice/Library/Application Support/Google/Chrome'
    }, 'Google Flow failed.');
    expect(rawStderr.message).toContain('Google Flow failed.');
    expect(rawStderr.message).toContain('exit code 2');
    expect(rawStderr.message).not.toContain('secret-tok');
    expect(rawStderr.message).not.toContain('SID=abc');
    expect(rawStderr.message).not.toContain('Chrome');
  });

  it('discovers cross-platform binary directories for macOS, Windows, and Linux', () => {
    expect(candidateExecutableNames('gflow', 'win32')).toEqual(['gflow.exe', 'gflow']);
    expect(candidateExecutableNames('gflow', 'win32')).not.toContain('gflow.cmd');
    expect(candidateExecutableNames('gflow', 'darwin')).toEqual(['gflow']);
    expect(candidateBinaryDirectories({ PATH: '/usr/bin' }, 'darwin', '/Users/alice'))
      .toEqual(expect.arrayContaining(['/usr/bin', '/Users/alice/.local/bin', '/opt/homebrew/bin', '/usr/local/bin']));
    expect(candidateBinaryDirectories({ PATH: '/usr/bin' }, 'linux', '/home/alice'))
      .toEqual(expect.arrayContaining(['/usr/bin', '/home/alice/.local/bin']));
    const winDirs = candidateBinaryDirectories({
      PATH: 'C:\\Windows\\System32',
      USERPROFILE: 'C:\\Users\\alice',
      LOCALAPPDATA: 'C:\\Users\\alice\\AppData\\Local'
    }, 'win32', 'C:\\Users\\alice');
    expect(winDirs.some(dir => dir.includes('gflow-cli'))).toBe(true);
    expect(winDirs.some(dir => dir.includes('.local'))).toBe(true);
  });

  it('does not spawn gflow when the signal is aborted during executable discovery', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openscene-gflow-abort-'));
    const launchSpy = vi.spyOn(localProcesses, 'launch');
    try {
      const controller = new AbortController();
      let releaseDiscovery!: (value: string | undefined) => void;
      const discovery = new Promise<string | undefined>(resolve => { releaseDiscovery = resolve; });
      const service = new GoogleFlowCliService(join(root, 'settings.json'), defaultGflowRunner, () => discovery, async () => '/bin/uv');
      const status = service.getStatus({ checkCredits: false, signal: controller.signal });
      controller.abort();
      releaseDiscovery('/bin/gflow');
      await expect(status).resolves.toMatchObject({ installed: true, authenticated: false });
      expect(launchSpy).not.toHaveBeenCalled();
    } finally {
      launchSpy.mockRestore();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects video and image launches when approved Flow settings drift before spawn', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openscene-gflow-approval-'));
    try {
      const runner = vi.fn<GflowCommandRunner>(async () => ({ exitCode: 0, stdout: '{}', stderr: '' }));
      const service = new GoogleFlowCliService(join(root, 'settings.json'), runner, async () => '/bin/gflow', async () => '/bin/uv');
      const approved = await service.updateSettings({
        profile: 'default', browserVisibility: 'auto', projectId: FLOW_UUID, maxCredits: 5
      });
      await service.updateSettings({ maxCredits: 9 });
      await expect(service.generateVideo({
        prompt: 'Approved settings drift', model: 'veo-lite', aspectRatio: '16:9', outputDirectory: root, approval: { settings: approved, userEmail: 'first@example.com' }
      })).rejects.toThrow(/settings changed after approval/i);
      await expect(service.generateImage({
        prompt: 'Approved settings drift', model: 'nano2', aspectRatio: '1:1', outputDirectory: root, approval: { settings: approved, userEmail: 'first@example.com' }
      })).rejects.toThrow(/settings changed after approval/i);
      expect(runner).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('holds the image profile lock during account verification and rechecks teardown before spawn', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openscene-flow-lock-'));
    try {
      let active = true;
      let release!: () => void;
      const pending = new Promise<void>(resolve => { release = resolve; });
      const runner = vi.fn<GflowCommandRunner>(async () => {
        await pending;
        return { exitCode: 0, stdout: JSON.stringify({ status: 'authenticated', email: 'first@example.com' }), stderr: '' };
      });
      const cli = new GoogleFlowCliService(join(root, 'settings.json'), runner, async () => '/bin/gflow');
      const generating = cli.generateImage({
        prompt: 'Profile lock', model: 'nano2', aspectRatio: '1:1', outputDirectory: root,
        approval: { settings: DEFAULT_GOOGLE_FLOW_SETTINGS, userEmail: 'first@example.com', workspaceIsCurrent: () => active }
      });
      await vi.waitFor(() => expect(runner).toHaveBeenCalledOnce());
      expect(runner.mock.calls[0]![0].args.slice(0, 2)).toEqual(['auth', 'status']);
      await expect(cli.login()).rejects.toThrow(/already running/i);
      active = false;
      release();
      await expect(generating).rejects.toThrow(/workspace/i);
      expect(runner).toHaveBeenCalledOnce();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('persists settings, reads live status/credits, installs, and enforces profile lock and output containment', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openscene-gflow-cli-test-'));
    try {
      const settingsPath = join(root, 'google-flow-settings.json');
      const runner = vi.fn<GflowCommandRunner>(async ({ executable, args, env }) => {
        expect(env.GFLOW_CLI_TELEMETRY).toBe('0');
        expect(env.DO_NOT_TRACK).toBe('1');
        expect(env.PLAYWRIGHT_DOWNLOAD_HOST).toBe(PINNED_PLAYWRIGHT_DOWNLOAD_HOST);
        if (executable === '/bin/uv' && args[0] === 'tool' && args[1] === 'install') {
          return { exitCode: 0, stdout: 'installed', stderr: '' };
        }
        if (executable === '/bin/uv' && args[0] === 'tool' && args[1] === 'run' && args.includes('--dry-run')) {
          return {
            exitCode: 0,
            stdout: `browser: chromium version 159.0.8154.6\n  Install location: /cache/chromium-${PINNED_PLAYWRIGHT_CHROMIUM_REVISION}\n  Download url: ${PINNED_PLAYWRIGHT_DOWNLOAD_HOST}/builds/chromium/${PINNED_PLAYWRIGHT_CHROMIUM_REVISION}/chromium.zip`,
            stderr: ''
          };
        }
        if (executable === '/bin/uv' && args[0] === 'tool' && args[1] === 'run') {
          return { exitCode: 0, stdout: 'chromium installed', stderr: '' };
        }
        if (args[0] === 'auth' && args[1] === 'status') {
          return { exitCode: 0, stdout: JSON.stringify({ status: 'authenticated', user_email: 'creator@example.com' }), stderr: '' };
        }
        if (args[0] === 'credits' && args[1] === 'user') {
          return { exitCode: 0, stdout: JSON.stringify({ credits: 9985 }), stderr: '' };
        }
        if (args[0] === 'video' && args[1] === 'generate') {
          const outIndex = args.indexOf('--out-file');
          const outFile = args[outIndex + 1]!;
          await writeFile(outFile, Buffer.from('fake-mp4-bytes'));
          return { exitCode: 0, stdout: JSON.stringify({ status: 'completed', media_id: 'media-123', out_file: outFile }), stderr: '' };
        }
        if (args[0] === 'image' && args[1] === 'generate') {
          const outIndex = args.indexOf('--out-file');
          const outFile = args[outIndex + 1]!;
          await writeFile(outFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]));
          return { exitCode: 0, stdout: JSON.stringify({ status: 'completed', media_id: 'img-123', out_file: outFile }), stderr: '' };
        }
        return { exitCode: 1, stdout: '', stderr: 'unexpected command' };
      });

      const service = new GoogleFlowCliService(settingsPath, runner, async () => '/bin/gflow', async () => '/bin/uv');
      const updated = await service.updateSettings({
        browserVisibility: 'headed',
        projectId: `https://flow.google.com/project/${FLOW_UUID}`,
        maxCredits: 15
      });
      expect(updated).toEqual({
        profile: 'default',
        browserVisibility: 'headed',
        projectId: FLOW_UUID,
        maxCredits: 15
      });

      const status = await service.getStatus({ checkCredits: true });
      expect(status).toMatchObject({
        installed: true,
        uvAvailable: true,
        authenticated: true,
        userEmail: 'creator@example.com',
        credits: 9985,
        settings: updated
      });

      await service.install();
      expect(runner.mock.calls.some(([call]) =>
        call.executable === '/bin/uv'
        && call.args.includes(PINNED_GFLOW_CLI_SPEC)
        && call.args.includes('--with')
        && call.args.includes(PINNED_PLAYWRIGHT_SPEC)
      )).toBe(true);
      expect(runner.mock.calls.some(([call]) =>
        call.executable === '/bin/uv'
        && call.args.includes('--from')
        && call.args.includes(PINNED_PLAYWRIGHT_SPEC)
        && call.args.includes('--dry-run')
        && call.args.includes('chromium')
      )).toBe(true);
      expect(runner.mock.calls.some(([call]) =>
        call.executable === '/bin/uv'
        && call.args.includes('--from')
        && call.args.includes(PINNED_PLAYWRIGHT_SPEC)
        && !call.args.includes('--dry-run')
        && call.args.includes('chromium')
      )).toBe(true);

      // Refuse Chromium download if --dry-run reports an unexpected browser revision.
      const mismatchRunner = vi.fn<GflowCommandRunner>(async ({ args }) => {
        if (args[1] === 'install') return { exitCode: 0, stdout: 'installed', stderr: '' };
        if (args.includes('--dry-run')) return { exitCode: 0, stdout: 'Install location: /cache/chromium-9999', stderr: '' };
        return { exitCode: 0, stdout: 'should not run', stderr: '' };
      });
      const mismatchService = new GoogleFlowCliService(settingsPath, mismatchRunner, async () => '/bin/gflow', async () => '/bin/uv');
      await expect(mismatchService.install()).rejects.toThrow(/revision check failed/i);
      expect(mismatchRunner.mock.calls.some(([call]) => call.args.includes('playwright') && !call.args.includes('--dry-run'))).toBe(false);

      const video = await service.generateVideo({
        prompt: 'A quiet rainstorm over neon streets',
        model: 'veo-lite-lp',
        aspectRatio: '16:9',
        durationSeconds: 6,
        outputDirectory: root
      });
      expect(video.mediaId).toBe('media-123');
      expect(video.filePath.startsWith(root) || video.filePath.includes('openscene-gflow-cli-test-')).toBe(true);

      const image = await service.generateImage({
        prompt: 'Minimal studio still life',
        model: 'nano2',
        aspectRatio: '16:9',
        outputDirectory: root
      });
      expect(image.mediaId).toBe('img-123');

      // Escape check: refuse output file outside outputDirectory.
      const escapedFile = join(tmpdir(), `openscene-escape-${Date.now()}.mp4`);
      await writeFile(escapedFile, Buffer.from('escape'));
      try {
        const escapeService = new GoogleFlowCliService(settingsPath, async () => ({
          exitCode: 0,
          stdout: JSON.stringify({ files: [escapedFile] }),
          stderr: ''
        }), async () => '/bin/gflow', async () => '/bin/uv');
        await expect(escapeService.generateVideo({
          prompt: 'Escape test',
          model: 'veo-lite',
          aspectRatio: '16:9',
          outputDirectory: root
        })).rejects.toThrow(/outside its output folder/i);
      } finally {
        await rm(escapedFile, { force: true }).catch(() => undefined);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
