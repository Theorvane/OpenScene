import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { PublishReceipt, PublishVideo } from '../shared/publishing';

export const INSTAGRAM_API = 'https://graph.facebook.com/v27.0';
const tikTokApi = 'https://open.tiktokapis.com/v2';

export async function platformJson<T>(url: string, schema: z.ZodType<T>, options: RequestInit): Promise<T> {
  const response = await fetch(url, { ...options, redirect: 'error' });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`The platform rejected the request (HTTP ${response.status}). Check account authorization and video requirements.`);
  }
  return schema.parse(await response.json());
}

const itemId = z.string().regex(/^[\w~.-]{1,200}$/u);
const idResponse = z.object({ id: itemId });
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const json = (payload: object) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });

function uploadUrl(candidate: string, domains: readonly string[]): string {
  const url = URL.parse(candidate);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || !domains.includes(url.hostname)) {
    throw new Error('The platform returned an unsupported upload host.');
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

export async function sendVideo(input: PublishVideo, account: { accessToken: string; accountId: string }, path: string, size: number,
  signal: AbortSignal): Promise<PublishReceipt> {
  const headers = bearer(account.accessToken);
  if (input.platform === 'youtube') {
    const body = json({ snippet: { title: input.title, description: input.caption },
      status: { privacyStatus: input.privacy, selfDeclaredMadeForKids: input.madeForKids } });
    const session = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet%2Cstatus', {
      method: 'POST', signal, redirect: 'error', body: body.body,
      headers: { ...headers, ...body.headers, 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/mp4' }
    });
    const location = session.headers.get('location');
    await session.body?.cancel();
    if (!session.ok || !location) throw new Error(`YouTube could not start the upload (HTTP ${session.status}).`);
    const result = await sendFile(uploadUrl(location, ['www.googleapis.com', 'upload.youtube.com']), path, {
      method: 'PUT', signal, headers: { ...headers, 'Content-Type': 'video/mp4', 'Content-Length': String(size) }
    });
    if (!result.ok) {
      await result.body?.cancel();
      throw new Error(`YouTube upload failed (HTTP ${result.status}). Check YouTube Studio before retrying.`);
    }
    return { id: idResponse.parse(await result.json()).id, kind: 'uploaded' };
  }
  if (input.platform === 'tiktok') {
    if (size > 4_000_000_000) throw new Error('TikTok supports files up to 4 GB.');
    const chunkSize = Math.min(size, 16_000_000);
    const chunks = Math.floor(size / chunkSize);
    const body = json({ source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunkSize, total_chunk_count: chunks } });
    const session = await platformJson(`${tikTokApi}/post/publish/inbox/video/init/`, z.object({
      data: z.object({ publish_id: itemId, upload_url: z.string() }).optional(),
      error: z.object({ code: z.string().regex(/^[a-z0-9_]{1,80}$/u) })
    }), { method: 'POST', signal, body: body.body, headers: { ...headers, ...body.headers } });
    if (!session.data || session.error.code !== 'ok') throw new Error(`TikTok could not start the upload (${session.error.code}).`);
    const url = uploadUrl(session.data.upload_url, ['open-upload.tiktokapis.com', 'upload.us.tiktokapis.com']);
    const file = await open(path, 'r');
    try {
      for (let index = 0; index < chunks; index++) {
        signal.throwIfAborted();
        const start = index * chunkSize;
        const length = index === chunks - 1 ? size - start : chunkSize;
        const chunk = Buffer.alloc(length);
        let read = 0;
        while (read < length) {
          const { bytesRead } = await file.read(chunk, read, length - read, start + read);
          if (!bytesRead) throw new Error('The exported video ended before the upload finished.');
          read += bytesRead;
        }
        const uploaded = await fetch(url, { method: 'PUT', signal, redirect: 'error', body: new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
          headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(length), 'Content-Range': `bytes ${start}-${start + length - 1}/${size}` }
        });
        const status = uploaded.status;
        await uploaded.body?.cancel();
        if (status !== (index === chunks - 1 ? 201 : 206)) throw new Error(`TikTok upload failed (HTTP ${status}).`);
      }
    } finally {
      await file.close();
    }
    return { id: session.data.publish_id, kind: 'draft' };
  }

  if (input.caption.length > 2200) throw new Error('Instagram captions are limited to 2200 characters.');
  const accountPath = `${INSTAGRAM_API}/${encodeURIComponent(account.accountId)}`;
  const container = json({ media_type: 'REELS', upload_type: 'resumable', caption: input.caption });
  const { id, uri } = await platformJson(`${accountPath}/media`, idResponse.extend({ uri: z.string() }),
    { method: 'POST', signal, body: container.body, headers: { ...headers, ...container.headers } });
  const uploaded = await sendFile(uploadUrl(uri, ['rupload.facebook.com']), path, {
    method: 'POST', signal, headers: { Authorization: `OAuth ${account.accessToken}`, offset: '0', file_size: String(size), 'Content-Length': String(size), 'Content-Type': 'application/octet-stream' }
  });
  if (!uploaded.ok) {
    await uploaded.body?.cancel();
    throw new Error(`Instagram upload failed (HTTP ${uploaded.status}).`);
  }
  const uploadResult = z.object({ success: z.boolean() }).parse(await uploaded.json());
  if (!uploadResult.success) throw new Error('Instagram did not accept the video.');
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt > 0) await delay(60_000, undefined, { signal });
    const status = await platformJson(`${INSTAGRAM_API}/${id}?fields=status_code`, z.object({ status_code: z.enum(['EXPIRED', 'ERROR', 'FINISHED', 'IN_PROGRESS', 'PUBLISHED']) }), { headers, signal });
    if (status.status_code === 'FINISHED') {
      const publish = json({ creation_id: id });
      const result = await platformJson(`${accountPath}/media_publish`, idResponse,
        { method: 'POST', signal, body: publish.body, headers: { ...headers, ...publish.headers } });
      return { id: result.id, kind: 'published' };
    }
    if (status.status_code !== 'IN_PROGRESS') throw new Error(`Instagram did not finish processing the reel (${status.status_code}).`);
  }
  throw new Error('Instagram is still processing. Check the account before retrying.');
}
