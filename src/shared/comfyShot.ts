import type { CloudVideoShot } from './videoGeneration';
import type { ShotNotes } from './productionAssets';

export const COMFY_SHOT_CHANNELS = {
  start: 'comfy-shot:start',
  get: 'comfy-shot:get',
  list: 'comfy-shot:list',
  openCozyClay: 'comfy-shot:open-cozyclay',
  cancel: 'comfy-shot:cancel'
} as const;

export const HYPERFRAMES_FORMATS = ['landscape', 'portrait', 'square'] as const;
export const HYPERFRAMES_DESIGNS = ['editorial', 'minimal', 'classic'] as const;
export const HYPERFRAMES_MOTIONS = ['subtle', 'none'] as const;
export const HYPERFRAMES_THEMES = ['indigo', 'amber', 'mono'] as const;
export type HyperframesTitle = {
  readonly title: string;
  readonly design?: (typeof HYPERFRAMES_DESIGNS)[number] | undefined;
  readonly chapterNumber?: number | undefined;
  readonly accentColor?: string | undefined;
  readonly motion?: (typeof HYPERFRAMES_MOTIONS)[number] | undefined;
  readonly fadeInMs?: number | undefined;
  readonly fadeOutMs?: number | undefined;
  readonly subtitle?: string | undefined;
  readonly durationSeconds: number;
  readonly format: (typeof HYPERFRAMES_FORMATS)[number];
  readonly theme: (typeof HYPERFRAMES_THEMES)[number];
};

export const PRODUCTION_SEQUENCE_LIMIT = 16;
export type ProductionScene =
  | { readonly kind: 'media'; readonly assetId: string; readonly sourceProjectId?: string | undefined }
  | { readonly kind: 'title'; readonly title: string; readonly subtitle?: string | undefined; readonly durationSeconds: number }
  | { readonly kind: 'website'; readonly url: string; readonly durationSeconds: number };

export type ProductionSequence = {
  readonly format: HyperframesTitle['format'];
  readonly scenes: readonly ProductionScene[];
};

export type ComfyShotStart = {
  readonly projectId: string;
  readonly workflowJson?: string;
  readonly hyperframesTitle?: HyperframesTitle;
  readonly sequence?: ProductionSequence;
  readonly cloudVideo?: CloudVideoShot;
  readonly imageAssetIds?: readonly string[];
  readonly narrationAssetId?: string;
  readonly shotNotes?: ShotNotes;
  readonly shotName: string;
  readonly prompt: string;
  readonly narration: string;
  readonly imageAssetId?: string;
  readonly structureAssetId?: string;
};

export type ComfyShotJobRequest = { readonly projectId: string; readonly jobId: string };
export type ComfyShotJob = ComfyShotJobRequest & {
  readonly status: 'queued' | 'running' | 'completed' | 'failed' | 'canceled';
  readonly stage: 'queued' | 'references' | 'workflow' | 'importing' | 'finished';
  readonly progressPercent?: number;
  readonly sceneNumber?: number;
  readonly productionKind?: 'sequence' | 'cloud';
  readonly providerTaskId?: string;
  readonly resultProjectId?: string;
  readonly error?: string;
};
