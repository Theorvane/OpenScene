import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { PublishOperationError, type PublishOAuthClient } from '../shared/publishing';

export type PublishOAuthConfig = {
  readonly authorization: string;
  readonly token: string;
  readonly clientField: 'client_id' | 'client_key';
  readonly scope: string;
  readonly requiredScope: string;
  readonly challengeEncoding: 'base64url' | 'hex';
  readonly callbackPath: '/' | '/callback/';
  readonly extraAuthorizationParams?: Readonly<Record<string, string>>;
};

export const youtubeOAuthConfig: PublishOAuthConfig = {
  authorization: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  clientField: 'client_id',
  scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
  requiredScope: 'https://www.googleapis.com/auth/youtube.upload',
  challengeEncoding: 'base64url',
  callbackPath: '/',
  extraAuthorizationParams: { access_type: 'offline', prompt: 'consent select_account' }
};

export const tiktokOAuthConfig: PublishOAuthConfig = {
  authorization: 'https://www.tiktok.com/v2/auth/authorize/',
  token: 'https://open.tiktokapis.com/v2/oauth/token/',
  clientField: 'client_key',
  scope: 'user.info.basic,video.upload',
  requiredScope: 'video.upload',
  challengeEncoding: 'hex',
  callbackPath: '/callback/'
};

const tokens = z.object({
  access_token: z.string().min(1).max(8192),
  refresh_token: z.string().max(8192).optional(),
  expires_in: z.number().positive().optional(),
  scope: z.string().optional()
});

export type PublishOAuthToken = z.infer<typeof tokens>;

export async function requestPublishToken(config: PublishOAuthConfig, client: PublishOAuthClient, grant: Record<string, string>, signal: AbortSignal) {
  const response = await fetch(config.token, {
    method: 'POST', redirect: 'error', signal,
    body: new URLSearchParams({ ...grant, [config.clientField]: client.clientId, client_secret: client.clientSecret })
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new PublishOperationError('The platform rejected the account authorization. Check the developer app and permissions.');
  }
  return tokens.parse(await response.json());
}

export async function authorizePublishAccount(config: PublishOAuthConfig, client: PublishOAuthClient, openBrowser: (url: string) => Promise<void>, signal: AbortSignal) {
  const state = randomBytes(32).toString('hex');
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest(config.challengeEncoding);
  let resolveCode!: (code: string) => void;
  let rejectCode!: (error: Error) => void;
  const code = new Promise<string>((resolve, reject) => { resolveCode = resolve; rejectCode = reject; });
  void code.catch(() => undefined);
  const server = createServer((req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      res.writeHead(400).end();
      return;
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' || url.pathname !== config.callbackPath || url.searchParams.get('state') !== state) {
      res.writeHead(400).end('Invalid OpenScene authorization callback.');
      return;
    }
    const value = url.searchParams.get('code');
    if (!value || value.length > 8192 || url.searchParams.has('error')) {
      res.writeHead(400).end('Authorization was declined. Return to OpenScene.');
      rejectCode(new PublishOperationError('Account authorization was declined.'));
      return;
    }
    res.end('Authorization received. Return to OpenScene.');
    resolveCode(value);
  });
  const abort = () => rejectCode(new PublishOperationError('Account connection timed out or was cancelled.'));
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    signal.throwIfAborted();
    const redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}${config.callbackPath}`;
    const authorization = new URL(config.authorization);
    authorization.search = new URLSearchParams({
      [config.clientField]: client.clientId, redirect_uri: redirect, response_type: 'code', scope: config.scope, state,
      code_challenge: challenge, code_challenge_method: 'S256',
      ...config.extraAuthorizationParams
    }).toString();
    await openBrowser(authorization.href);
    const token = await requestPublishToken(config, client, { code: await code, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier }, signal);
    if (token.scope && !token.scope.split(/[\s,]+/u).includes(config.requiredScope)) throw new PublishOperationError('Approve the video upload permission to connect this account.');
    return token;
  } finally {
    signal.removeEventListener('abort', abort);
    server.close();
    server.closeAllConnections();
  }
}
