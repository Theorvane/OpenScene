import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import {
  PublishOperationError,
  PublishValidationError,
  type PublishAdapter,
  type PublishCancelResult,
  type PublishCapabilities,
  type PublishPlatform,
  type PublishReceipt,
  type PublishReconcileResult,
  type PublishTransferResult,
  type PublishUploadRequest,
  type PublishUploadSession
} from '../shared/publishing';
import { authorizePublishAccount, requestPublishToken, tiktokOAuthConfig, youtubeOAuthConfig } from './publishOAuth';

export const INSTAGRAM_API = 'https://graph.facebook.com/v27.0';
const tikTokApi = 'https://open.tiktokapis.com/v2';

async function platformJson<T>(url: string, schema: z.ZodType<T>, options: RequestInit): Promise<T> {
  const response = await fetch(url, { ...options, redirect: 'error' });
  if (!response.ok) {
    await response.body?.cancel();
    throw new PublishOperationError(`The platform rejected the request (HTTP ${response.status}). Check account authorization and video requirements.`);
  }
  return schema.parse(await response.json());
}

const itemId = z.string().regex(/^[\w~.-]{1,200}$/u);
const identifier = z.string().regex(/^[\w.-]{1,200}$/u);
const idResponse = z.object({ id: itemId });
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const json = (payload: object) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });

function uploadUrl(candidate: string, domains: readonly string[]): string {
  const url = URL.parse(candidate);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || !domains.includes(url.hostname)) {
    throw new PublishOperationError('The platform returned an unsupported upload host.');
  }
  return url.href;
}

function sendFile(url: string, filePath: string, options: RequestInit): Promise<Response> {
  const stream = createReadStream(filePath);
  const request: RequestInit & { duplex: 'half' } = {
    ...options, redirect: 'error', body: Readable.toWeb(stream) as unknown as ReadableStream, duplex: 'half'
  };
  return fetch(url, request).finally(() => stream.destroy());
}

