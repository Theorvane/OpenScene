import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ok } from '../src/main/ipcResponses';
import { youtubeOAuthConfig, tiktokOAuthConfig } from '../src/main/publishOAuth';
import { getPublishAdapter } from '../src/main/publishVideo';
import { createPublishingService } from '../src/main/publishingService';
import {
  PublishValidationError, resolvePublishTarget,
  type PublishAccount, type PublishCredentials, type PublishMedia, type PublishPlatform, type PublishTarget, type PublishVideo
} from '../src/shared/publishing';

const platforms = ['youtube', 'instagram', 'tiktok'] as const;
const sample = Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypisom'), Buffer.from('sample-video')]);
let directory: string;
let file: string;

const accountFor = (platform: PublishPlatform): PublishAccount => ({ platform, id: '123456', label: 'Test account' });
const credentialsFor = (platform: PublishPlatform): PublishCredentials => ({ accountId: '123456', label: 'Test account', accessToken: 'fixture-token' });
const videoFor = (platform: PublishPlatform, overrides: Partial<PublishVideo> = {}): PublishVideo => ({
  jobId: 'export-1', accountId: '123456', platform, title: 'Test export', caption: '',
  privacy: 'private', madeForKids: false, ...overrides
});
const targetFor = (platform: PublishPlatform, overrides: Partial<PublishTarget> = {}): PublishTarget => ({
  ...resolvePublishTarget(videoFor(platform)), ...overrides
});
const mediaFor = (overrides: Partial<PublishMedia> = {}): PublishMedia => ({
  kind: 'video', format: 'mp4', mimeType: 'video/mp4', path: file, sizeBytes: sample.length, ...overrides
});

function validationCode(run: () => void): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    expect(error).toBeInstanceOf(PublishValidationError);
    return (error as PublishValidationError).code;
  }
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'openscene-publish-adapters-'));
  file = join(directory, 'result.mp4');
  await writeFile(file, sample);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(directory, { recursive: true, force: true });
});

