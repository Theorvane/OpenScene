import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, open, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import {
  PUBLISH_PLATFORMS, PublishOperationError, PublishValidationError, resolvePublishTarget,
  type PublishAccount, type PublishCredentials, type PublishMedia, type PublishReceipt, type PublishPlatform
} from '../shared/publishing';
import type { ApiResponse } from '../shared/models';
import type { CredentialStore } from './credentialStore';
import type { ExportIpcService } from './exportIpcService';
import { fail, ok } from './ipcResponses';
import { getPublishAdapter } from './publishVideo';

const platformSchema = z.enum(['youtube', 'tiktok', 'instagram']);
const jobId = z.string().regex(/^[\w-]{1,128}$/u);
const uploadSchema = z.strictObject({
  platform: platformSchema, jobId, accountId: z.string().min(1).max(200), title: z.string().trim().min(1).max(100), caption: z.string().max(5000),
  privacy: z.enum(['private', 'unlisted', 'public']), madeForKids: z.boolean()
});
const credentialsSchema = z.object({
  accountId: z.string(), label: z.string(), accessToken: z.string(),
  refreshToken: z.string().optional(), expiresAt: z.number().optional(),
  clientId: z.string().optional(), clientSecret: z.string().optional()
});
export const PUBLISH_CREDENTIAL_PREFIX = '@publishing/';
const key = (platform: PublishPlatform): string => `${PUBLISH_CREDENTIAL_PREFIX}${platform}`;
const mp4MajorBrands = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'M4V ', 'avc1', 'dash']);