const youtubeAdapter: PublishAdapter = {
  platform: 'youtube',
  async connect(input, { openBrowser, signal }) {
    if (input.platform !== 'youtube') throw new PublishValidationError('UNSUPPORTED_PLATFORM', 'This adapter only connects YouTube accounts.');
    if (!input.clientId || !input.clientSecret) throw new PublishValidationError('INVALID_CREDENTIALS', 'Provide the developer app client ID and client secret.');
    const token = await authorizePublishAccount(youtubeOAuthConfig, { clientId: input.clientId, clientSecret: input.clientSecret }, openBrowser, signal);
    const profile = await platformJson('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
      z.object({ items: z.array(z.object({ id: identifier, snippet: z.object({ title: z.string().min(1).max(200) }) })).min(1).max(1) }),
      { headers: bearer(token.access_token), signal });
    const channel = profile.items[0]!;
    if (!token.refresh_token) throw new PublishOperationError('The platform did not grant offline access. Reconnect and approve the requested permissions.');
    return {
      accountId: channel.id, label: channel.snippet.title, accessToken: token.access_token,
      refreshToken: token.refresh_token, expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000,
      clientId: input.clientId, clientSecret: input.clientSecret
    };
  },
  async refresh(credentials, signal) {
    if (!credentials.clientId || !credentials.clientSecret || !credentials.refreshToken) throw new PublishOperationError('Reconnect the publishing account.');
    const token = await requestPublishToken(youtubeOAuthConfig, { clientId: credentials.clientId, clientSecret: credentials.clientSecret },
      { grant_type: 'refresh_token', refresh_token: credentials.refreshToken }, signal);
    return {
      ...credentials, accessToken: token.access_token, refreshToken: token.refresh_token ?? credentials.refreshToken,
      expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000
    };
  },
  capabilities() {
    return {
      platform: 'youtube', receiptKind: 'uploaded', deliveryMode: 'upload',
      mediaKinds: ['video'], formats: ['mp4'], supportsRefresh: true, supportsReconcile: false, supportsCancel: false
    };
  },
  validate(target, media) {
    if (target.platform !== 'youtube') throw new PublishValidationError('UNSUPPORTED_PLATFORM', 'This adapter only accepts YouTube targets.');
    if (media.kind !== 'video') throw new PublishValidationError('UNSUPPORTED_MEDIA_KIND', 'YouTube publishing accepts video media only.');
    if (media.format !== 'mp4' || media.mimeType !== 'video/mp4') throw new PublishValidationError('UNSUPPORTED_MEDIA_FORMAT', 'YouTube publishing requires an MP4 video.');
    if (media.sizeBytes <= 0) throw new PublishValidationError('INVALID_MEDIA', 'The exported video is empty.');
    if (target.title.trim().length < 1 || target.title.length > 100) throw new PublishValidationError('INVALID_TITLE', 'YouTube titles must be between 1 and 100 characters.');
    if (target.caption.length > 5000) throw new PublishValidationError('CAPTION_TOO_LONG', 'YouTube descriptions are limited to 5000 characters.');
  },
  async prepareUpload({ target, media, credentials, signal }: PublishUploadRequest): Promise<PublishUploadSession> {
    if (target.platform !== 'youtube') throw new PublishValidationError('UNSUPPORTED_PLATFORM', 'This adapter only accepts YouTube targets.');
    const body = json({
      snippet: { title: target.title, description: target.caption },
      status: { privacyStatus: target.privacy, selfDeclaredMadeForKids: target.madeForKids }
    });
    const session = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet%2Cstatus', {
      method: 'POST', signal, redirect: 'error', body: body.body,
      headers: { ...bearer(credentials.accessToken), ...body.headers, 'X-Upload-Content-Length': String(media.sizeBytes), 'X-Upload-Content-Type': 'video/mp4' }
    });
    const location = session.headers.get('location');
    await session.body?.cancel();
    if (!session.ok || !location) throw new PublishOperationError(`YouTube could not start the upload (HTTP ${session.status}).`);
    return { platform: 'youtube', uploadUrl: uploadUrl(location, ['www.googleapis.com', 'upload.youtube.com']) };
  },
  async transfer(request, session): Promise<PublishTransferResult> {
    if (!session.uploadUrl) throw new PublishOperationError('YouTube upload session is missing an upload URL.');
    const result = await sendFile(session.uploadUrl, request.media.path, {
      method: 'PUT', signal: request.signal,
      headers: { ...bearer(request.credentials.accessToken), 'Content-Type': 'video/mp4', 'Content-Length': String(request.media.sizeBytes) }
    });
    if (!result.ok) {
      await result.body?.cancel();
      throw new PublishOperationError(`YouTube upload failed (HTTP ${result.status}). Check YouTube Studio before retrying.`);
    }
    return { platform: 'youtube', remoteId: idResponse.parse(await result.json()).id };
  },
  async submit(_request, _session, transfer): Promise<PublishReceipt> {
    if (!transfer.remoteId) throw new PublishOperationError('YouTube did not return a video ID.');
    return { id: transfer.remoteId, kind: 'uploaded' };
  },
  async reconcile(): Promise<PublishReconcileResult> {
    return { state: 'unsupported', detail: 'YouTube upload receipts do not support status reconciliation in this adapter.' };
  },
  async cancelIfSupported(): Promise<PublishCancelResult> {
    return { cancelled: false, detail: 'YouTube uploads cannot be cancelled with the configured permissions.' };
  }
};