describe('PublishAdapter contract', () => {
  it('advertises concrete per-platform capabilities and receipt kinds', () => {
    expect(getPublishAdapter('youtube').capabilities(accountFor('youtube'))).toEqual({
      platform: 'youtube', receiptKind: 'uploaded', deliveryMode: 'upload',
      mediaKinds: ['video'], formats: ['mp4'], supportsRefresh: true, supportsReconcile: false, supportsCancel: false
    });
    expect(getPublishAdapter('instagram').capabilities(accountFor('instagram'))).toEqual({
      platform: 'instagram', receiptKind: 'published', deliveryMode: 'immediate-publish',
      mediaKinds: ['video'], formats: ['mp4'], supportsRefresh: false, supportsReconcile: false, supportsCancel: false
    });
    const tiktok = getPublishAdapter('tiktok').capabilities(accountFor('tiktok'));
    expect(tiktok).toEqual({
      platform: 'tiktok', receiptKind: 'remoteDraft', deliveryMode: 'inbox-only',
      mediaKinds: ['video'], formats: ['mp4'], supportsRefresh: true, supportsReconcile: false, supportsCancel: false
    });
    expect(tiktok.receiptKind).not.toBe('published');
  });

  it('rejects unsupported platforms before any network call', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(validationCode(() => getPublishAdapter('threads' as PublishPlatform))).toBe('UNSUPPORTED_PLATFORM');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(platforms)('%s rejects targets resolved for another platform before any network call', platform => {
    const other = platform === 'youtube' ? 'instagram' : 'youtube';
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(validationCode(() => getPublishAdapter(platform).validate(targetFor(other), mediaFor()))).toBe('UNSUPPORTED_PLATFORM');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(platforms)('%s rejects unsupported media kinds and formats before any network call', platform => {
    const adapter = getPublishAdapter(platform);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(validationCode(() => adapter.validate(targetFor(platform), mediaFor({ kind: 'image', format: 'png', mimeType: 'image/png' })))).toBe('UNSUPPORTED_MEDIA_KIND');
    expect(validationCode(() => adapter.validate(targetFor(platform), mediaFor({ format: 'webm', mimeType: 'video/webm' })))).toBe('UNSUPPORTED_MEDIA_FORMAT');
    expect(validationCode(() => adapter.validate(targetFor(platform), mediaFor({ sizeBytes: 0 })))).toBe('INVALID_MEDIA');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects platform-specific target and media violations during validation', () => {
    expect(validationCode(() => getPublishAdapter('youtube').validate(targetFor('youtube', { title: '   ' }), mediaFor()))).toBe('INVALID_TITLE');
    expect(validationCode(() => getPublishAdapter('youtube').validate(targetFor('youtube', { caption: 'a'.repeat(5001) }), mediaFor()))).toBe('CAPTION_TOO_LONG');
    expect(validationCode(() => getPublishAdapter('instagram').validate(targetFor('instagram', { caption: 'a'.repeat(2201) }), mediaFor()))).toBe('CAPTION_TOO_LONG');
    expect(validationCode(() => getPublishAdapter('tiktok').validate(targetFor('tiktok'), mediaFor({ sizeBytes: 4_000_000_001 })))).toBe('FILE_TOO_LARGE');
  });

  it.each(platforms)('%s reports honest reconcile and cancel limits without network calls', async platform => {
    const adapter = getPublishAdapter(platform);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const receipt = { id: 'remote-id', kind: adapter.capabilities(accountFor(platform)).receiptKind };
    await expect(adapter.reconcile(credentialsFor(platform), receipt, new AbortController().signal))
      .resolves.toMatchObject({ state: 'unsupported' });
    await expect(adapter.cancelIfSupported(credentialsFor(platform), receipt, new AbortController().signal))
      .resolves.toMatchObject({ cancelled: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects mismatched media and targets through the publishing service with zero network calls', async () => {
    const store = { setCredential: vi.fn(), getCredentialValue: vi.fn().mockResolvedValue(JSON.stringify(credentialsFor('instagram'))) };
    const exports = { completedOutput: vi.fn().mockResolvedValue(ok(file)) };
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const service = createPublishingService(store, exports, vi.fn(), vi.fn());

    await expect(service.upload(videoFor('instagram', { caption: 'a'.repeat(2201) })))
      .resolves.toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', message: 'Instagram captions are limited to 2200 characters.' } });
    await expect(service.upload({ ...videoFor('youtube'), platform: 'threads' }))
      .resolves.toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(exports.completedOutput).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects a replaced export before refreshing or uploading', async () => {
    await writeFile(file, Buffer.alloc(sample.length, 0x78));
    const store = {
      setCredential: vi.fn(),
      getCredentialValue: vi.fn().mockResolvedValue(JSON.stringify({
        ...credentialsFor('youtube'), refreshToken: 'refresh', clientId: 'client', clientSecret: 'secret', expiresAt: 0
      }))
    };
    const exports = { completedOutput: vi.fn().mockResolvedValue(ok(file)) };
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const service = createPublishingService(store, exports, vi.fn(), vi.fn());

    await expect(service.upload(videoFor('youtube'))).resolves.toEqual({
      ok: false, error: { code: 'EXPORT_RESULT_UNAVAILABLE', message: 'The exported video is not a valid MP4 file.' }
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(store.setCredential).not.toHaveBeenCalled();
  });

  it('rejects an AVIF ftyp brand before refreshing or uploading', async () => {
    await writeFile(file, Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypavif'), Buffer.from('sample-video')]));
    const store = {
      setCredential: vi.fn(),
      getCredentialValue: vi.fn().mockResolvedValue(JSON.stringify({
        ...credentialsFor('youtube'), refreshToken: 'refresh', clientId: 'client', clientSecret: 'secret', expiresAt: 0
      }))
    };
    const exports = { completedOutput: vi.fn().mockResolvedValue(ok(file)) };
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const service = createPublishingService(store, exports, vi.fn(), vi.fn());

    await expect(service.upload(videoFor('youtube'))).resolves.toEqual({
      ok: false, error: { code: 'EXPORT_RESULT_UNAVAILABLE', message: 'The exported video is not a valid MP4 file.' }
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(store.setCredential).not.toHaveBeenCalled();
  });

  it('never echoes malformed OAuth response content over IPC', async () => {
    const sentinel = 'P0C_SENTINEL_OAUTH_SECRET';
    const networkFetch = globalThis.fetch;
    let authorization: URL | undefined;
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async url => {
      expect(url).toBe(youtubeOAuthConfig.token);
      return new Response(`{"access_token": ${sentinel}}`, { status: 200 });
    });
    vi.stubGlobal('fetch', fetch);
    const store = { setCredential: vi.fn(), getCredentialValue: vi.fn() };
    const service = createPublishingService(store, { completedOutput: vi.fn() }, async url => {
      authorization = new URL(url);
      const callback = new URL(authorization.searchParams.get('redirect_uri')!);
      callback.searchParams.set('code', 'fixture-code');
      callback.searchParams.set('state', authorization.searchParams.get('state')!);
      expect((await networkFetch(callback)).status).toBe(200);
    }, vi.fn());

    const result = await service.connect({ platform: 'youtube', clientId: 'client', clientSecret: 'secret' });
    expect(result).toEqual({ ok: false, error: { code: 'PERMISSION_DENIED', message: 'The platform did not return a valid publishing account.' } });
    expect(JSON.stringify(result)).not.toContain(sentinel);
    expect(JSON.stringify(result)).not.toContain('SENTINEL');
    expect(store.setCredential).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('never echoes malformed upload response content over IPC', async () => {
    const sentinel = 'P0C_SENTINEL_UPLOAD_SECRET';
    const store = {
      setCredential: vi.fn(),
      getCredentialValue: vi.fn().mockResolvedValue(JSON.stringify({
        ...credentialsFor('youtube'), expiresAt: Date.now() + 3_600_000
      }))
    };
    const exports = { completedOutput: vi.fn().mockResolvedValue(ok(file)) };
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { Location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=example' } }))
      .mockResolvedValueOnce(new Response(`{"id": ${sentinel}}`, { status: 201 }));
    vi.stubGlobal('fetch', fetch);
    const service = createPublishingService(store, exports, vi.fn(), vi.fn());

    const result = await service.upload(videoFor('youtube'));
    expect(result).toEqual({
      ok: false, error: { code: 'UNKNOWN_ERROR', message: 'The platform did not acknowledge the upload. Check the account before retrying.' }
    });
    expect(JSON.stringify(result)).not.toContain(sentinel);
    expect(JSON.stringify(result)).not.toContain('SENTINEL');
    expect(store.setCredential).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('PublishAdapter account operations', () => {
  it.each(platforms)('%s rejects incomplete connection credentials before any network call', async platform => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(getPublishAdapter(platform).connect({ platform }, { openBrowser: vi.fn(), signal: new AbortController().signal }))
      .rejects.toMatchObject({ name: 'PublishValidationError', code: 'INVALID_CREDENTIALS' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('connects an Instagram professional account and refuses refresh honestly', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ id: '178414', username: 'studio' }))
      .mockResolvedValueOnce(Response.json({ data: [{ quota_usage: 1 }] }));
    vi.stubGlobal('fetch', fetch);
    const adapter = getPublishAdapter('instagram');
    await expect(adapter.connect({ platform: 'instagram', accessToken: 'fixture-token', instagramAccountId: '178414' },
      { openBrowser: vi.fn(), signal: new AbortController().signal }))
      .resolves.toEqual({ accountId: '178414', label: '@studio', accessToken: 'fixture-token' });
    expect(fetch.mock.calls[0]?.[0]).toBe('https://graph.facebook.com/v27.0/178414?fields=id,username');
    expect(fetch.mock.calls[1]?.[0]).toBe('https://graph.facebook.com/v27.0/178414/content_publishing_limit?fields=quota_usage');
    await expect(adapter.refresh(credentialsFor('instagram'), new AbortController().signal)).rejects.toThrow('Reconnect the account');
  });

  it('refreshes YouTube and TikTok tokens through each provider configuration', async () => {
    const cases = [
      { platform: 'youtube' as const, config: youtubeOAuthConfig },
      { platform: 'tiktok' as const, config: tiktokOAuthConfig }
    ];
    for (const { platform, config } of cases) {
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ access_token: 'new-token', refresh_token: 'new-refresh', expires_in: 3600 }));
      vi.stubGlobal('fetch', fetch);
      const refreshed = await getPublishAdapter(platform).refresh({
        ...credentialsFor(platform), refreshToken: 'old-refresh', clientId: 'client', clientSecret: 'secret', expiresAt: 0
      }, new AbortController().signal);
      expect(fetch.mock.calls[0]?.[0]).toBe(config.token);
      expect(fetch.mock.calls[0]?.[1]?.body).toBeInstanceOf(URLSearchParams);
      expect((fetch.mock.calls[0]?.[1]?.body as URLSearchParams).get(config.clientField)).toBe('client');
      expect(refreshed).toMatchObject({ accountId: '123456', accessToken: 'new-token', refreshToken: 'new-refresh', clientId: 'client' });
    }
  });

  it('connects a YouTube channel through OAuth and returns its channel identity', async () => {
    const networkFetch = globalThis.fetch;
    let authorization: URL | undefined;
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url, request) => {
      if (url === youtubeOAuthConfig.token) {
        expect(authorization).toBeDefined();
        return Response.json({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600, scope: youtubeOAuthConfig.scope });
      }
      expect(url).toBe('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true');
      expect(request?.headers).toMatchObject({ Authorization: 'Bearer access' });
      return Response.json({ items: [{ id: 'channel-1', snippet: { title: 'Test Channel' } }] });
    });
    vi.stubGlobal('fetch', fetch);

    await expect(getPublishAdapter('youtube').connect({ platform: 'youtube', clientId: 'client', clientSecret: 'secret' }, {
      openBrowser: async url => {
        authorization = new URL(url);
        const callback = new URL(authorization.searchParams.get('redirect_uri')!);
        callback.searchParams.set('code', 'fixture-code');
        callback.searchParams.set('state', authorization.searchParams.get('state')!);
        expect((await networkFetch(callback)).status).toBe(200);
      },
      signal: AbortSignal.timeout(5000)
    }))
      .resolves.toMatchObject({ accountId: 'channel-1', label: 'Test Channel', accessToken: 'access', refreshToken: 'refresh', clientId: 'client', clientSecret: 'secret' });
  });
});
