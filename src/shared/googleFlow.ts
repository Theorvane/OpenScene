export const GOOGLE_FLOW_CHANNELS = {
  status: 'google-flow:status',
  install: 'google-flow:install',
  login: 'google-flow:login',
  updateSettings: 'google-flow:update-settings'
} as const;

export const GOOGLE_FLOW_VIDEO_MODEL_IDS = ['veo-lite', 'veo-lite-lp', 'omni-1.2'] as const;
export type GoogleFlowVideoModelId = (typeof GOOGLE_FLOW_VIDEO_MODEL_IDS)[number];

export const GOOGLE_FLOW_IMAGE_MODEL_IDS = ['nano2', 'nano2-lite', 'nano-pro', 'nano3'] as const;
export type GoogleFlowImageModelId = (typeof GOOGLE_FLOW_IMAGE_MODEL_IDS)[number];

export const GOOGLE_FLOW_IMAGE_ASPECTS = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const;
export type GoogleFlowImageAspect = (typeof GOOGLE_FLOW_IMAGE_ASPECTS)[number];

export const GOOGLE_FLOW_VIDEO_RESOLUTIONS = ['360p', '720p'] as const;
export type GoogleFlowVideoResolution = (typeof GOOGLE_FLOW_VIDEO_RESOLUTIONS)[number];

export const GOOGLE_FLOW_BROWSER_VISIBILITIES = ['auto', 'headed'] as const;
export type GoogleFlowBrowserVisibility = (typeof GOOGLE_FLOW_BROWSER_VISIBILITIES)[number];

export type GoogleFlowImageModelInfo = {
  readonly id: GoogleFlowImageModelId;
  readonly label: string;
};

export const GOOGLE_FLOW_IMAGE_MODELS: readonly GoogleFlowImageModelInfo[] = [
  { id: 'nano2', label: 'Nano Banana 2.1 (0 Flow credits)' },
  { id: 'nano2-lite', label: 'Nano Banana 2 Lite (0 Flow credits)' },
  { id: 'nano-pro', label: 'Nano Banana Pro (0 Flow credits)' },
  { id: 'nano3', label: 'Nano Banana 3 (0 Flow credits)' }
];

export type GoogleFlowSettings = {
  readonly profile: string;
  readonly browserVisibility: GoogleFlowBrowserVisibility;
  readonly projectId?: string | undefined;
  readonly maxCredits?: number | undefined;
};

export type GoogleFlowSettingsUpdate = {
  readonly profile?: string | undefined;
  readonly browserVisibility?: GoogleFlowBrowserVisibility | undefined;
  readonly projectId?: string | null | undefined;
  readonly maxCredits?: number | null | undefined;
};

export type GoogleFlowStatus = {
  readonly installed: boolean;
  readonly uvAvailable: boolean;
  readonly authenticated: boolean;
  readonly userEmail?: string | undefined;
  readonly credits?: number | null | undefined;
  readonly creditsError?: string | undefined;
  readonly settings: GoogleFlowSettings;
  readonly message?: string | undefined;
};

export const DEFAULT_GOOGLE_FLOW_SETTINGS: GoogleFlowSettings = {
  profile: 'default',
  browserVisibility: 'auto'
};
