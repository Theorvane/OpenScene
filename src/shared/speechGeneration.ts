import { z } from 'zod';
import type { MediaAsset } from './timelineTypes';
export const SPEECH_SAVED_CHANNEL = 'speech:saved';
export const SPEECH_CHANNELS = { connections: 'speech:connections', configure: 'speech:configure', voices: 'speech:voices', start: 'speech:start', get: 'speech:get', cancel: 'speech:cancel', import: 'speech:import' } as const;
export const SPEECH_PROVIDERS = { openai_tts: { label: 'OpenAI', model: 'gpt-realtime-2.1-mini' }, elevenlabs: { label: 'ElevenLabs', model: 'eleven_multilingual_v2' } } as const;
export const speechProvider = z.enum(['openai_tts', 'elevenlabs']);
export type SpeechProvider = z.infer<typeof speechProvider>;
export const OPENAI_SPEECH_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse', 'marin', 'cedar'] as const;
const opaque = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u);
export const speechInputSchema = z.strictObject({ projectId: opaque, provider: speechProvider, connectionId: opaque, voiceId: opaque,
  script: z.string().trim().min(1).max(4000), delivery: z.enum(['neutral', 'calm', 'energetic']).default('neutral'), speed: z.number().min(.8).max(1.2).default(1) });
export const speechStartSchema = speechInputSchema.extend({ approved: z.literal(true) });
export type SpeechInput = z.infer<typeof speechInputSchema>;
export type SpeechStart = z.infer<typeof speechStartSchema>;
export const speechJobRequest = z.strictObject({ projectId: opaque, jobId: z.string().uuid() });
export const speechVoiceRequest = z.strictObject({ provider: speechProvider, connectionId: opaque });
export const speechConfigureSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('connect'), provider: speechProvider, apiKey: z.string().trim().min(1).max(4096), label: z.string().trim().max(80).optional() }),
  z.strictObject({ kind: z.literal('disconnect'), provider: speechProvider })
]);
export type SpeechConfigure = z.infer<typeof speechConfigureSchema>;
export type SpeechConnection = { readonly provider: SpeechProvider; readonly id: string; readonly label: string };
export type SpeechVoice = { readonly id: string; readonly name: string };
export type SpeechJob = { readonly jobId: string; readonly projectId: string; readonly provider: SpeechProvider; readonly status: 'generating' | 'ready' | 'imported' | 'failed' | 'cancelled'; readonly durationMs?: number; readonly previewUrl?: string; readonly error?: string; readonly asset?: MediaAsset; readonly transcript?: string };
