// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GOOGLE_FLOW_SETTINGS } from '../src/shared/googleFlow';

vi.mock('../src/renderer/src/AgentChatContext', () => ({ useAgentChat: () => ({ isBusy: false, pendingApproval: null }) }));

const i18nPath = '../src/renderer/src/i18n';
const { setLanguage } = await import(i18nPath);
const settingsPath = '../src/renderer/src/VideoGenerationSettings';
const { VideoGenerationSettings } = await import(settingsPath);
const dialogPath = '../src/renderer/src/CloudVideoDialog';
const { CloudVideoDialog } = await import(dialogPath);
const referencesPath = '../src/renderer/src/ProductionReferences';
const { GenerateReferenceImage } = await import(referencesPath);
const shotStudioPath = '../src/renderer/src/ShotStudio';
const { ShotStudio } = await import(shotStudioPath);

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('Google Flow desktop renderer surfaces', () => {
  it('renders Google Flow status, credits, and settings actions in VideoGenerationSettings', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    setLanguage('en');
    const loginGoogleFlow = vi.fn(async () => ({
      ok: true,
      value: {
        installed: true,
        uvAvailable: true,
        authenticated: true,
        userEmail: 'ultra@example.com',
        credits: 10000,
        settings: DEFAULT_GOOGLE_FLOW_SETTINGS
      }
    }));
    const updateGoogleFlowSettings = vi.fn(async () => ({
      ok: true,
      value: {
        installed: true,
        uvAvailable: true,
        authenticated: true,
        userEmail: 'ultra@example.com',
        credits: 10000,
        settings: { ...DEFAULT_GOOGLE_FLOW_SETTINGS, browserVisibility: 'headed', maxCredits: 15 }
      }
    }));
    Object.assign(window, {
      videoTool: {
        listVideoGenerationConnections: vi.fn(async () => ({ ok: true, value: [] })),
        configureVideoGeneration: vi.fn(async () => ({ ok: true, value: [] })),
        getGoogleFlowStatus: vi.fn(async () => ({
          ok: true,
          value: {
            installed: true,
            uvAvailable: true,
            authenticated: true,
            userEmail: 'ultra@example.com',
            credits: 10000,
            settings: DEFAULT_GOOGLE_FLOW_SETTINGS
          }
        })),
        installGoogleFlow: vi.fn(),
        loginGoogleFlow,
        updateGoogleFlowSettings
      }
    });

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(VideoGenerationSettings, { visible: true })));
      expect(host.textContent).toContain('Google Flow (Ultra / Flow credits)');
      expect(host.textContent).toContain('Connected (ultra@example.com) · 10000 Flow credits');

      const signInButton = [...host.querySelectorAll('button')].find(button => button.textContent === 'Sign in again');
      expect(signInButton).toBeDefined();
      await act(async () => signInButton!.click());
      expect(loginGoogleFlow).toHaveBeenCalledOnce();

      const saveButton = [...host.querySelectorAll('button')].find(button => button.textContent === 'Save Flow settings');
      expect(saveButton).toBeDefined();
      await act(async () => saveButton!.click());
      expect(updateGoogleFlowSettings).toHaveBeenCalledOnce();
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('offers Google Flow models, discrete durations, and explicit approval in CloudVideoDialog', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    setLanguage('en');
    Object.assign(window, {
      videoTool: {
        listVideoGenerationConnections: vi.fn(async () => ({
          ok: true,
          value: [{ provider: 'google-flow', id: 'google-flow', label: 'ultra@example.com' }]
        }))
      }
    });
    const onRender = vi.fn(async () => null);
    const editor = {
      project: {
        id: 'proj-1',
        assets: [
          { id: 'img-1', kind: 'image', mimeType: 'image/png', byteLength: 1024, displayName: 'start.png' },
          { id: 'img-2', kind: 'image', mimeType: 'image/jpeg', byteLength: 2048, displayName: 'end.jpg' }
        ]
      }
    };

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(CloudVideoDialog, {
        editor: editor as never,
        disabled: false,
        initialPrompt: 'Golden hour forest push-in',
        initialName: 'Forest shot',
        initialImage: 'img-1',
        onOpenSettings: vi.fn(),
        onRender
      })));
      const trigger = host.querySelector('button');
      expect(trigger?.textContent).toBe('AI video');
      await act(async () => trigger!.click());

      expect(document.body.textContent).toContain('Google Flow (Flow credits)');
      expect(document.body.textContent).toContain('Veo 3.1 Lite · Lower Priority (Ultra 0 credits)');
      expect(document.body.textContent).toContain('Omni 1.2 Flash');
      expect(document.body.textContent).toContain('End-frame image (optional)');
      expect(document.body.textContent).toContain('Max credits cap (optional)');

      const approvalBox = document.body.querySelector<HTMLInputElement>('input[type="checkbox"]');
      expect(approvalBox).not.toBeNull();
      await act(async () => approvalBox!.click());

      const submit = [...document.body.querySelectorAll<HTMLButtonElement>('button[type="submit"]')][0];
      expect(submit?.disabled).toBe(false);
      await act(async () => submit!.click());

      expect(onRender).toHaveBeenCalledWith('Forest shot', 'Golden hour forest push-in', expect.objectContaining({
        provider: 'google-flow',
        connectionId: 'google-flow',
        model: 'veo-lite',
        durationSeconds: 6,
        referenceAssetId: 'img-1',
        approved: true
      }));
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('queues cloud video generation, shows a failed job from comfyList, and retries with fresh consent in ShotStudio', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    setLanguage('en');
    const connection = { provider: 'google-flow', id: 'google-flow', label: 'ultra@example.com' };
    const failedJob = {
      projectId: 'proj-1', jobId: 'cloud-job-1', status: 'failed' as const, stage: 'finished' as const,
      productionKind: 'cloud' as const, error: 'Generation was cancelled or not approved. No provider request was sent.'
    };
    let listResponse: (typeof failedJob)[] = [];
    const comfyStart = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { jobId: 'cloud-job-1' } })
      .mockResolvedValueOnce({ ok: true, value: { jobId: 'cloud-job-2' } });
    const comfyList = vi.fn(async () => ({ ok: true, value: listResponse }));
    const listVideoGenerationConnections = vi.fn(async () => ({ ok: true, value: [connection] }));
    Object.assign(window, {
      videoTool: {
        comfyStart,
        comfyList,
        comfyCancel: vi.fn(),
        listVideoGenerationConnections,
        getGoogleFlowStatus: vi.fn(async () => ({ ok: true, value: { installed: true, uvAvailable: true, authenticated: true, settings: DEFAULT_GOOGLE_FLOW_SETTINGS } }))
      }
    });
    const graphKey = 'openscene.shot-graph:proj-1';
    localStorage.setItem(graphKey, JSON.stringify({
      order: ['scene'], links: ['scene'], images: [], scene: '', audio: '', name: 'Denied shot',
      notes: { description: 'Denied cloud clip', characters: [] }
    }));
    const editor = {
      project: { id: 'proj-1', name: 'Project', assets: [] },
      hasUnsavedTimeline: false,
      saveTimeline: vi.fn(async () => true),
      importAssets: vi.fn(async () => []),
      isBusy: false,
      refreshProjects: vi.fn(),
      projects: []
    };

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(ShotStudio, {
        editor: editor as never,
        onOpenGenerationSettings: vi.fn(),
        onOpenResult: vi.fn()
      })));
      const aiButton = () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'AI video')!;
      const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;
      await act(async () => aiButton().click());
      await vi.waitFor(() => expect(dialog()?.querySelector('select')).not.toBeNull());
      const approvalBox = dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      await act(async () => approvalBox.click());
      const submit = dialog().querySelector<HTMLButtonElement>('button[type="submit"]')!;
      await act(async () => { submit.click(); });
      await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')).toBeNull());
      expect(comfyStart).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        projectId: 'proj-1', shotName: 'Denied shot', prompt: 'Denied cloud clip',
        cloudVideo: expect.objectContaining({ provider: 'google-flow', approved: true })
      }));

      listResponse = [failedJob];
      await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('cancelled or not approved'), { timeout: 3500 });
      await act(async () => aiButton().click());
      await vi.waitFor(() => expect(dialog()?.querySelector('select')).not.toBeNull());
      const retryBox = dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      expect(retryBox.checked).toBe(false);
      const retrySubmit = dialog().querySelector<HTMLButtonElement>('button[type="submit"]')!;
      expect(retrySubmit.disabled).toBe(true);
      await act(async () => retryBox.click());
      expect(retrySubmit.disabled).toBe(false);
      await act(async () => { retrySubmit.click(); });
      await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')).toBeNull());
      expect(comfyStart).toHaveBeenCalledTimes(2);
      expect(comfyStart).toHaveBeenLastCalledWith(expect.objectContaining({
        cloudVideo: expect.objectContaining({ provider: 'google-flow', approved: true })
      }));
    } finally {
      localStorage.removeItem(graphKey);
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it('offers 0-credit Google Flow Nano Banana image generation in GenerateReferenceImage', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    setLanguage('en');
    const generateReferenceImage = vi.fn(async () => ({
      ok: true,
      value: { id: 'gen-img-1', kind: 'image', mimeType: 'image/png', byteLength: 512, displayName: 'Google Flow reference.png' }
    }));
    Object.assign(window, {
      videoTool: {
        getGoogleFlowStatus: vi.fn(async () => ({
          ok: true,
          value: { installed: true, uvAvailable: true, authenticated: true, credits: 10000, settings: DEFAULT_GOOGLE_FLOW_SETTINGS }
        })),
        generateReferenceImage
      }
    });
    const mergeAssetsIntoProject = vi.fn();
    const onCreated = vi.fn();
    const editor = {
      isBusy: false,
      project: { id: 'proj-1', assets: [] },
      mergeAssetsIntoProject
    };

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(GenerateReferenceImage, {
        editor: editor as never,
        onCreated
      })));
      const trigger = host.querySelector('button');
      await act(async () => trigger!.click());

      expect(document.body.textContent).toContain('Google Flow (0 Flow credits · Nano Banana)');
      expect(document.body.textContent).toContain('Nano Banana 2.1 (0 Flow credits)');

      const textarea = document.body.querySelector<HTMLTextAreaElement>('textarea');
      expect(textarea).not.toBeNull();
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      await act(async () => {
        setter?.call(textarea, 'Studio product still');
        textarea!.dispatchEvent(new Event('input', { bubbles: true }));
      });

      const submit = [...document.body.querySelectorAll<HTMLButtonElement>('button[type="submit"]')][0];
      expect(submit?.textContent).toContain('Generate with Google Flow (0 credits)');
      await act(async () => submit!.click());

      expect(generateReferenceImage).toHaveBeenCalledWith({
        projectId: 'proj-1',
        prompt: 'Studio product still',
        provider: 'google-flow',
        model: 'nano2',
        aspectRatio: '16:9'
      });
      expect(mergeAssetsIntoProject).toHaveBeenCalled();
      expect(onCreated).toHaveBeenCalledWith('gen-img-1');
    } finally {
      await act(async () => root.unmount());
    }
  });
});
