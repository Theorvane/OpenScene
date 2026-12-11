export const VIDEO_GENERATION_CHANNELS = {
  providers: 'video-generation:providers',
  configure: 'video-generation:configure'
} as const;

export const VIDEO_GENERATION_PROVIDER_IDS = ['byteplus', 'runway', 'luma'] as const;
export type VideoGenerationProviderId = (typeof VIDEO_GENERATION_PROVIDER_IDS)[number];
export const VIDEO_GENERATION_FORMATS = ['landscape', 'portrait'] as const;
export type VideoGenerationFormat = (typeof VIDEO_GENERATION_FORMATS)[number];

type VideoGenerationModel = {
  readonly id: string;
  readonly label: string;
  readonly minSeconds: number;
  readonly maxSeconds: number;
  readonly firstFrame: boolean;
};

export const VIDEO_GENERATION_PROVIDERS: Record<VideoGenerationProviderId, {
  readonly label: string;
  readonly models: readonly VideoGenerationModel[];
}> = {
  byteplus: { label: 'BytePlus ModelArk', models: [
    { id: 'dreamina-seedance-2-5-260628', label: 'Seedance 2.5', minSeconds: 4, maxSeconds: 30, firstFrame: true },
    { id: 'dreamina-seedance-2-5-flash-261115', label: 'Seedance 2.5 Flash', minSeconds: 4, maxSeconds: 30, firstFrame: true },
    { id: 'dreamina-seedance-2-0-260128', label: 'Seedance 2.0', minSeconds: 4, maxSeconds: 15, firstFrame: true }
  ] },
  runway: { label: 'Runway', models: [
    { id: 'gen4.5', label: 'Gen-4.5', minSeconds: 2, maxSeconds: 10, firstFrame: true },
    { id: 'seedance2_5', label: 'Seedance 2.5', minSeconds: 4, maxSeconds: 30, firstFrame: true }
  ] },
  luma: { label: 'Luma Dream Machine', models: [
    { id: 'ray-2', label: 'Ray 2', minSeconds: 5, maxSeconds: 5, firstFrame: false },
    { id: 'ray-flash-2', label: 'Ray 2 Flash', minSeconds: 5, maxSeconds: 5, firstFrame: false }
  ] }
};

export type VideoGenerationConnection = { readonly provider: VideoGenerationProviderId; readonly label: string; readonly id: string };
export type ConfigureVideoGeneration =
  | { readonly kind: 'connect'; readonly provider: VideoGenerationProviderId; readonly apiKey: string; readonly label?: string }
  | { readonly kind: 'disconnect'; readonly provider: VideoGenerationProviderId };

export type CloudVideoShot = {
  readonly provider: VideoGenerationProviderId;
  readonly connectionId: string;
  readonly model: string;
  readonly format: VideoGenerationFormat;
  readonly durationSeconds: number;
  readonly referenceAssetId?: string | undefined;
  readonly approved: true;
};
