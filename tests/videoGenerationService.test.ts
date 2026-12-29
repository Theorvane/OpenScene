import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleFlowCliService, GoogleFlowError, type GflowCommandRunner } from '../src/main/googleFlowCli';
import { CloudVideoError, VideoGenerationService, cloudVideoShotSchema, validateCloudVideoShot, type CloudVideoApprovalRequest } from '../src/main/videoGenerationService';
import { publicVideoResultUrl } from '../src/main/reaGenerationDownload';
import { DEFAULT_GOOGLE_FLOW_SETTINGS, type GoogleFlowStatus } from '../src/shared/googleFlow';
import type { CloudVideoShot, VideoGenerationApiProviderId } from '../src/shared/videoGeneration';

function fixture(
  confirmGeneration = vi.fn(async (_request: CloudVideoApprovalRequest): Promise<boolean | (() => boolean | Promise<boolean>)> => true)
) {
  const keys = new Map<string, string>();
  const store = {
    getCredentialValue: vi.fn(async (id: string) => keys.get(id)),
    setCredential: vi.fn(async (id: string, key: string) => { keys.set(id, key); })
  };
  const file = {
    readFile: vi.fn(async () => Buffer.from('png')),
    close: vi.fn(async () => {})
  };
  const assets = { openPlaybackSource: vi.fn(async () => ({ file, mimeType: 'image/png', byteLength: 3 })) };
  const download = vi.fn(async () => 100);
  const service = new VideoGenerationService(store, assets as never, download, 0, undefined, confirmGeneration);
  const connect = async (provider: VideoGenerationApiProviderId) => {
    const result = await service.configure({ kind: 'connect', provider, apiKey: 'fixture-key' });
    if (!result.ok) throw new Error(result.error.message);
    return result.value.find(item => item.provider === provider)!;
  };
  return { store, service, connect, download, assets, file, confirmGeneration };
}

type FlowChange = 'projectId' | 'profile' | 'email' | 'clearedCap';
function changeFlowSettings(status: GoogleFlowStatus, change: FlowChange): void {
  const mutable = status as unknown as {
    userEmail?: string;
    settings: { profile: string; projectId?: string; maxCredits?: number };
  };
  if (change === 'projectId') mutable.settings.projectId = 'flow-project-b';
  else if (change === 'profile') mutable.settings.profile = 'other-profile';
  else if (change === 'email') mutable.userEmail = 'second@example.com';
  else delete mutable.settings.maxCredits;
}
function flowFixture(
  confirmGeneration = vi.fn(async (_request: CloudVideoApprovalRequest): Promise<boolean | (() => boolean | Promise<boolean>)> => true)
) {
  const base = fixture(confirmGeneration);
  const status: GoogleFlowStatus = {
    installed: true,
    uvAvailable: true,
    authenticated: true,
    userEmail: 'first@example.com',
    settings: { profile: 'default', browserVisibility: 'auto', projectId: 'flow-project-a', maxCredits: 5 }
  };
  const googleFlow = {
    getStatus: vi.fn(async (): Promise<GoogleFlowStatus> => structuredClone(status)),
    generateVideo: vi.fn(async () => ({ filePath: '/tmp/out.mp4', mediaId: 'flow-media-77' }))
  };
  const service = new VideoGenerationService(base.store, base.assets as never, base.download, 0, googleFlow, confirmGeneration);
  return { ...base, service, googleFlow, confirmGeneration, status };
}

afterEach(() => vi.unstubAllGlobals());

