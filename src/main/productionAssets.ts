import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { SHOT_REFERENCES } from '../shared/productionAssets';
import type { ApiResponse } from '../shared/models';
import type { MediaAsset, ResultAssetOrigin } from '../shared/timelineTypes';
import type { AssetLibraryStore } from './assetLibraryStore';
import { fail, ok } from './ipcResponses';
import type { ProjectStore } from './projectStore';

const projectId = z.string().regex(/^[\w-]{1,128}$/u);
const model = 'gemini-nano-banana-2.1';
const maxResponseBytes = 16 * 1024 * 1024;
const interaction = z.object({
  steps: z.array(z.object({
    type: z.string(),
    content: z.array(z.object({ type: z.string(), data: z.string().optional(), mime_type: z.string().optional() })).optional()
  }))
});

export function createProductionAssetService(
  projects: ProjectStore,
  assets: AssetLibraryStore,
  referenceDirectory: string,
  getGeminiKey: () => Promise<string | undefined>
) {
  let generating = false;
  const shutdown = new AbortController();
  return {
    shutdown: () => shutdown.abort(),
    async importReference(payload: unknown): Promise<ApiResponse<MediaAsset>> {
      const parsed = z.strictObject({ projectId, referenceId: z.string() }).safeParse(payload);
      if (!parsed.success) return fail('INVALID_INPUT', 'Choose a project and shot reference.');
      const input = parsed.data;
      const reference = SHOT_REFERENCES.find(entry => entry.id === input.referenceId);
      if (!reference) return fail('INVALID_INPUT', 'Choose a built-in shot reference.');
      const origin: ResultAssetOrigin = { kind: 'shot-reference', resultId: reference.id };
      let directory: string | undefined;
      try {
        const existing = await assets.findByResultOrigin(input.projectId, origin);
        if (existing?.metadata) return ok(existing);
        let asset = existing;
        if (!asset) {
          // Electron can read packaged media, and the normal import transaction copies a real local file.
          directory = await mkdtemp(join(tmpdir(), 'openscene-shot-reference-'));
          const sourcePath = join(directory, reference.id + '.mp4');
          await writeFile(sourcePath, await readFile(join(referenceDirectory, reference.id + '.mp4')));
          try {
            asset = await assets.import({
              projectId: input.projectId, sourcePath, displayName: reference.label + '.mp4',
              kind: 'video', mimeType: 'video/mp4', resultOrigin: origin
            });
          } catch (error) {
            asset = await assets.findByResultOrigin(input.projectId, origin);
            if (!asset) throw error;
          }
        }
        return ok(await assets.updateMetadata({ projectId: input.projectId, assetId: asset.id, durationMs: 3000, width: 640, height: 360 }));
      } catch (error) {
        console.warn('[OpenScene][Reference import]', error);
        return fail('FILE_WRITE_FAILED', 'The reference clip could not be added to the project.');
      } finally {
        if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
      }
    },
    async generateImage(payload: unknown): Promise<ApiResponse<MediaAsset>> {
      const parsed = z.strictObject({ projectId, prompt: z.string().trim().min(1).max(4000) }).safeParse(payload);
      if (!parsed.success) return fail('INVALID_INPUT', 'Enter a reference image prompt.');
      if (generating || shutdown.signal.aborted) return fail('INVALID_INPUT', 'Wait for the active image generation to finish.');
      const input = parsed.data;
      generating = true;
      let directory: string | undefined;
      try {
        if (!await projects.open(input.projectId)) return fail('PROJECT_NOT_FOUND', 'Open a project before generating an image.');
        const key = await getGeminiKey();
        if (!key) return fail('INVALID_INPUT', 'Connect Gemini API in AI provider accounts to generate an image.');
        const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(180_000)]);
        const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
          method: 'POST', redirect: 'error', signal,
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20' },
          body: JSON.stringify({ model, input: input.prompt, store: false, response_format: { type: 'image', mime_type: 'image/png' } })
        });
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          return fail('UNKNOWN_ERROR', `Gemini image generation failed (HTTP ${response.status}).`);
        }
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        try {
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
            length += chunk.value.byteLength;
            if (length > maxResponseBytes) throw new Error('Image response too large');
            chunks.push(chunk.value);
          }
        } finally {
          await reader.cancel().catch(() => undefined);
        }
        const result = interaction.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        const encoded = result.steps.filter(step => step.type === 'model_output').flatMap(step => step.content ?? [])
          .find(part => part.type === 'image' && part.mime_type === 'image/png' && part.data)?.data;
        const bytes = Buffer.from(encoded ?? '', 'base64');
        if (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
          return fail('UNKNOWN_ERROR', 'Gemini did not return a PNG reference image.');
        }
        signal.throwIfAborted();
        directory = await mkdtemp(join(tmpdir(), 'openscene-reference-image-'));
        const sourcePath = join(directory, 'reference.png');
        await writeFile(sourcePath, bytes);
        const asset = await assets.import({ projectId: input.projectId, sourcePath, displayName: 'Generated reference.png', kind: 'image', mimeType: 'image/png' });
        return ok(asset);
      } catch {
        return fail('UNKNOWN_ERROR', 'The reference image could not be generated or saved.');
      } finally {
        if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
        generating = false;
      }
    }
  };
}
