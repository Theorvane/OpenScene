import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { createProductionAssetService } from '../src/main/productionAssets';
import { ProjectStore } from '../src/main/projectStore';

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01
]);

describe('production reference images with Google Flow (0 credits)', () => {
  it('generates and imports a Nano Banana reference image without requiring a Gemini API key', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openscene-prod-flow-img-'));
    try {
      const projects = new ProjectStore(join(root, 'projects'));
      const assets = new AssetLibraryStore(join(root, 'projects'), projects);
      const project = await projects.create({ name: 'Lookbook' });
      const getGeminiKey = vi.fn(async () => undefined);
      const generateImage = vi.fn(async ({ outputDirectory }: { outputDirectory: string }) => {
        const filePath = join(outputDirectory, 'out.png');
        await writeFile(filePath, VALID_PNG);
        return { filePath, mediaId: 'nano-01' };
      });
      const service = createProductionAssetService(projects, assets, root, getGeminiKey, { generateImage });

      const result = await service.generateImage({
        projectId: project.id,
        prompt: 'Soft morning studio light over ceramic mug',
        provider: 'google-flow',
        model: 'nano2',
        aspectRatio: '16:9'
      });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.kind).toBe('image');
        expect(result.value.mimeType).toBe('image/png');
        expect(result.value.displayName).toBe('Google Flow reference.png');
      }
      expect(getGeminiKey).not.toHaveBeenCalled();
      expect(generateImage).toHaveBeenCalledWith(expect.objectContaining({
        prompt: 'Soft morning studio light over ceramic mug',
        model: 'nano2',
        aspectRatio: '16:9'
      }), expect.any(AbortSignal));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
