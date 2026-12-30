export const PUBLISH_CHANNELS = {
  accounts: 'publish:accounts',
  connect: 'publish:connect',
  disconnect: 'publish:disconnect',
  upload: 'publish:upload',
  saveFile: 'publish:save-file'
} as const;

export const PUBLISH_PLATFORMS = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram', label: 'Instagram Reels' }
] as const;

export type PublishPlatform = (typeof PUBLISH_PLATFORMS)[number]['id'];
export type PublishAccount = { readonly platform: PublishPlatform; readonly id: string; readonly label: string };
export type ConnectPublishAccount = {
  readonly platform: PublishPlatform;
  readonly clientId?: string | undefined;
  readonly clientSecret?: string | undefined;
  readonly accessToken?: string | undefined;
  readonly instagramAccountId?: string | undefined;
};

export type PublishVideo = {
  readonly jobId: string;
  readonly accountId: string;
  readonly platform: PublishPlatform;
  readonly title: string;
  readonly caption: string;
  readonly privacy: 'private' | 'unlisted' | 'public';
  readonly madeForKids: boolean;
};

export type PublishTarget = {
  readonly platform: PublishPlatform;
  readonly title: string;
  readonly caption: string;
  readonly privacy: PublishVideo['privacy'];
  readonly madeForKids: boolean;
};

export function resolvePublishTarget(input: PublishVideo): PublishTarget {
  return {
    platform: input.platform, title: input.title, caption: input.caption,
    privacy: input.privacy, madeForKids: input.madeForKids
  };
}

export type PublishReceiptKind = 'uploaded' | 'published' | 'remoteDraft';
export type PublishReceipt = { readonly id: string; readonly kind: PublishReceiptKind };

export type PublishMediaKind = 'video' | 'image';
export type PublishMediaFormat = 'mp4' | 'mov' | 'webm' | 'png' | 'jpg';
export type PublishMedia = {
  readonly kind: PublishMediaKind;
  readonly format: PublishMediaFormat;
  readonly mimeType: string;
  readonly path: string;
  readonly sizeBytes: number;
};

export type PublishCredentials = {
  readonly accountId: string;
  readonly label: string;
  readonly accessToken: string;
  readonly refreshToken?: string | undefined;
  readonly expiresAt?: number | undefined;
  readonly clientId?: string | undefined;
  readonly clientSecret?: string | undefined;
};

export type PublishOAuthClient = { readonly clientId: string; readonly clientSecret: string };

export type PublishValidationCode =
  | 'UNSUPPORTED_PLATFORM'
  | 'UNSUPPORTED_MEDIA_KIND'
  | 'UNSUPPORTED_MEDIA_FORMAT'
  | 'INVALID_MEDIA'
  | 'INVALID_TITLE'
  | 'CAPTION_TOO_LONG'
  | 'FILE_TOO_LARGE'
  | 'INVALID_CREDENTIALS';

export class PublishValidationError extends Error {
  readonly code: PublishValidationCode;
  constructor(code: PublishValidationCode, message: string) {
    super(message);
    this.name = 'PublishValidationError';
    this.code = code;
  }
}

export class PublishOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PublishOperationError';
  }
}

export type PublishDeliveryMode = 'upload' | 'immediate-publish' | 'inbox-only';
export type PublishCapabilities = {
  readonly platform: PublishPlatform;
  readonly receiptKind: PublishReceiptKind;
  readonly deliveryMode: PublishDeliveryMode;
  readonly mediaKinds: readonly PublishMediaKind[];
  readonly formats: readonly PublishMediaFormat[];
  readonly supportsRefresh: boolean;
  readonly supportsReconcile: boolean;
  readonly supportsCancel: boolean;
};

export type PublishConnectOptions = {
  readonly openBrowser: (url: string) => Promise<void>;
  readonly signal: AbortSignal;
};

export type PublishUploadRequest = {
  readonly target: PublishTarget;
  readonly media: PublishMedia;
  readonly credentials: PublishCredentials;
  readonly signal: AbortSignal;
};

export type PublishUploadSession = {
  readonly platform: PublishPlatform;
  readonly remoteId?: string | undefined;
  readonly uploadUrl?: string | undefined;
};

export type PublishTransferResult = {
  readonly platform: PublishPlatform;
  readonly remoteId?: string | undefined;
};

export type PublishReconcileResult = {
  readonly state: 'published' | 'uploaded' | 'processing' | 'failed' | 'unsupported' | 'unknown';
  readonly detail?: string | undefined;
  readonly url?: string | undefined;
};

export type PublishCancelResult = {
  readonly cancelled: boolean;
  readonly detail?: string | undefined;
};

export interface PublishAdapter {
  readonly platform: PublishPlatform;
  connect(input: ConnectPublishAccount, options: PublishConnectOptions): Promise<PublishCredentials>;
  refresh(credentials: PublishCredentials, signal: AbortSignal): Promise<PublishCredentials>;
  capabilities(account: PublishAccount): PublishCapabilities;
  validate(target: PublishTarget, media: PublishMedia): void;
  prepareUpload(request: PublishUploadRequest): Promise<PublishUploadSession>;
  transfer(request: PublishUploadRequest, session: PublishUploadSession): Promise<PublishTransferResult>;
  submit(request: PublishUploadRequest, session: PublishUploadSession, transfer: PublishTransferResult): Promise<PublishReceipt>;
  reconcile(credentials: PublishCredentials, receipt: PublishReceipt, signal: AbortSignal): Promise<PublishReconcileResult>;
  cancelIfSupported(credentials: PublishCredentials, receipt: PublishReceipt, signal: AbortSignal): Promise<PublishCancelResult>;
}
