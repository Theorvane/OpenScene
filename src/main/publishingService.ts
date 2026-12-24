import { randomUUID } from 'node:crypto';
import { copyFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { PUBLISH_PLATFORMS, type PublishAccount, type PublishReceipt, type PublishPlatform } from '../shared/publishing';
import type { ApiResponse } from '../shared/models';
import type { CredentialStore } from './credentialStore';
import type { ExportIpcService } from './exportIpcService';
import { fail, ok } from './ipcResponses';
import { authorizePublishAccount, requestPublishToken } from './publishOAuth';
import { INSTAGRAM_API, platformJson, sendVideo } from './publishVideo';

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
type Credentials = z.infer<typeof credentialsSchema>;
const identifier = z.string().regex(/^[\w.-]{1,200}$/u);
export const PUBLISH_CREDENTIAL_PREFIX = '@publishing/';
const key = (platform: PublishPlatform): string => `${PUBLISH_CREDENTIAL_PREFIX}${platform}`;

export function createPublishingService(
  store: Pick<CredentialStore, 'getCredentialValue' | 'setCredential'>,
  exports: Pick<ExportIpcService, 'completedOutput'>, openBrowser: (url: string) => Promise<void>,
  chooseFile: (name: string) => Promise<string | undefined>
) {
  const lifecycle = new AbortController();
  const connecting = new Set<PublishPlatform>();
  let uploading = false;
  const load = async (platform: PublishPlatform): Promise<Credentials | null> => {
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
      const { platform, clientId, clientSecret, accessToken, instagramAccountId } = parsed.data;
      if (connecting.has(platform) || uploading) return fail('INVALID_INPUT', 'A publishing request is already running.');
      connecting.add(platform);
      const signal = AbortSignal.any([lifecycle.signal, AbortSignal.timeout(180_000)]);
      try {
        let credentials: Credentials;
        if (platform === 'instagram') {
          if (!accessToken || !instagramAccountId) {
            return fail('INVALID_INPUT', 'Enter an Instagram professional account ID and a Facebook user access token.');
          }
          const options = { headers: { Authorization: `Bearer ${accessToken}` }, signal };
          const profile = await platformJson(`${INSTAGRAM_API}/${instagramAccountId}?fields=id,username`,
            z.object({ id: identifier, username: z.string().trim().min(1).max(128) }), options);
          await platformJson(`${INSTAGRAM_API}/${profile.id}/content_publishing_limit?fields=quota_usage`,
            z.object({ data: z.array(z.object({ quota_usage: z.number() })).min(1) }), options);
          credentials = { accountId: profile.id, label: '@' + profile.username, accessToken };
        } else {
          if (!clientId || !clientSecret) return fail('INVALID_INPUT', 'Provide the developer app client ID and client secret.');
          const token = await authorizePublishAccount(platform, { clientId, clientSecret }, openBrowser, signal);
          const options = { headers: { Authorization: `Bearer ${token.access_token}` }, signal };
          const profile = platform === 'youtube'
            ? (await platformJson('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
              z.object({ items: z.array(z.object({ id: identifier, snippet: z.object({ title: z.string().min(1).max(200) }) })).min(1).max(1) }), options))
              .items.map(row => ({ id: row.id, label: row.snippet.title }))[0]!
            : await platformJson('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name',
              z.object({ data: z.object({ user: z.object({ open_id: identifier, display_name: z.string().min(1).max(200) }) }) }), options)
              .then(row => ({ id: row.data.user.open_id, label: row.data.user.display_name }));
          if (!token.refresh_token) throw new Error('The platform did not grant offline access. Reconnect and approve the requested permissions.');
          credentials = { accountId: profile.id, label: profile.label, accessToken: token.access_token,
            refreshToken: token.refresh_token, expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000, clientId, clientSecret };
        }
        signal.throwIfAborted();
        await store.setCredential(key(platform), JSON.stringify(credentials));
        return ok({ platform, id: credentials.accountId, label: credentials.label });
      } catch (error) {
        return fail('PERMISSION_DENIED', error instanceof Error && !(error instanceof z.ZodError) ? error.message : 'The platform did not return a valid publishing account.');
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
        const signal = AbortSignal.any([lifecycle.signal, AbortSignal.timeout(15 * 60_000)]);
        if (input.platform !== 'instagram' && (account.expiresAt ?? 0) < Date.now() + 60_000) {
          if (!account.clientId || !account.clientSecret || !account.refreshToken) return fail('PERMISSION_DENIED', 'Reconnect the publishing account.');
          const token = await requestPublishToken(input.platform, { clientId: account.clientId, clientSecret: account.clientSecret },
            { grant_type: 'refresh_token', refresh_token: account.refreshToken }, signal);
          account = { ...account, accessToken: token.access_token, refreshToken: token.refresh_token ?? account.refreshToken,
            expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000 };
          await store.setCredential(key(input.platform), JSON.stringify(account));
        }
        const size = (await stat(output.value)).size;
        if (size <= 0) return fail('EXPORT_RESULT_UNAVAILABLE', 'The exported video is empty.');
        return ok(await sendVideo(input, account, output.value, size, signal));
      } catch (error) {
        return fail('UNKNOWN_ERROR', error instanceof Error && !(error instanceof z.ZodError) ? error.message : 'The platform did not acknowledge the upload. Check the account before retrying.');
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