const instagramAdapter: PublishAdapter = {
  platform: 'instagram',
  async connect(input, { signal }) {
    if (input.platform !== 'instagram') throw new PublishValidationError('UNSUPPORTED_PLATFORM', 'This adapter only connects Instagram accounts.');
    if (!input.accessToken || !input.instagramAccountId) throw new PublishValidationError('INVALID_CREDENTIALS', 'Enter an Instagram professional account ID and a Facebook user access token.');
    const options = { headers: bearer(input.accessToken), signal };
    const profile = await platformJson(`${INSTAGRAM_API}/${input.instagramAccountId}?fields=id,username`,
      z.object({ id: identifier, username: z.string().trim().min(1).max(128) }), options);
    await platformJson(`${INSTAGRAM_API}/${profile.id}/content_publishing_limit?fields=quota_usage`,
      z.object({ data: z.array(z.object({ quota_usage: z.number() })).min(1) }), options);
    return { accountId: profile.id, label: '@' + profile.username, accessToken: input.accessToken };
  },
  async refresh() {
    throw new PublishOperationError('Instagram access tokens cannot be refreshed in OpenScene. Reconnect the account with a current Facebook user access token.');
  },
  capabilities() {
    return {
      platform: 'instagram', receiptKind: 'published', deliveryMode: 'immediate-publish',
      mediaKinds: ['video'], formats: ['mp4'], supportsRefresh: false, supportsReconcile: false, supportsCancel: false
    };
  },
  validate(target, media) {
    if (target.platform !== 'instagram') throw new PublishValidationError('UNSUPPORTED_PLATFORM', 'This adapter only accepts Instagram targets.');
    if (media.kind !== 'video') throw new PublishValidationError('UNSUPPORTED_MEDIA_KIND', 'Instagram Reels publishing accepts video media only.');
    if (media.format !== 'mp4' || media.mimeType !== 'video/mp4') throw new PublishValidationError('UNSUPPORTED_MEDIA_FORMAT', 'Instagram Reels publishing requires an MP4 video.');
    if (media.sizeBytes <= 0) throw new PublishValidationError('INVALID_MEDIA', 'The exported video is empty.');
    if (target.caption.length > 2200) throw new PublishValidationError('CAPTION_TOO_LONG', 'Instagram captions are limited to 2200 characters.');
  },
  async prepareUpload({ target, credentials, signal }): Promise<PublishUploadSession> {
    if (target.platform !== 'instagram') throw new PublishValidationError('UNSUPPORTED_PLATFORM', 'This adapter only accepts Instagram targets.');
    const container = json({ media_type: 'REELS', upload_type: 'resumable', caption: target.caption });
    const { id, uri } = await platformJson(`${INSTAGRAM_API}/${encodeURIComponent(credentials.accountId)}/media`,
      idResponse.extend({ uri: z.string() }),
      { method: 'POST', signal, body: container.body, headers: { ...bearer(credentials.accessToken), ...container.headers } });
    return { platform: 'instagram', remoteId: id, uploadUrl: uploadUrl(uri, ['rupload.facebook.com']) };
  },
  async transfer({ media, credentials, signal }, session): Promise<PublishTransferResult> {
    if (!session.uploadUrl) throw new PublishOperationError('Instagram upload session is missing an upload URL.');
    const uploaded = await sendFile(session.uploadUrl, media.path, {
      method: 'POST', signal,
      headers: {
        Authorization: `OAuth ${credentials.accessToken}`, offset: '0', file_size: String(media.sizeBytes),
        'Content-Length': String(media.sizeBytes), 'Content-Type': 'application/octet-stream'
      }
    });
    if (!uploaded.ok) {
      await uploaded.body?.cancel();
      throw new PublishOperationError(`Instagram upload failed (HTTP ${uploaded.status}).`);
    }
    const uploadResult = z.object({ success: z.boolean() }).parse(await uploaded.json());
    if (!uploadResult.success) throw new PublishOperationError('Instagram did not accept the video.');
    return { platform: 'instagram' };
  },
  async submit({ credentials, signal }, session): Promise<PublishReceipt> {
    if (!session.remoteId) throw new PublishOperationError('Instagram upload session is missing a container ID.');
    const containerId = session.remoteId;
    const headers = bearer(credentials.accessToken);
    const accountPath = `${INSTAGRAM_API}/${encodeURIComponent(credentials.accountId)}`;
    for (let attempt = 0; attempt < 6; attempt++) {
      if (attempt > 0) await delay(60_000, undefined, { signal });
      const status = await platformJson(`${INSTAGRAM_API}/${containerId}?fields=status_code`,
        z.object({ status_code: z.enum(['EXPIRED', 'ERROR', 'FINISHED', 'IN_PROGRESS', 'PUBLISHED']) }), { headers, signal });
      if (status.status_code === 'PUBLISHED') return { id: containerId, kind: 'published' };
      if (status.status_code === 'FINISHED') {
        const publish = json({ creation_id: containerId });
        try {
          const result = await platformJson(`${accountPath}/media_publish`, idResponse,
            { method: 'POST', signal, body: publish.body, headers: { ...headers, ...publish.headers } });
          return { id: result.id, kind: 'published' };
        } catch {
          throw new PublishOperationError(`Instagram did not confirm whether Reel container ${containerId} was published. Check Instagram before retrying; do not publish this Reel again.`);
        }
      }
      if (status.status_code !== 'IN_PROGRESS') throw new PublishOperationError(`Instagram did not finish processing Reel container ${containerId} (${status.status_code}).`);
    }
    throw new PublishOperationError(`Instagram is still processing Reel container ${containerId}. Check Instagram before retrying.`);
  },
  async reconcile(): Promise<PublishReconcileResult> {
    return { state: 'unsupported', detail: 'Instagram Reel receipts do not support status reconciliation in this adapter.' };
  },
  async cancelIfSupported(): Promise<PublishCancelResult> {
    return { cancelled: false, detail: 'Instagram Reels cannot be cancelled after media publishing starts.' };
  }
};

