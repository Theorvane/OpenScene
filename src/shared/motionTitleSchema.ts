import {CLIP_FADE_MAX_MS} from './timelineTypes';
import {z} from 'zod';
import {HYPERFRAMES_DESIGNS,HYPERFRAMES_FORMATS,HYPERFRAMES_MOTIONS,HYPERFRAMES_THEMES} from './comfyShot';
export const hyperframesTitleSchema=z.strictObject({
  title:z.string().trim().min(1).max(100),subtitle:z.string().trim().max(140).optional(),
  durationSeconds:z.number().int().min(2).max(15).default(4),format:z.enum(HYPERFRAMES_FORMATS).default('landscape'),theme:z.enum(HYPERFRAMES_THEMES).default('indigo'),
  design:z.enum(HYPERFRAMES_DESIGNS).optional(),chapterNumber:z.number().int().min(1).max(999).optional(),
  fadeInMs:z.number().int().min(0).max(CLIP_FADE_MAX_MS).optional(),fadeOutMs:z.number().int().min(0).max(CLIP_FADE_MAX_MS).optional(),
  accentColor:z.string().regex(/^#[\da-fA-F]{6}$/u).optional(),motion:z.enum(HYPERFRAMES_MOTIONS).optional()
});
