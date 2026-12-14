import type { GoogleFlowVideoResolution } from './googleFlow';

export const VIDEO_GENERATION_CHANNELS = {
  providers: 'video-generation:providers',
  configure: 'video-generation:configure'
} as const;

export const VIDEO_GENERATION_PROVIDER_IDS = ['google-flow', 'byteplus', 'runway', 'luma'] as const;
export type VideoGenerationProviderId = (typeof VIDEO_GENERATION_PROVIDER_IDS)[number];
export const VIDEO_GENERATION_API_PROVIDER_IDS = ['byteplus', 'runway', 'luma'] as const;
export type VideoGenerationApiProviderId = (typeof VIDEO_GENERATION_API_PROVIDER_IDS)[number];
export const VIDEO_GENERATION_FORMATS = ['landscape', 'portrait'] as const;
export type VideoGenerationFormat = (typeof VIDEO_GENERATION_FORMATS)[number];

export type VideoGenerationModel = {
  readonly id: string;
  readonly label: string;
  readonly minSeconds: number;
  readonly maxSeconds: number;
  readonly allowedSeconds?: readonly number[];
  readonly firstFrame: boolean;
  readonly endFrame?: boolean;
  readonly maxEndFrameSeconds?: number;
  readonly resolutions?: readonly GoogleFlowVideoResolution[];
  readonly supportsMaxCredits?: boolean;
};

export const VIDEO_GENERATION_PROVIDERS: Record<VideoGenerationProviderId, {
  readonly label: string;
  readonly authMode: 'api-key' | 'google-flow';
  readonly models: readonly VideoGenerationModel[];
}> = {
  'google-flow': { label: 'Google Flow (Flow credits)', authMode: 'google-flow', models: [
    { id: 'veo-lite', label: 'Veo 3.1 Lite (Ultra 5 credits)', minSeconds: 4, maxSeconds: 8, allowedSeconds: [4, 6, 8], firstFrame: true, endFrame: true, supportsMaxCredits: true },
    { id: 'veo-lite-lp', label: 'Veo 3.1 Lite · Lower Priority (Ultra 0 credits)', minSeconds: 4, maxSeconds: 8, allowedSeconds: [4, 6, 8], firstFrame: true, endFrame: true, supportsMaxCredits: true },
    { id: 'omni-1.2', label: 'Omni 1.2 Flash', minSeconds: 3, maxSeconds: 15, firstFrame: true, endFrame: true, maxEndFrameSeconds: 10, resolutions: ['360p', '720p'], supportsMaxCredits: true }
  ] },
  byteplus: { label: 'BytePlus ModelArk', authMode: 'api-key', models: [
    { id: 'dreamina-seedance-2-5-260628', label: 'Seedance 2.5', minSeconds: 4, maxSeconds: 30, firstFrame: true },
    { id: 'dreamina-seedance-2-5-flash-261115', label: 'Seedance 2.5 Flash', minSeconds: 4, maxSeconds: 30, firstFrame: true },
    { id: 'dreamina-seedance-2-0-260128', label: 'Seedance 2.0', minSeconds: 4, maxSeconds: 15, firstFrame: true }
  ] },
  runway: { label: 'Runway', authMode: 'api-key', models: [
    { id: 'gen4.5', label: 'Gen-4.5', minSeconds: 2, maxSeconds: 10, firstFrame: true },
    { id: 'seedance2_5', label: 'Seedance 2.5', minSeconds: 4, maxSeconds: 30, firstFrame: true }
  ] },
  luma: { label: 'Luma Dream Machine', authMode: 'api-key', models: [
    { id: 'ray-2', label: 'Ray 2', minSeconds: 5, maxSeconds: 5, firstFrame: false },
    { id: 'ray-flash-2', label: 'Ray 2 Flash', minSeconds: 5, maxSeconds: 5, firstFrame: false }
  ] }
};

export type VideoGenerationConnection = { readonly provider: VideoGenerationProviderId; readonly label: string; readonly id: string };
export type ConfigureVideoGeneration =
  | { readonly kind: 'connect'; readonly provider: VideoGenerationApiProviderId; readonly apiKey: string; readonly label?: string }
  | { readonly kind: 'disconnect'; readonly provider: VideoGenerationApiProviderId };

export type CloudVideoShot = {
  readonly provider: VideoGenerationProviderId;
  readonly connectionId: string;
  readonly model: string;
  readonly format: VideoGenerationFormat;
  readonly durationSeconds: number;
  readonly referenceAssetId?: string | undefined;
  readonly endReferenceAssetId?: string | undefined;
  readonly resolution?: GoogleFlowVideoResolution | undefined;
  readonly maxCredits?: number | undefined;
  readonly approved: true;
};