const tiktokAdapter: PublishAdapter = {
  platform: 'tiktok',
  async connect(input, { openBrowser, signal }) {
    if (input.platform !== 'tiktok') throw new PublishValidationError('UNSUPPORTED_PLATFORM', 'This adapter only connects TikTok accounts.');
    if (!input.clientId || !input.clientSecret) throw new PublishValidationError('INVALID_CREDENTIALS', 'Provide the developer app client ID and client secret.');
    const token = await authorizePublishAccount(tiktokOAuthConfig, { clientId: input.clientId, clientSecret: input.clientSecret }, openBrowser, signal);
    const profile = await platformJson('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name',
      z.object({ data: z.object({ user: z.object({ open_id: identifier, display_name: z.string().min(1).max(200) }) }) }),
      { headers: bearer(token.access_token), signal });
    if (!token.refresh_token) throw new PublishOperationError('The platform did not grant offline access. Reconnect and approve the requested permissions.');
    return {
      accountId: profile.data.user.open_id, label: profile.data.user.display_name, accessToken: token.access_token,
      refreshToken: token.refresh_token, expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000,
      clientId: input.clientId, clientSecret: input.clientSecret
    };
  },
  async refresh(credentials, signal) {
    if (!credentials.clientId || !credentials.clientSecret || !credentials.refreshToken) throw new PublishOperationError('Reconnect the publishing account.');
    const token = await requestPublishToken(tiktokOAuthConfig, { clientId: credentials.clientId, clientSecret: credentials.clientSecret },
      { grant_type: 'refresh_token', refresh_token: credentials.refreshToken }, signal);
    return {
      ...credentials, accessToken: token.access_token, refreshToken: token.refresh_token ?? credentials.refreshToken,
      expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000
    };
  },
  capabilities(): PublishCapabilities {
    return {
      platform: 'tiktok', receiptKind: 'remoteDraft', deliveryMode: 'inbox-only',
      mediaKinds: ['video'], formats: ['mp4'], supportsRefresh: true, supportsReconcile: false, supportsCancel: false
    };
  },
  validate(target, media) {
    if (target.platform !== 'tiktok') throw new PublishValidationError('UNSUPPORTED_PLATFORM', 'This adapter only accepts TikTok targets.');
    if (media.kind !== 'video') throw new PublishValidationError('UNSUPPORTED_MEDIA_KIND', 'TikTok inbox delivery accepts video media only.');
    if (media.format !== 'mp4' || media.mimeType !== 'video/mp4') throw new PublishValidationError('UNSUPPORTED_MEDIA_FORMAT', 'TikTok inbox delivery requires an MP4 video.');
    if (media.sizeBytes <= 0) throw new PublishValidationError('INVALID_MEDIA', 'The exported video is empty.');
    if (media.sizeBytes > 4_000_000_000) throw new PublishValidationError('FILE_TOO_LARGE', 'TikTok supports files up to 4 GB.');
  },
  async prepareUpload({ target, media, credentials, signal }: PublishUploadRequest): Promise<PublishUploadSession> {
    if (target.platform !== 'tiktok') throw new PublishValidationError('UNSUPPORTED_PLATFORM', 'This adapter only accepts TikTok targets.');
    const chunkSize = Math.min(media.sizeBytes, 16_000_000);
    const chunks = Math.floor(media.sizeBytes / chunkSize);
    const body = json({ source_info: { source: 'FILE_UPLOAD', video_size: media.sizeBytes, chunk_size: chunkSize, total_chunk_count: chunks } });
    const session = await platformJson(`${tikTokApi}/post/publish/inbox/video/init/`, z.object({
      data: z.object({ publish_id: itemId, upload_url: z.string() }).optional(),
      error: z.object({ code: z.string().regex(/^[a-z0-9_]{1,80}$/u) })
    }), { method: 'POST', signal, body: body.body, headers: { ...bearer(credentials.accessToken), ...body.headers } });
    if (!session.data || session.error.code !== 'ok') throw new PublishOperationError(`TikTok could not start the upload (${session.error.code}).`);
    return {
      platform: 'tiktok', remoteId: session.data.publish_id,
      uploadUrl: uploadUrl(session.data.upload_url, ['open-upload.tiktokapis.com', 'upload.us.tiktokapis.com'])
    };
  },
  async transfer({ media, signal }, session): Promise<PublishTransferResult> {
    if (!session.uploadUrl) throw new PublishOperationError('TikTok upload session is missing an upload URL.');
    const chunkSize = Math.min(media.sizeBytes, 16_000_000);
    const chunks = Math.floor(media.sizeBytes / chunkSize);
    const file = await open(media.path, 'r');
    try {
      for (let index = 0; index < chunks; index++) {
        signal.throwIfAborted();
        const start = index * chunkSize;
        const length = index === chunks - 1 ? media.sizeBytes - start : chunkSize;
        const chunk = Buffer.alloc(length);
        let read = 0;
        while (read < length) {
          const { bytesRead } = await file.read(chunk, read, length - read, start + read);
          if (!bytesRead) throw new PublishOperationError('The exported video ended before the upload finished.');
          read += bytesRead;
        }
        const uploaded = await fetch(session.uploadUrl, {
          method: 'PUT', signal, redirect: 'error',
          body: new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
          headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(length), 'Content-Range': `bytes ${start}-${start + length - 1}/${media.sizeBytes}` }
        });
        const status = uploaded.status;
        await uploaded.body?.cancel();
        if (status !== (index === chunks - 1 ? 201 : 206)) throw new PublishOperationError(`TikTok upload failed (HTTP ${status}).`);
      }
    } finally {
      await file.close();
    }
    return { platform: 'tiktok' };
  },
  async submit(_request, session): Promise<PublishReceipt> {
    if (!session.remoteId) throw new PublishOperationError('TikTok did not return an inbox upload ID.');
    return { id: session.remoteId, kind: 'remoteDraft' };
  },
  async reconcile(): Promise<PublishReconcileResult> {
    return { state: 'unsupported', detail: 'TikTok inbox uploads do not expose status reconciliation with the video.upload scope.' };
  },
  async cancelIfSupported(): Promise<PublishCancelResult> {
    return { cancelled: false, detail: 'TikTok inbox uploads cannot be cancelled with the video.upload scope.' };
  }
};

export const publishAdapters: Readonly<Record<PublishPlatform, PublishAdapter>> = {
  youtube: youtubeAdapter,
  instagram: instagramAdapter,
  tiktok: tiktokAdapter
};

export function getPublishAdapter(platform: PublishPlatform): PublishAdapter {
  const adapter = publishAdapters[platform];
  if (!adapter) throw new PublishValidationError('UNSUPPORTED_PLATFORM', `Unsupported publishing platform: ${String(platform)}.`);
  return adapter;
}
