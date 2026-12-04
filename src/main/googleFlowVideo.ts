import { z } from 'zod';
import type { ProjectStore } from './projectStore';
import type { AssetLibraryStore } from './assetLibraryStore';
import type { GoogleFlowChrome } from './googleFlowChrome';
import { INACTIVE_MEDIA_GENERATION } from '../shared/productScope';

export const GOOGLE_FLOW_VIDEO_TOOL = 'generateGoogleFlowVideo';
export const GOOGLE_FLOW_MODEL = 'gemini-omni-1.2-flash';

export const googleFlowVideoInput = z.object({
  projectId: z.string().min(1).max(128),
  prompt: z.string().trim().min(1).max(4000),
  durationSeconds: z.number().int().min(3).max(15).optional(),
  aspectRatio: z.enum(['16:9', '9:16']).optional(),
  imageAssetId: z.string().min(1).max(128).optional(),
  continueTimeline: z.boolean().default(false),
  backend: z.enum(['api', 'chrome']).default('api'),
  flowProjectUrl: z.string().max(512).optional()
}).strict().refine(input => !input.imageAssetId || !input.continueTimeline, 'Choose either an image or the timeline ending.');

type Input = z.input<typeof googleFlowVideoInput>;
type Frame = { type: 'image'; data: string; mime_type: 'image/jpeg' | 'image/png' | 'image/webp' };

// Compatibility seams intentionally cannot reach a provider or user files.
export async function requestGoogleVideo(_apiKey: string, _input: z.output<typeof googleFlowVideoInput>, _frame: Frame | undefined, _signal: AbortSignal, _request: typeof fetch = fetch): Promise<Buffer> {
  throw new Error(INACTIVE_MEDIA_GENERATION);
}

export class GoogleFlowVideo {
  constructor(_projects: ProjectStore, _assets: AssetLibraryStore, _apiKey: () => Promise<string | undefined>, _notify: (projectId: string) => void, _chrome?: Pick<GoogleFlowChrome, 'generate'>) {}
  async generate(_payload: Input, _turnSignal?: AbortSignal): Promise<{ success: false; error: string }> {
    return { success: false, error: INACTIVE_MEDIA_GENERATION };
  }
}
