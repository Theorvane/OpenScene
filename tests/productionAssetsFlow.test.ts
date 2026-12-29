import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { createProductionAssetService, type ProductionImageApprovalRequest } from '../src/main/productionAssets';
import { ProjectStore } from '../src/main/projectStore';

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01
]);

async function fixture(confirmGeneration = vi.fn(async (_request: ProductionImageApprovalRequest) => true)) {
  const root = await mkdtemp(join(tmpdir(), 'openscene-prod-assets-'));
  const projects = new ProjectStore(join(root, 'projects'));
  const assets = new AssetLibraryStore(join(root, 'projects'), projects);
  const project = await projects.create({ name: 'Lookbook' });
  const getGeminiKey = vi.fn(async () => undefined as string | undefined);
  const generateImage = vi.fn(async ({ outputDirectory }: { outputDirectory: string }) => {
    const filePath = join(outputDirectory, 'out.png');
    await writeFile(filePath, VALID_PNG);
    return { filePath, mediaId: 'nano-01' };
  });
  const service = createProductionAssetService(projects, assets, root, getGeminiKey, { generateImage }, confirmGeneration);
  return { root, projects, assets, project, getGeminiKey, generateImage, confirmGeneration, service };
}

describe('production reference images with Google Flow (0 credits)', () => {
  it('requires main confirmation and generates a Nano Banana reference image without requiring a Gemini API key', async () => {
    const f = await fixture();
    try {
      const result = await f.service.generateImage({
        projectId: f.project.id,
        prompt: 'Soft morning studio light over ceramic mug',
        provider: 'google-flow',
        model: 'nano2',
        aspectRatio: '16:9'
      });

      expect(f.confirmGeneration).toHaveBeenCalledExactlyOnceWith({
        projectId: f.project.id,
        provider: 'Google Flow',
        model: 'nano2',
        input: 'Soft morning studio light over ceramic mug',
        transmission: expect.stringMatching(/Google Flow/i),
        cost: expect.stringMatching(/0 Flow credits/i)
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.kind).toBe('image');
        expect(result.value.mimeType).toBe('image/png');
        expect(result.value.displayName).toBe('Google Flow reference.png');
      }
      expect(f.getGeminiKey).not.toHaveBeenCalled();
      expect(f.generateImage).toHaveBeenCalledOnce();
      expect(f.generateImage).toHaveBeenCalledWith(expect.objectContaining({
        prompt: 'Soft morning studio light over ceramic mug',
        model: 'nano2',
        aspectRatio: '16:9'
      }), expect.any(AbortSignal));
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  });

  it('blocks Flow and Gemini provider calls on deny or cancel and ignores renderer-only approved flags', async () => {
    const flow = await fixture(vi.fn(async () => false));
    try {
      const denied = await flow.service.generateImage({
        projectId: flow.project.id, prompt: 'Denied image', provider: 'google-flow', model: 'nano2'
      });
      expect(denied).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
      expect(flow.confirmGeneration).toHaveBeenCalledOnce();
      expect(flow.generateImage).not.toHaveBeenCalled();

      const withRendererFlag = await flow.service.generateImage({
        projectId: flow.project.id, prompt: 'Denied image', provider: 'google-flow', model: 'nano2', approved: true
      } as never);
      expect(withRendererFlag.ok).toBe(false);
      expect(flow.generateImage).not.toHaveBeenCalled();
      expect(flow.confirmGeneration).toHaveBeenCalledOnce();
    } finally {
      await rm(flow.root, { recursive: true, force: true });
    }

    const gemini = await fixture(vi.fn(async () => false));
    gemini.getGeminiKey.mockResolvedValue('fake-gemini-key');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    try {
      const denied = await gemini.service.generateImage({
        projectId: gemini.project.id, prompt: 'Denied Gemini image', provider: 'gemini'
      });
      expect(denied).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
      expect(gemini.confirmGeneration).toHaveBeenCalledOnce();
      expect(gemini.confirmGeneration).toHaveBeenCalledWith(expect.objectContaining({
        provider: 'Gemini API',
        model: 'gemini-nano-banana-2.1',
        cost: expect.stringMatching(/Unknown/i)
      }));
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      await rm(gemini.root, { recursive: true, force: true });
    }
  });

  it('fails closed when confirmation is unavailable and after the project disappears during confirmation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openscene-prod-assets-'));
    const projects = new ProjectStore(join(root, 'projects'));
    const assets = new AssetLibraryStore(join(root, 'projects'), projects);
    const project = await projects.create({ name: 'Lookbook' });
    const generateImage = vi.fn();
    const confirmGeneration = vi.fn(async () => true);
    try {
      const unconfirmed = createProductionAssetService(projects, assets, root, async () => undefined, { generateImage });
      expect(await unconfirmed.generateImage({
        projectId: project.id, prompt: 'No callback', provider: 'google-flow', model: 'nano2'
      })).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });

      const second = await projects.create({ name: 'Lookbook two' });
      confirmGeneration.mockImplementationOnce(async () => {
        await projects.delete(second.id);
        return true;
      });
      const service = createProductionAssetService(projects, assets, root, async () => undefined, { generateImage }, confirmGeneration);
      const result = await service.generateImage({
        projectId: second.id, prompt: 'Project disappears', provider: 'google-flow', model: 'nano2'
      });
      expect(result.ok).toBe(false);
      expect(generateImage).not.toHaveBeenCalled();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects a changed Gemini account before the provider request', async () => {
    const f = await fixture();
    const keys = ['first-key', 'rotated-key'];
    f.getGeminiKey.mockImplementation(async () => keys.shift());
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    try {
      const result = await f.service.generateImage({
        projectId: f.project.id, prompt: 'Rotated key', provider: 'gemini'
      });
      expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', message: expect.stringMatching(/connection changed/i) } });
      expect(f.confirmGeneration).toHaveBeenCalledOnce();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      await rm(f.root, { recursive: true, force: true });
    }
  });
});