export function createPublishingService(
  store: Pick<CredentialStore, 'getCredentialValue' | 'setCredential'>,
  exports: Pick<ExportIpcService, 'completedOutput'>, openBrowser: (url: string) => Promise<void>,
  chooseFile: (name: string) => Promise<string | undefined>
) {
  const lifecycle = new AbortController();
  const connecting = new Set<PublishPlatform>();
  let uploading = false;
  const load = async (platform: PublishPlatform): Promise<PublishCredentials | null> => {
    const saved = await store.getCredentialValue(key(platform));
    return saved ? credentialsSchema.parse(JSON.parse(saved)) : null;
  };
  return {
    shutdown: () => lifecycle.abort(),
    async accounts(): Promise<ApiResponse<readonly PublishAccount[]>> {
      try {
        const accounts = await Promise.all(PUBLISH_PLATFORMS.map(async ({ id }) => {
          const saved = await load(id);
          return saved ? { platform: id, id: saved.accountId, label: saved.label } : null;
        }));
        return ok(accounts.filter(account => account !== null));
      } catch {
        return fail('UNKNOWN_ERROR', 'Publishing accounts could not be read from encrypted storage.');
      }
    },
    async connect(payload: unknown): Promise<ApiResponse<PublishAccount>> {
      const parsed = z.strictObject({ platform: platformSchema, clientId: z.string().trim().max(512).optional(),
        clientSecret: z.string().trim().max(512).optional(), accessToken: z.string().trim().max(8192).optional(),
        instagramAccountId: z.string().trim().regex(/^\d{1,32}$/u).optional() }).safeParse(payload);
      if (!parsed.success || lifecycle.signal.aborted) return fail('INVALID_INPUT', 'Enter valid platform credentials.');
      const { platform } = parsed.data;
      if (connecting.has(platform) || uploading) return fail('INVALID_INPUT', 'A publishing request is already running.');
      connecting.add(platform);
      const signal = AbortSignal.any([lifecycle.signal, AbortSignal.timeout(180_000)]);
      try {
        const credentials = await getPublishAdapter(platform).connect(parsed.data, { openBrowser, signal });
        signal.throwIfAborted();
        await store.setCredential(key(platform), JSON.stringify(credentials));
        return ok({ platform, id: credentials.accountId, label: credentials.label });
      } catch (error) {
        if (error instanceof PublishValidationError) return fail('INVALID_INPUT', error.message);
        if (error instanceof PublishOperationError) return fail('PERMISSION_DENIED', error.message);
        return fail('PERMISSION_DENIED', 'The platform did not return a valid publishing account.');
      } finally {
        connecting.delete(platform);
      }
    },
    async disconnect(payload: unknown): Promise<ApiResponse<{ disconnected: boolean }>> {
      const platform = platformSchema.safeParse(payload);
      if (!platform.success || connecting.has(platform.data) || uploading) return fail('INVALID_INPUT', 'Finish the active publishing operation first.');
      try {
        await store.setCredential(key(platform.data), '');
        return ok({ disconnected: true });
      } catch {
        return fail('UNKNOWN_ERROR', 'The publishing account could not be removed.');
      }
    },
    async upload(payload: unknown): Promise<ApiResponse<PublishReceipt>> {
      const parsed = uploadSchema.safeParse(payload);
      if (!parsed.success || lifecycle.signal.aborted || uploading || connecting.size) return fail('INVALID_INPUT', 'Choose a completed export and a connected account. Wait for any active publishing operation.');
      uploading = true;
      const input = parsed.data;
      try {
        const output = await exports.completedOutput({ jobId: input.jobId });
        if (!output.ok) return output;
        let account = await load(input.platform);
        if (!account) return fail('PERMISSION_DENIED', 'Connect this account in Publishing Accounts first.');
        if (account.accountId !== input.accountId) {
          return fail('PERMISSION_DENIED', 'The publishing account changed. Reopen the export dialog to confirm the current account.');
        }
        const adapter = getPublishAdapter(input.platform);
        const capabilities = adapter.capabilities({ platform: input.platform, id: account.accountId, label: account.label });
        const file = await open(output.value, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
        if (!file) return fail('EXPORT_RESULT_UNAVAILABLE', 'The exported video result is not available.');
        let size = 0;
        try {
          const stats = await file.stat();
          if (!stats.isFile() || stats.size <= 0) return fail('EXPORT_RESULT_UNAVAILABLE', 'The exported video is empty.');
          const header = Buffer.alloc(12);
          const { bytesRead } = await file.read(header, 0, header.length, 0);
          if (bytesRead !== header.length || header.readUInt32BE(0) < 16 || header.subarray(4, 8).toString('latin1') !== 'ftyp' ||
            !mp4MajorBrands.has(header.subarray(8, 12).toString('latin1'))) {
            return fail('EXPORT_RESULT_UNAVAILABLE', 'The exported video is not a valid MP4 file.');
          }
          size = stats.size;
        } finally {
          await file.close();
        }
        const media: PublishMedia = { kind: 'video', format: 'mp4', mimeType: 'video/mp4', path: output.value, sizeBytes: size };
        const target = resolvePublishTarget(input);
        adapter.validate(target, media);
        const signal = AbortSignal.any([lifecycle.signal, AbortSignal.timeout(15 * 60_000)]);
        if ((account.expiresAt ?? 0) < Date.now() + 60_000 && capabilities.supportsRefresh) {
          if (!account.clientId || !account.clientSecret || !account.refreshToken) return fail('PERMISSION_DENIED', 'Reconnect the publishing account.');
          account = await adapter.refresh(account, signal);
          await store.setCredential(key(input.platform), JSON.stringify(account));
        }
        const request = { target, media, credentials: account, signal };
        const session = await adapter.prepareUpload(request);
        const transfer = await adapter.transfer(request, session);
        return ok(await adapter.submit(request, session, transfer));
      } catch (error) {
        if (error instanceof PublishValidationError) return fail('INVALID_INPUT', error.message);
        if (error instanceof PublishOperationError) return fail('UNKNOWN_ERROR', error.message);
        return fail('UNKNOWN_ERROR', 'The platform did not acknowledge the upload. Check the account before retrying.');
      } finally {
        uploading = false;
      }
    },
    async saveFile(payload: unknown): Promise<ApiResponse<{ saved: boolean }>> {
      const parsed = z.strictObject({ jobId, name: z.string().max(180) }).safeParse(payload);
      if (!parsed.success) return fail('INVALID_INPUT', 'Choose a completed export.');
      try {
        const output = await exports.completedOutput({ jobId: parsed.data.jobId });
        if (!output.ok) return output;
        const safeName = parsed.data.name.replace(/[<>:"/\\|?*\x00-\x1f]/gu, '_').replace(/[. ]+$/u, '').trim();
        const selected = await chooseFile(`${safeName || 'OpenScene'}.mp4`);
        if (!selected) return ok({ saved: false });
        if (resolve(selected) !== resolve(output.value)) {
          const temporary = join(dirname(selected), `.openscene-${randomUUID()}.tmp`);
          try {
            await copyFile(output.value, temporary);
            await rename(temporary, selected);
          } finally {
            await rm(temporary, { force: true }).catch(() => undefined);
          }
        }
        return ok({ saved: true });
      } catch {
        return fail('FILE_WRITE_FAILED', 'The MP4 could not be saved at the selected location.');
      }
    }
  };
}
