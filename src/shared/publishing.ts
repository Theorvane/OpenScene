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
  readonly clientId?: string;
  readonly clientSecret?: string;
  readonly accessToken?: string;
  readonly instagramAccountId?: string;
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

export type PublishReceipt = { readonly id: string; readonly kind: 'uploaded' | 'draft' | 'published' };
