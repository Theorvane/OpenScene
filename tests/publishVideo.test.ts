import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INSTAGRAM_API, getPublishAdapter } from '../src/main/publishVideo';
import { createPublishingService } from '../src/main/publishingService';
import { ok } from '../src/main/ipcResponses';
import { authorizePublishAccount, tiktokOAuthConfig, youtubeOAuthConfig } from '../src/main/publishOAuth';
import { resolvePublishTarget, type PublishCredentials, type PublishMedia, type PublishVideo } from '../src/shared/publishing';

let directory: string;
let file: string;
const sample = Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypisom'), Buffer.from('sample-video')]);
const account: PublishCredentials = { accountId: '123456', label: 'Test account', accessToken: 'fixture-token' };
const input: PublishVideo = {
  jobId: 'export-1', accountId: account.accountId, platform: 'youtube', title: 'Test export', caption: '',
  privacy: 'private', madeForKids: false
};
const manifest: PublishMedia = { kind: 'video', format: 'mp4', mimeType: 'video/mp4', path: '', sizeBytes: sample.length };

async function deliver(platform: PublishVideo['platform'], request: PublishVideo = input, credentials = account) {
  const adapter = getPublishAdapter(platform);
  const target = resolvePublishTarget({ ...request, platform });
  const media = { ...manifest, path: file };
  adapter.validate(target, media);
  const upload = { target, media, credentials, signal: new AbortController().signal };
  const session = await adapter.prepareUpload(upload);
  const transfer = await adapter.transfer(upload, session);
  return adapter.submit(upload, session, transfer);
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'openscene-publish-'));
  file = join(directory, 'result.mp4');
  await writeFile(file, sample);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(directory, { recursive: true, force: true });
});

describe('export delivery', () => {
  it('uploads the MP4 to the YouTube session with the selected audience and visibility', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { headers: { Location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=example' } }))
      .mockImplementationOnce(async (_, request) => {
        expect(request?.method).toBe('PUT');
        expect(Buffer.from(await new Response(request?.body).arrayBuffer())).toEqual(sample);
        return Response.json({ id: 'youtube-id' }, { status: 201 });
      });
    vi.stubGlobal('fetch', fetch);

    await expect(deliver('youtube')).resolves.toEqual({ id: 'youtube-id', kind: 'uploaded' });
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({
      snippet: { title: 'Test export' }, status: { privacyStatus: 'private', selfDeclaredMadeForKids: false }
    });
  });

  it('rejects an upload URL outside of its platform', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { headers: { Location: 'https://example.com/receive' } }));
    vi.stubGlobal('fetch', fetch);

    await expect(deliver('youtube')).rejects.toThrow('unsupported upload host');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('delivers the complete TikTok upload as an inbox remote draft', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ data: { publish_id: 'draft-id', upload_url: 'https://open-upload.tiktokapis.com/video/?upload_id=example' }, error: { code: 'ok' } }))
      .mockResolvedValueOnce(new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', fetch);

    await expect(deliver('tiktok', { ...input, platform: 'tiktok' })).resolves.toEqual({ id: 'draft-id', kind: 'remoteDraft' });
    expect(fetch.mock.calls[0]?.[0]).toBe('https://open.tiktokapis.com/v2/post/publish/inbox/video/init/');
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({ method: 'PUT', headers: { 'Content-Range': `bytes 0-${sample.length - 1}/${sample.length}` } });
    expect(Buffer.from(fetch.mock.calls[1]?.[1]?.body as Uint8Array)).toEqual(sample);
  });

  it.each(['FINISHED', 'ERROR'])('publishes an Instagram container only after successful processing (%s)', async status => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ id: 'container-id', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/container-id' }))
      .mockImplementationOnce(async (_, request) => {
        expect(Buffer.from(await new Response(request?.body).arrayBuffer())).toEqual(sample);
        return Response.json({ success: true });
      })
      .mockResolvedValueOnce(Response.json({ status_code: status }))
      .mockResolvedValueOnce(Response.json({ id: 'reel-id' }));
    vi.stubGlobal('fetch', fetch);

    const receipt = deliver('instagram', { ...input, platform: 'instagram' });
    if (status === 'FINISHED') {
      await expect(receipt).resolves.toEqual({ id: 'reel-id', kind: 'published' });
      expect(fetch.mock.calls[3]?.[0]).toBe(`${INSTAGRAM_API}/123456/media_publish`);
      expect(JSON.parse(String(fetch.mock.calls[3]?.[1]?.body))).toEqual({ creation_id: 'container-id' });
    } else {
      await expect(receipt).rejects.toThrow('did not finish processing');
      expect(fetch).toHaveBeenCalledTimes(3);
    }
  });

  it('accepts an Instagram container already marked PUBLISHED without publishing again', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ id: 'container-id', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/container-id' }))
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(Response.json({ status_code: 'PUBLISHED' }));
    vi.stubGlobal('fetch', fetch);

    await expect(deliver('instagram', { ...input, platform: 'instagram' }))
      .resolves.toEqual({ id: 'container-id', kind: 'published' });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/media_publish'))).toBe(false);
  });

  it('keeps the Instagram container ID when the media_publish response is lost', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ id: 'container-id', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/container-id' }))
      .mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(Response.json({ status_code: 'FINISHED' }))
      .mockRejectedValueOnce(new TypeError('fetch failed'));
    vi.stubGlobal('fetch', fetch);

    const error = await deliver('instagram', { ...input, platform: 'instagram' }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('container-id');
    expect((error as Error).message).toContain('Check Instagram before retrying');
    expect((error as Error).message).not.toContain('fetch failed');
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/media_publish'))).toHaveLength(1);
  });

  it('checks the confirmed account before any network calls and saves the local MP4 independently', async () => {
    const saved = join(directory, 'chosen.mp4');
    const store = { setCredential: vi.fn(), getCredentialValue: vi.fn().mockResolvedValue(JSON.stringify({ ...account, accountId: 'other-id' })) };
    const exports = { completedOutput: vi.fn().mockResolvedValue(ok(file)) };
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const service = createPublishingService(store, exports, vi.fn(), async () => saved);

    await expect(service.upload(input)).resolves.toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(fetch).not.toHaveBeenCalled();
    await expect(service.saveFile({ jobId: input.jobId, name: input.title })).resolves.toEqual(ok({ saved: true }));
    expect(await readFile(saved)).toEqual(sample);
  });
});

