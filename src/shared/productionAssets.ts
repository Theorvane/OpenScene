import type { GoogleFlowImageAspect, GoogleFlowImageModelId } from './googleFlow';

export const PRODUCTION_ASSET_CHANNELS = {
  importReference: 'production:import-reference',
  generateImage: 'production:generate-image'
} as const;

export const SHOT_REFERENCES = [
  { id: 'locked', label: 'Static wide shot' },
  { id: 'push-in', label: 'Slow push-in' },
  { id: 'tracking', label: 'Lateral tracking' }
] as const;

export const SHORTS_STYLE_REFERENCES = [
  { id: 'hook', label: 'Hook → payoff', notes: 'Prefer a strong opening question or surprising claim and keep its payoff in the same cut.' },
  { id: 'demo', label: 'Before → after', notes: 'Keep enough setup to show the starting state, then the action and visible result.' },
  { id: 'quote', label: 'Standalone quote', notes: 'Select a memorable, complete thought with only the context needed to understand it.' }
] as const;

export type ShotReferenceId = (typeof SHOT_REFERENCES)[number]['id'];
export type ImportShotReferenceInput = { readonly projectId: string; readonly referenceId: ShotReferenceId };
export type ReferenceImageProvider = 'gemini' | 'google-flow';
export type GenerateReferenceImageInput = {
  readonly projectId: string;
  readonly prompt: string;
  readonly provider?: ReferenceImageProvider;
  readonly model?: GoogleFlowImageModelId;
  readonly aspectRatio?: GoogleFlowImageAspect;
  readonly referenceAssetIds?: readonly string[];
};

export type ShotCharacter = { readonly name: string; readonly description: string; readonly imageAssetId?: string | undefined };
export type ShotNotes = { readonly description: string; readonly characters: readonly ShotCharacter[] };

export function parseShotNotes(value: unknown): ShotNotes | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { description, characters } = value as Record<string, unknown>;
  if (typeof description !== 'string' || description.length > 4000 || !Array.isArray(characters) || characters.length > 8) return null;
  const parsed: ShotCharacter[] = [];
  for (const value of characters) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const { name, description, imageAssetId } = value as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim() || name.length > 80 ||
      typeof description !== 'string' || description.length > 600 ||
      (imageAssetId !== undefined && (typeof imageAssetId !== 'string' || !/^[\w-]{1,128}$/u.test(imageAssetId)))) return null;
    parsed.push({ name: name.trim(), description: description.trim(), ...(imageAssetId ? { imageAssetId } : {}) });
  }
  return { description: description.trim(), characters: parsed };
}