describe('video generation connections', () => {
  it('exposes connection details without the saved API key and invalidates changed credentials', async () => {
    const { service, connect } = fixture();
    const old = await connect('byteplus');
    const replacement = await connect('byteplus');
    expect(replacement.id).not.toBe(old.id);
    expect(JSON.stringify(await service.connections())).not.toContain('fixture-key');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(service.render('project', { provider: 'byteplus', connectionId: old.id, model: 'dreamina-seedance-2-5-260628',
      format: 'landscape', durationSeconds: 5, approved: true }, 'A scene', 'out.mp4', new AbortController().signal, vi.fn(), vi.fn()))
      .rejects.toThrow('Refresh the video generation connection');
    expect(fetch).not.toHaveBeenCalled();
    await expect(service.configure({ kind: 'disconnect', provider: 'byteplus' })).resolves.toEqual({ ok: true, value: [] });
  });

  it('rejects a video account disconnect during the final workspace read', async () => {
    const f = fixture();
    const connection = await f.connect('byteplus');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    let release!: (active: boolean) => void;
    const pending = new Promise<boolean>(resolve => { release = resolve; });
    const guard = vi.fn().mockResolvedValueOnce(true).mockReturnValueOnce(pending);
    f.confirmGeneration.mockResolvedValueOnce(guard);
    const rendering = f.service.render('project', {
      provider: 'byteplus', connectionId: connection.id, model: 'dreamina-seedance-2-5-260628',
      format: 'landscape', durationSeconds: 5, approved: true
    }, 'Disconnect', 'out.mp4', new AbortController().signal, vi.fn(), vi.fn());
    await vi.waitFor(() => expect(guard).toHaveBeenCalledTimes(2));
    await f.service.configure({ kind: 'disconnect', provider: 'byteplus' });
    release(true);
    await expect(rendering).rejects.toThrow(/connection changed/i);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('requires explicit approval in the main process and rejects local result URLs', () => {
    expect(cloudVideoShotSchema.safeParse({}).success).toBe(false);
    expect(cloudVideoShotSchema.safeParse({
      provider: 'luma', connectionId: 'bbff342c-03cc-44be-924b-999f9648d097', model: 'ray-2', format: 'landscape', durationSeconds: 5
    }).success).toBe(false);
    for (const url of ['https://127.0.0.1/out.mp4', 'http://example.com/out.mp4', 'https://user:secret@example.com/out.mp4']) {
      expect(() => publicVideoResultUrl(url)).toThrow('RESULT_URL_REJECTED');
    }
  });

  it('requires main-owned confirmation before cloud video submission even with renderer approved: true', async () => {
    const { service, connect, confirmGeneration } = fixture(vi.fn(async () => false));
    const connection = await connect('byteplus');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(service.render('project', {
      provider: 'byteplus', connectionId: connection.id, model: 'dreamina-seedance-2-5-260628',
      format: 'landscape', durationSeconds: 5, approved: true
    }, 'A scene', 'out.mp4', new AbortController().signal, vi.fn(), vi.fn()))
      .rejects.toThrow(/cancelled or not approved/i);
    expect(confirmGeneration).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      projectId: 'project', provider: 'BytePlus ModelArk', model: expect.stringContaining('Seedance'),
      input: 'A scene', cost: expect.stringMatching(/Unknown/i)
    }));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not reuse consent when the cloud video connection changes while confirmation is pending', async () => {
    let release!: (value: boolean) => void;
    const confirmation = new Promise<boolean>(resolve => { release = resolve; });
    const confirmGeneration = vi.fn(async () => confirmation);
    const { service, connect } = fixture(confirmGeneration);
    const connection = await connect('byteplus');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const rendering = service.render('project', {
      provider: 'byteplus', connectionId: connection.id, model: 'dreamina-seedance-2-5-260628',
      format: 'landscape', durationSeconds: 5, approved: true
    }, 'Changed connection', 'out.mp4', new AbortController().signal, vi.fn(), vi.fn());
    await vi.waitFor(() => expect(confirmGeneration).toHaveBeenCalledOnce());
    await service.configure({ kind: 'connect', provider: 'byteplus', apiKey: 'rotated-key' });
    release(true);
    await expect(rendering).rejects.toThrow(/connection changed/i);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not submit when the request is cancelled during confirmation', async () => {
    let release!: (value: boolean) => void;
    const confirmation = new Promise<boolean>(resolve => { release = resolve; });
    const confirmGeneration = vi.fn(async () => confirmation);
    const { service, connect } = fixture(confirmGeneration);
    const connection = await connect('byteplus');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    const rendering = service.render('project', {
      provider: 'byteplus', connectionId: connection.id, model: 'dreamina-seedance-2-5-260628',
      format: 'landscape', durationSeconds: 5, approved: true
    }, 'Cancelled request', 'out.mp4', controller.signal, vi.fn(), vi.fn());
    await vi.waitFor(() => expect(confirmGeneration).toHaveBeenCalledOnce());
    controller.abort();
    release(true);
    await expect(rendering).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['byteplus', 'dreamina-seedance-2-5-260628', 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks',
      { status: 'succeeded', content: { video_url: 'https://example.com/video.mp4' } }],
    ['runway', 'gen4.5', 'https://api.dev.runwayml.com/v1/text_to_video',
      { status: 'SUCCEEDED', output: ['https://example.com/video.mp4'] }],
    ['luma', 'ray-2', 'https://api.lumalabs.ai/dream-machine/v1/generations/video',
      { state: 'completed', assets: { video: 'https://example.com/video.mp4' } }]
  ] as const)('submits once, polls and downloads the %s result', async (provider, model, endpoint, final) => {
    const { service, connect, download, assets, file, confirmGeneration } = fixture();
    const connection = await connect(provider);
    const image = provider === 'byteplus';
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ id: 'fixture-task' }, { status: 201 }));
    if (provider === 'runway') fetch.mockResolvedValueOnce(Response.json({ status: 'RUNNING', progress: 0.53 }));
    fetch.mockResolvedValueOnce(Response.json(final));
    vi.stubGlobal('fetch', fetch);
    const progress = vi.fn();
    const onTaskId = vi.fn();
    const input: CloudVideoShot = { provider, connectionId: connection.id, model, format: 'portrait', durationSeconds: 5,
      ...(image ? { referenceAssetId: 'first-frame' } : {}), approved: true };
    const signal = new AbortController().signal;

    await service.render('project', input, 'A scene', 'out.mp4', signal, progress, onTaskId);
    expect(confirmGeneration).toHaveBeenCalledOnce();
    expect(confirmGeneration).toHaveBeenCalledWith(expect.objectContaining({
      transmission: expect.stringMatching(new RegExp(
        `Duration 5s; format ${image ? 'adaptive \\(matches first frame\\)' : 'portrait \\(9:16\\)'}; resolution 720p${image ? '; inputs: first-frame asset first-frame' : ''}`, 'u'
      ))
    }));
    if (image) expect(confirmGeneration.mock.calls[0]?.[0].transmission).toContain('format adaptive');
    const [url, request] = fetch.mock.calls[0]!;
    expect(url).toBe(endpoint);
    expect(request).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer fixture-key' } });
    const body = JSON.parse(String(request?.body));
    if (provider === 'byteplus') {
      expect(body).toMatchObject({ ratio: 'adaptive', duration: 5, content: [
        { type: 'text', text: 'A scene' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,cG5n' }, role: 'first_frame' }
      ] });
      expect(assets.openPlaybackSource).toHaveBeenCalledWith('project', 'first-frame');
      expect(file.close).toHaveBeenCalledOnce();
    }
    if (provider === 'runway') {
      expect(body).toMatchObject({ ratio: '720:1280', promptText: 'A scene', duration: 5 });
      expect(progress).toHaveBeenCalledWith(53);
      expect(request?.headers).toMatchObject({ 'X-Runway-Version': '2024-11-06' });
    }
    if (provider === 'luma') expect(body).toMatchObject({ aspect_ratio: '9:16', prompt: 'A scene', duration: '5s' });
    expect(fetch.mock.calls.filter(([, args]) => args?.method === 'POST')).toHaveLength(1);
    expect(onTaskId).toHaveBeenCalledWith('fixture-task');
    expect(download).toHaveBeenCalledWith('https://example.com/video.mp4', 'out.mp4', signal);
  });

  it('does not reuse consent when the Google Flow account changes while confirmation is pending', async () => {
    const { store, assets, download } = fixture();
    const status = {
      installed: true, uvAvailable: true, authenticated: true, userEmail: 'first@example.com',
      settings: DEFAULT_GOOGLE_FLOW_SETTINGS
    };
    const googleFlow = {
      getStatus: vi.fn()
        .mockResolvedValueOnce(status)
        .mockResolvedValueOnce({ ...status, userEmail: 'second@example.com' }),
      generateVideo: vi.fn(async () => ({ filePath: '/tmp/out.mp4', mediaId: 'flow-media-77' }))
    };
    const confirmGeneration = vi.fn(async () => true);
    const service = new VideoGenerationService(store, assets as never, download, 0, googleFlow, confirmGeneration);
    await expect(service.render('project', {
      provider: 'google-flow', connectionId: 'google-flow', model: 'veo-lite',
      format: 'landscape', durationSeconds: 8, approved: true
    }, 'Account changed', '/tmp/out.mp4', new AbortController().signal, vi.fn(), vi.fn()))
      .rejects.toThrow(/connection changed/i);
    expect(confirmGeneration).toHaveBeenCalledOnce();
    expect(googleFlow.generateVideo).not.toHaveBeenCalled();
  });

  it.each(['projectId', 'profile', 'email', 'clearedCap'] as const)(
    'rejects Flow settings changes during video confirmation: %s',
    async change => {
      const f = flowFixture();
      f.confirmGeneration.mockImplementationOnce(async () => {
        changeFlowSettings(f.status, change);
        return true;
      });
      await expect(f.service.render('project', {
        provider: 'google-flow', connectionId: 'google-flow', model: 'veo-lite',
        format: 'landscape', durationSeconds: 8, approved: true
      }, 'Settings changed in dialog', '/tmp/out.mp4', new AbortController().signal, vi.fn(), vi.fn()))
        .rejects.toThrow(/connection changed before generation/i);
      expect(f.confirmGeneration).toHaveBeenCalledOnce();
      expect(f.googleFlow.generateVideo).not.toHaveBeenCalled();
    }
  );

  it.each(['projectId', 'profile', 'email', 'clearedCap'] as const)(
    'rejects Flow settings changes during video frame preparation: %s',
    async change => {
      const f = flowFixture();
      const originalOpen = f.assets.openPlaybackSource.getMockImplementation()!;
      f.assets.openPlaybackSource.mockImplementation(async () => {
        changeFlowSettings(f.status, change);
        return originalOpen();
      });
      await expect(f.service.render('project', {
        provider: 'google-flow', connectionId: 'google-flow', model: 'veo-lite',
        format: 'landscape', durationSeconds: 8, referenceAssetId: 'first-frame', approved: true
      }, 'Settings changed during preparation', '/tmp/out.mp4', new AbortController().signal, vi.fn(), vi.fn()))
        .rejects.toThrow(/connection changed before generation/i);
      expect(f.googleFlow.generateVideo).not.toHaveBeenCalled();
    }
  );

  it.each(['profile', 'projectId', 'maxCredits'] as const)(
    'rejects Flow settings changed while the final auth status check is pending: %s',
    async change => {
      const root = await mkdtemp(join(tmpdir(), 'openscene-flow-auth-race-'));
    try {
      const settingsPath = join(root, 'google-flow-settings.json');
      let authCalls = 0;
      let releaseAuth!: () => void;
      const authGate = new Promise<void>(resolve => { releaseAuth = resolve; });
      let markAuthPending!: () => void;
      const authStarted = new Promise<void>(resolve => { markAuthPending = resolve; });
      const launches: string[][] = [];
      const runner = vi.fn<GflowCommandRunner>(async ({ args }) => {
        if (args[0] === 'auth' && args[1] === 'status') {
          authCalls += 1;
          if (authCalls === 2) { markAuthPending(); await authGate; }
          return { exitCode: 0, stdout: JSON.stringify({ status: 'authenticated', user_email: 'first@example.com' }), stderr: '' };
        }
        if (args[0] === 'video' && args[1] === 'generate') {
          launches.push([...args]);
          return { exitCode: 0, stdout: JSON.stringify({ status: 'completed', media_id: 'flow-media' }), stderr: '' };
        }
        return { exitCode: 1, stdout: '', stderr: 'unexpected command' };
      });
      const cli = new GoogleFlowCliService(settingsPath, runner, async () => '/bin/gflow', async () => '/bin/uv');
      await cli.updateSettings({
        profile: 'default', browserVisibility: 'auto', projectId: '11111111-2222-4333-a444-555555555555', maxCredits: 12
      });
      const service = new VideoGenerationService(
        { getCredentialValue: vi.fn(), setCredential: vi.fn() } as never,
        { openPlaybackSource: vi.fn() } as never,
        vi.fn(),
        0,
        cli,
        vi.fn(async () => true)
      );
      const rendering = service.render('project', {
        provider: 'google-flow', connectionId: 'google-flow', model: 'veo-lite',
        format: 'landscape', durationSeconds: 8, approved: true
      }, 'Auth race', join(root, 'out.mp4'), new AbortController().signal, vi.fn(), vi.fn());
      await authStarted;
      if (change === 'profile') await cli.updateSettings({ profile: 'other' });
      else if (change === 'projectId') await cli.updateSettings({ projectId: '22222222-2222-4333-a444-555555555555' });
      else await cli.updateSettings({ maxCredits: null });
      releaseAuth();
      await expect(rendering).rejects.toThrow(/connection changed|settings changed/i);
      expect(launches).toHaveLength(0);
      expect(runner.mock.calls.some(([call]) => call.args[0] === 'video' || call.args[0] === 'image')).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
  );

  it.each(['same-profile login', 'missing email', 'workspace teardown'])(
    'blocks Flow video dispatch after %s during CLI discovery',
    async change => {
      const root = await mkdtemp(join(tmpdir(), 'openscene-flow-discovery-'));
      try {
        let email = 'first@example.com';
        let active = true;
        let release!: (path: string) => void;
        const pending = new Promise<string>(resolve => { release = resolve; });
        const discover = vi.fn(async () => '/bin/gflow')
          .mockResolvedValueOnce('/bin/gflow').mockResolvedValueOnce('/bin/gflow').mockReturnValueOnce(pending);
        const runner = vi.fn<GflowCommandRunner>(async ({ args }) => {
          if (args[1] === 'login') email = 'second@example.com';
          return { exitCode: 0, stdout: JSON.stringify({ status: 'authenticated', user_email: email }), stderr: '' };
        });
        const cli = new GoogleFlowCliService(join(root, 'settings.json'), runner, discover, async () => '/bin/uv');
        const f = fixture();
        const guard = Object.assign(async () => active, { workspaceIsCurrent: () => active });
        const service = new VideoGenerationService(f.store, f.assets as never, f.download, 0, cli, async () => guard);
        const rendering = service.render('project', {
          provider: 'google-flow', connectionId: 'google-flow', model: 'veo-lite',
          format: 'landscape', durationSeconds: 8, approved: true
        }, 'Discovery race', join(root, 'out.mp4'), new AbortController().signal, vi.fn(), vi.fn());
        await vi.waitFor(() => expect(discover).toHaveBeenCalledTimes(3));
        if (change === 'same-profile login') await cli.login();
        else if (change === 'missing email') email = '   ';
        else active = false;
        release('/bin/gflow');
        await expect(rendering).rejects.toThrow(change === 'workspace teardown' ? /workspace/i : /account/i);
        expect(runner.mock.calls.some(([call]) => call.args.includes('generate'))).toBe(false);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  );

  it('stops before provider launch when the workspace guard turns false during status refresh', async () => {
    const f = flowFixture();
    let active = true;
    f.confirmGeneration.mockImplementationOnce(async () => () => active);
    f.googleFlow.getStatus
      .mockResolvedValueOnce(structuredClone(f.status))
      .mockImplementationOnce(async () => {
        active = false;
        return structuredClone(f.status);
      });
    await expect(f.service.render('project', {
      provider: 'google-flow', connectionId: 'google-flow', model: 'veo-lite',
      format: 'landscape', durationSeconds: 8, approved: true
    }, 'Workspace lost', '/tmp/out.mp4', new AbortController().signal, vi.fn(), vi.fn()))
      .rejects.toThrow(/workspace is no longer active/i);
    expect(f.googleFlow.generateVideo).not.toHaveBeenCalled();
  });

  it('stops before provider launch when cancelled during the Flow status refresh', async () => {
    const controller = new AbortController();
    const f = flowFixture();
    f.googleFlow.getStatus
      .mockResolvedValueOnce(structuredClone(f.status))
      .mockImplementationOnce(async () => {
        controller.abort();
        return structuredClone(f.status);
      });
    await expect(f.service.render('project', {
      provider: 'google-flow', connectionId: 'google-flow', model: 'veo-lite',
      format: 'landscape', durationSeconds: 8, approved: true
    }, 'Cancelled during status refresh', '/tmp/out.mp4', controller.signal, vi.fn(), vi.fn()))
      .rejects.toThrow();
    expect(f.confirmGeneration).toHaveBeenCalledOnce();
    expect(f.googleFlow.generateVideo).not.toHaveBeenCalled();
  });

  it('includes duration, format, resolution, and frame identities in Flow consent matching the submitted request', async () => {
    const f = flowFixture();
    await f.service.render('project', {
      provider: 'google-flow', connectionId: 'google-flow', model: 'omni-1.2',
      format: 'landscape', durationSeconds: 6, resolution: '360p',
      referenceAssetId: 'first-asset', endReferenceAssetId: 'end-asset', approved: true
    }, 'Detailed Flow shot', '/tmp/out.mp4', new AbortController().signal, vi.fn(), vi.fn());
    expect(f.confirmGeneration).toHaveBeenCalledOnce();
    expect(f.confirmGeneration).toHaveBeenCalledWith(expect.objectContaining({
      transmission: expect.stringMatching(
        /first@example\.com \(profile default\).*destination project: flow-project-a.*Duration 6s; format landscape \(16:9\); resolution 360p; inputs: first-frame asset first-asset, end-frame asset end-asset/u
      ),
      cost: expect.stringMatching(/Effective credit cap: 5 Flow credits \(from Flow settings\)/u)
    }));
    expect(f.googleFlow.generateVideo).toHaveBeenCalledWith(expect.objectContaining({
      model: 'omni-1.2',
      aspectRatio: '16:9',
      durationSeconds: 6,
      resolution: '360p',
      initialFramePath: expect.stringMatching(/first\.png$/u),
      endFramePath: expect.stringMatching(/end\.png$/u)
    }), expect.any(AbortSignal));
  });

  it('shows distinct consent details for 4-second and 30-second Seedance requests', async () => {
    const confirmGeneration = vi.fn(async (_request: CloudVideoApprovalRequest) => false);
    const { service, connect } = fixture(confirmGeneration);
    const connection = await connect('byteplus');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    for (const durationSeconds of [4, 30]) {
      await expect(service.render('project', {
        provider: 'byteplus', connectionId: connection.id, model: 'dreamina-seedance-2-5-260628',
        format: 'portrait', durationSeconds, approved: true
      }, 'Seedance shot', 'out.mp4', new AbortController().signal, vi.fn(), vi.fn()))
        .rejects.toThrow(/cancelled or not approved/i);
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(confirmGeneration).toHaveBeenCalledTimes(2);
    const first = confirmGeneration.mock.calls[0]![0].transmission;
    const second = confirmGeneration.mock.calls[1]![0].transmission;
    expect(first).toContain('Duration 4s; format portrait (9:16); resolution 720p');
    expect(second).toContain('Duration 30s; format portrait (9:16); resolution 720p');
    expect(first).not.toBe(second);
  });

  it('exposes authenticated Google Flow connections and routes google-flow renders through gflow-cli', async () => {
    const { store, assets, file, download } = fixture();
    const googleFlow = {
      getStatus: vi.fn(async () => ({
        installed: true,
        uvAvailable: true,
        authenticated: true,
        userEmail: 'ultra@example.com',
        settings: DEFAULT_GOOGLE_FLOW_SETTINGS
      })),
      generateVideo: vi.fn(async () => ({ filePath: '/tmp/out.mp4', mediaId: 'flow-media-77' }))
    };
    const confirmGeneration = vi.fn(async () => true);
    const service = new VideoGenerationService(store, assets as never, download, 0, googleFlow, confirmGeneration);
    expect(await service.connections()).toEqual({
      ok: true,
      value: [{ provider: 'google-flow', id: 'google-flow', label: 'ultra@example.com' }]
    });

    expect(() => validateCloudVideoShot({
      provider: 'google-flow', connectionId: 'google-flow', model: 'veo-lite', format: 'landscape', durationSeconds: 5, approved: true
    }, 'Unsupported 5s duration')).toThrow();
    expect(() => validateCloudVideoShot({
      provider: 'google-flow', connectionId: 'google-flow', model: 'omni-1.2', format: 'landscape', durationSeconds: 12,
      referenceAssetId: 'start', endReferenceAssetId: 'end', approved: true
    }, 'Exceeds 10s end-frame cap')).toThrow(/10 seconds/);

    const progress = vi.fn();
    const onTaskId = vi.fn();
    await service.render('project', {
      provider: 'google-flow',
      connectionId: 'google-flow',
      model: 'veo-lite-lp',
      format: 'portrait',
      durationSeconds: 8,
      referenceAssetId: 'start-img',
      endReferenceAssetId: 'end-img',
      maxCredits: 5,
      approved: true
    }, 'Slow dolly zoom', '/tmp/out.mp4', new AbortController().signal, progress, onTaskId);

    expect(confirmGeneration).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project',
      provider: 'Google Flow (Flow credits)',
      model: expect.stringContaining('Veo 3.1 Lite'),
      input: 'Slow dolly zoom',
      transmission: expect.stringMatching(/ultra@example\.com \(profile default\).*Duration 8s; format portrait \(9:16\); resolution provider default; inputs: first-frame asset start-img, end-frame asset end-img/i),
      cost: expect.stringMatching(/0 Flow credits on Ultra.*Effective credit cap: 5 Flow credits \(requested\)/i)
    }));
    expect(googleFlow.generateVideo).toHaveBeenCalledWith(expect.objectContaining({
      prompt: 'Slow dolly zoom',
      model: 'veo-lite-lp',
      aspectRatio: '9:16',
      durationSeconds: 8,
      maxCredits: 5,
      initialFramePath: expect.stringMatching(/first\.png$/),
      endFramePath: expect.stringMatching(/end\.png$/),
      outputFilePath: '/tmp/out.mp4'
    }), expect.any(AbortSignal));
    expect(onTaskId).toHaveBeenCalledWith('flow-media-77');
    expect(progress).toHaveBeenCalledWith(100);
    expect(file.close).toHaveBeenCalledTimes(2);
    expect(confirmGeneration).toHaveBeenCalledTimes(1);

    // Propagates charged/nextAction metadata and non-truncatable credit warning onto CloudVideoError.
    googleFlow.generateVideo.mockRejectedValueOnce(new GoogleFlowError({
      message: 'Network dropped after submission.',
      charged: 'maybe',
      nextAction: 'reconcile'
    }));
    try {
      await service.render('project', {
        provider: 'google-flow',
        connectionId: 'google-flow',
        model: 'veo-lite',
        format: 'landscape',
        durationSeconds: 8,
        approved: true
      }, 'Retry safety check', '/tmp/out-fail.mp4', new AbortController().signal, progress, onTaskId);
      expect.unreachable('expected CloudVideoError');
    } catch (error) {
      expect(error).toBeInstanceOf(CloudVideoError);
      const cloudError = error as CloudVideoError;
      expect(cloudError.charged).toBe('maybe');
      expect(cloudError.nextAction).toBe('reconcile');
      expect(cloudError.message).toContain('Flow credits may have been charged; check your Google Flow project before retrying.');
    }
  });
});