describe('desktop publishing login', () => {
  const oauthConfigs = { youtube: youtubeOAuthConfig, tiktok: tiktokOAuthConfig } as const;
  it.each(['youtube', 'tiktok'] as const)('exchanges a valid %s callback using provider PKCE', async platform => {
    const config = oauthConfigs[platform];
    const networkFetch = globalThis.fetch;
    let authorization: URL | undefined;
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url, request) => {
      expect(url).toBe(config.token);
      expect(authorization).toBeDefined();
      const params = request?.body as URLSearchParams;
      expect(params.get('code')).toBe('fixture-code');
      expect(params.get('redirect_uri')).toBe(authorization?.searchParams.get('redirect_uri'));
      const challenge = createHash('sha256').update(params.get('code_verifier')!).digest(config.challengeEncoding);
      expect(authorization?.searchParams.get('code_challenge')).toBe(challenge);
      return Response.json({ access_token: 'fixture', refresh_token: 'refresh', scope: config.scope });
    });
    vi.stubGlobal('fetch', fetch);

    await expect(authorizePublishAccount(config, { clientId: 'client', clientSecret: 'secret' }, async url => {
      authorization = new URL(url);
      const callback = new URL(authorization.searchParams.get('redirect_uri')!);
      expect(callback.hostname).toBe('127.0.0.1');
      callback.searchParams.set('code', 'fixture-code');
      callback.searchParams.set('state', 'invalid');
      expect((await networkFetch(callback)).status).toBe(400);
      expect(fetch).not.toHaveBeenCalled();
      callback.searchParams.set('state', authorization.searchParams.get('state')!);
      expect((await networkFetch(callback)).status).toBe(200);
    }, AbortSignal.timeout(5000))).resolves.toMatchObject({ access_token: 'fixture' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
