// @vitest-environment jsdom
import { act, createElement, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const i18nPath = '../src/renderer/src/i18n';
const { LANGUAGE_STORAGE_KEY, setLanguage, translate } = await import(i18nPath) as {
  LANGUAGE_STORAGE_KEY: string;
  setLanguage: (language: 'ko' | 'en') => void;
  translate: (message: string, language: 'ko' | 'en') => string;
};
import type { AgentChatDisplayMessage, AgentChatHistoryEntry, AgentChatStoredConversation } from '../src/shared/agentChat';
import { AI_DOMAIN_MODEL_STORAGE_KEY, getDomainModels } from '../src/shared/aiDomainModels';
import { getLlmProvider } from '../src/shared/llmProviders';
import type { ShortsJob } from '../src/shared/shortsTypes';
import type { LocalProjectSnapshot } from '../src/shared/timelineTypes';
import { DEFAULT_CLIP_EFFECTS } from '../src/shared/timelineTypes';
import { writeFirstRunOnboardingCompletion } from '../src/renderer/src/firstRunOnboardingPreference';

type RequestedShortsCardSummaryLike = {
  readonly sourceProjectId: string;
  readonly jobId: string;
  readonly stage: ShortsJob['stage'];
  readonly stageLabel: string;
  readonly cleanupComplete: boolean;
  readonly candidateCount: number;
  readonly resultCount: number;
  readonly ownedProjectIds: readonly string[];
};
type ExtractRequestedShortsCards = (
  message: AgentChatDisplayMessage,
  activeProjectId: string | null
) => readonly RequestedShortsCardSummaryLike[];
let extractRequestedShortsCards: ExtractRequestedShortsCards;

type WrapperComponent = ComponentType<{ readonly children: ReactNode }>;
let ThemeProvider: WrapperComponent;
let LlmProvider: WrapperComponent;
let ChatGptAuthProvider: WrapperComponent;
let AiDomainModelProvider: WrapperComponent;
let ModelVisibilityProvider: WrapperComponent;
let App: ComponentType;

function makeProject(id: string, name = id): LocalProjectSnapshot {
  return {
    schemaVersion: 4,
    id,
    name,
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    ai: {} as LocalProjectSnapshot['ai'],
    assets: [
      {
        id: 'asset-video-1',
        displayName: `${name}-source.mp4`,
        kind: 'video',
        mimeType: 'video/mp4',
        projectRelativePath: 'assets/source.mp4',
        byteLength: 1024,
        createdAt: '2026-11-30T00:00:00.000Z',
        updatedAt: '2026-11-30T00:00:00.000Z',
        metadata: { durationMs: 24000, width: 640, height: 360 }
      }
    ],
    timeline: {
      schemaVersion: 3,
      transitions: [],
      tracks: [
        {
          id: 'video',
          name: 'Video',
          kind: 'video',
          clips: [
            {
              id: 'clip-1',
              assetId: 'asset-video-1',
              timelineStartMs: 0,
              sourceStartMs: 1000,
              sourceEndMs: 5000,
              sourceDurationMs: 24000,
              effects: DEFAULT_CLIP_EFFECTS,
              keyframes: []
            }
          ]
        }
      ]
    }
  };
}

function makeReviewJob(sourceProjectId: string, jobId = 'job1', overrides: Partial<ShortsJob> = {}): ShortsJob {
  return {
    id: jobId,
    sourceProjectId,
    sourceAssetId: 'asset-video-1',
    stage: 'review',
    cleanupComplete: true,
    createdAt: '2026-11-30T01:00:00.000Z',
    updatedAt: '2026-11-30T01:00:00.000Z',
    items: [],
    recipes: [1, 2, 3].map((index) => ({
      version: 1,
      sourceProjectId,
      sourceAssetId: 'asset-video-1',
      sourceDurationMs: 24000,
      sourceSha256: 'a'.repeat(64),
      sourceDimensions: { width: 640, height: 360 },
      createdAt: '2026-11-30T01:00:00.000Z',
      output: { width: 1080, height: 1920, frameRate: 30, fit: 'contain' },
      evidenceSnapshot: [{ id: `cue-${index}`, startMs: 1000, endMs: 5000, text: `Authored evidence ${index}` }],
      candidate: {
        id: `c${index}`,
        startMs: (index - 1) * 6000 + 1000,
        endMs: (index - 1) * 6000 + 5000,
        reason: `Highlight reason ${index}`,
        evidenceIds: [`cue-${index}`],
        context: { completeThought: true, notes: 'Authored fixture' }
      }
    })),
    ...overrides
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const ok = <T,>(value: T) => ({ ok: true as const, value });
const fail = (message = 'Fixture unavailable') => ({ ok: false as const, error: { code: 'STORAGE_FAILED' as const, message } });

describe('requestedShortsCard pure structural parser', () => {
  beforeAll(async () => {
    const cardPath = '../src/renderer/src/editor/requestedShortsCard';
    ({ extractRequestedShortsCards } = await import(cardPath));
  });

  it('extracts reviewable cards strictly from validated shorts tool payloads in project scope', () => {
    const jobA = makeReviewJob('projectA', 'job1', {
      items: [{ candidateId: 'c1', resultProjectId: 'r1', status: 'ready' }]
    });
    const toolMessage: AgentChatDisplayMessage = {
      id: 'm1',
      role: 'tool',
      toolName: 'startShortsSelection',
      text: JSON.stringify(ok(jobA))
    };

    expect(extractRequestedShortsCards(toolMessage, 'projectA')).toEqual([
      {
        sourceProjectId: 'projectA',
        jobId: 'job1',
        stage: 'review',
        stageLabel: '후보 검토 대기',
        cleanupComplete: true,
        candidateCount: 3,
        resultCount: 1,
        ownedProjectIds: ['projectA', 'r1']
      }
    ]);
    // Result project owned by the job stays in scope and resolves back to sourceProjectId + jobId.
    expect(extractRequestedShortsCards(toolMessage, 'r1')).toHaveLength(1);
    expect(extractRequestedShortsCards(toolMessage, 'r1')[0]?.sourceProjectId).toBe('projectA');
    // Unrelated project or missing project yields zero cards.
    expect(extractRequestedShortsCards(toolMessage, 'projectB')).toEqual([]);
    expect(extractRequestedShortsCards(toolMessage, null)).toEqual([]);
  });

  it('rejects plain user/assistant messages, non-shorts tools, failed payloads, and non-reviewable jobs', () => {
    const jobA = makeReviewJob('projectA', 'job1');
    const serialized = JSON.stringify(ok(jobA));
    expect(extractRequestedShortsCards({ id: 'u1', role: 'user', text: '쇼츠 만들어줘' }, 'projectA')).toEqual([]);
    expect(extractRequestedShortsCards({ id: 'u2', role: 'user', text: serialized }, 'projectA')).toEqual([]);
    expect(extractRequestedShortsCards({ id: 'a1', role: 'assistant', text: serialized }, 'projectA')).toEqual([]);
    expect(extractRequestedShortsCards({ id: 't1', role: 'tool', toolName: 'getProjectTimeline', text: serialized }, 'projectA')).toEqual([]);
    expect(extractRequestedShortsCards({ id: 't2', role: 'tool', toolName: 'startShortsSelection', text: JSON.stringify(fail()) }, 'projectA')).toEqual([]);
    expect(extractRequestedShortsCards({ id: 't3', role: 'tool', toolName: 'startShortsSelection', text: '{not-json' }, 'projectA')).toEqual([]);
    expect(
      extractRequestedShortsCards(
        { id: 't4', role: 'tool', toolName: 'startShortsSelection', text: JSON.stringify(ok({ ...jobA, stage: 'selecting', recipes: [] })) },
        'projectA'
      )
    ).toEqual([]);
  });

  it('resolves parent-linked export runs and deduplicates listShortsJobs payloads', () => {
    const sourceJob = makeReviewJob('projectA', 'job1', {
      stage: 'completed',
      items: [{ candidateId: 'c1', resultProjectId: 'r1', status: 'ready' }]
    });
    const exportRun: ShortsJob = {
      id: 'batch-1',
      parentJobId: 'job1',
      sourceProjectId: 'projectA',
      sourceAssetId: 'asset-video-1',
      stage: 'exporting',
      cleanupComplete: false,
      createdAt: '2026-11-30T02:00:00.000Z',
      updatedAt: '2026-11-30T02:00:00.000Z',
      items: [{ candidateId: 'c1', resultProjectId: 'r1', status: 'exporting' }]
    };

    const exportCards = extractRequestedShortsCards(
      { id: 't-export', role: 'tool', toolName: 'exportShortsVideos', text: JSON.stringify(ok(exportRun)) },
      'projectA'
    );
    expect(exportCards).toHaveLength(1);
    expect(exportCards[0]).toMatchObject({ sourceProjectId: 'projectA', jobId: 'job1', stage: 'exporting', resultCount: 1 });

    const listCards = extractRequestedShortsCards(
      { id: 't-list', role: 'tool', toolName: 'listShortsJobs', text: JSON.stringify(ok([sourceJob, exportRun])) },
      'projectA'
    );
    expect(listCards).toHaveLength(1);
    expect(listCards[0]).toMatchObject({ sourceProjectId: 'projectA', jobId: 'job1', candidateCount: 3, resultCount: 1 });
  });
});

describe('NL-first shorts review entry in actual conversational AppShell', () => {
  let root: Root;
  let container: HTMLDivElement;
  let disk: Map<string, LocalProjectSnapshot>;
  let jobs: ShortsJob[];
  let historyEntries: AgentChatHistoryEntry[];
  let storedConversations: Map<string, AgentChatStoredConversation>;
  let bridge: {
    listProjects: ReturnType<typeof vi.fn>;
    openProject: ReturnType<typeof vi.fn>;
    createEditVersion: ReturnType<typeof vi.fn>;
    saveTimeline: ReturnType<typeof vi.fn>;
    onProjectTimelineChanged: ReturnType<typeof vi.fn>;
    onTimelineMenuCommand: ReturnType<typeof vi.fn>;
    updateTimelineMenuState: ReturnType<typeof vi.fn>;
    onUpdaterStateChanged: ReturnType<typeof vi.fn>;
    getUpdaterState: ReturnType<typeof vi.fn>;
    getFfmpegRuntimeStatus: ReturnType<typeof vi.fn>;
    getAssetPlaybackUrl: ReturnType<typeof vi.fn>;
    getTitleFontData: ReturnType<typeof vi.fn>;
    getProviderCredentialStatus: ReturnType<typeof vi.fn>;
    providerModels: ReturnType<typeof vi.fn>;
    getChatGptOAuthStatus: ReturnType<typeof vi.fn>;
    agentChatHistoryList: ReturnType<typeof vi.fn>;
    agentChatHistoryGet: ReturnType<typeof vi.fn>;
    agentChatSend: ReturnType<typeof vi.fn>;
    agentChatApprove: ReturnType<typeof vi.fn>;
    agentChatReset: ReturnType<typeof vi.fn>;
    agentChatCancel: ReturnType<typeof vi.fn>;
    agentChatCompact: ReturnType<typeof vi.fn>;
    shortsStart: ReturnType<typeof vi.fn>;
    shortsList: ReturnType<typeof vi.fn>;
    shortsGet: ReturnType<typeof vi.fn>;
    shortsMaterialize: ReturnType<typeof vi.fn>;
    shortsExport: ReturnType<typeof vi.fn>;
    shortsCancel: ReturnType<typeof vi.fn>;
    getExportJob: ReturnType<typeof vi.fn>;
    openExportResult: ReturnType<typeof vi.fn>;
    revealExportResult: ReturnType<typeof vi.fn>;
    deleteProject: ReturnType<typeof vi.fn>;
    renameProject: ReturnType<typeof vi.fn>;
    createProject: ReturnType<typeof vi.fn>;
    openProjectFolder: ReturnType<typeof vi.fn>;
  };

  function visibleButtons(rootEl: ParentNode = container): HTMLButtonElement[] {
    return [...rootEl.querySelectorAll('button')].filter((item) => !item.closest('[hidden]'));
  }

  function findButton(text: string, rootEl: ParentNode = container): HTMLButtonElement {
    const match = visibleButtons(rootEl).find(
      (item) => [text, translate(text, 'ko')].some(label => item.textContent?.includes(label) || item.getAttribute('aria-label')?.includes(label))
    );
    expect(match, `Missing visible button: ${text}`).toBeDefined();
    return match!;
  }

  async function clickButton(text: string, rootEl: ParentNode = container): Promise<void> {
    await act(async () => {
      findButton(text, rootEl).click();
    });
  }

  async function selectSidebarProject(name: string): Promise<void> {
    const sidebar = container.querySelector('#desktop-sidebar');
    expect(sidebar).not.toBeNull();
    const projectButton = [...sidebar!.querySelectorAll<HTMLButtonElement>('.desktop-project-row__select')].find(
      (item) => item.textContent?.trim() === name
    );
    expect(projectButton, `Missing project row: ${name}`).toBeDefined();
    await act(async () => {
      projectButton!.click();
    });
  }

  async function setTextareaValue(textarea: HTMLTextAreaElement, value: string): Promise<void> {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  function assertZeroPersistentShortsUi(): void {
    const buttons = visibleButtons();
    expect(buttons.some((item) => item.textContent?.includes('쇼츠 후보 검토'))).toBe(false);
    expect(buttons.some((item) => item.textContent?.includes('요청한 쇼츠 검토 다시 열기'))).toBe(false);
    expect(buttons.some((item) => item.textContent?.includes('요청한 쇼츠 검토 열기'))).toBe(false);
    const headings = [...container.querySelectorAll('h3')].filter((item) => !item.closest('[hidden]'));
    expect(headings.some((item) => item.textContent?.includes('요청한 작업'))).toBe(false);
    expect(headings.some((item) => item.textContent?.includes('편집 결과'))).toBe(false);
    expect(container.querySelector('[data-testid="agent-chat-shorts-card"]')).toBeNull();
    expect(container.querySelector('[aria-label="요청한 쇼츠 검토"]')).toBeNull();
    expect(container.querySelector('.shorts-section')).toBeNull();
  }

  async function mountActualApp(): Promise<void> {
    await act(async () => {
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(
            LlmProvider,
            null,
            createElement(
              ChatGptAuthProvider,
              null,
              createElement(
                AiDomainModelProvider,
                null,
                createElement(ModelVisibilityProvider, null, createElement(App))
              )
            )
          )
        )
      );
    });
  }

  beforeAll(async () => {
    const themePath = '../src/renderer/src/ThemeProvider';
    const llmPath = '../src/renderer/src/LlmProviderContext';
    const chatGptPath = '../src/renderer/src/ChatGptAuthContext';
    const domainModelPath = '../src/renderer/src/AiDomainModelContext';
    const visibilityPath = '../src/renderer/src/ModelVisibilityContext';
    const appPath = '../src/renderer/src/App';
    ({ ThemeProvider } = await import(themePath));
    ({ LlmProvider } = await import(llmPath));
    ({ ChatGptAuthProvider } = await import(chatGptPath));
    ({ AiDomainModelProvider } = await import(domainModelPath));
    ({ ModelVisibilityProvider } = await import(visibilityPath));
    ({ App } = await import(appPath));
  });

  beforeEach(async () => {
    const values = new Map<string, string>();
    const storage: Storage = {
      get length() {
        return values.size;
      },
      key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
      clear: () => values.clear()
    };
    vi.stubGlobal('localStorage', storage);
    Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
    writeFirstRunOnboardingCompletion(storage);

    const availableModel = getDomainModels('edit-agent').find((model) => {
      if (!model.available) return false;
      const provider = getLlmProvider(model.providerId);
      return provider?.credentialKey !== undefined;
    });
    expect(availableModel).toBeDefined();
    const availableProvider = getLlmProvider(availableModel!.providerId)!;
    storage.setItem(AI_DOMAIN_MODEL_STORAGE_KEY, JSON.stringify({ 'edit-agent': availableModel!.id }));

    Object.assign(globalThis, {
      IS_REACT_ACT_ENVIRONMENT: true,
      ResizeObserver: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    });
    if (typeof HTMLElement.prototype.scrollIntoView !== 'function') {
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
    }
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({
        matches: false,
        media: '(prefers-color-scheme: dark)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      }))
    });

    disk = new Map([
      ['projectA', makeProject('projectA', 'Project A')],
      ['projectB', makeProject('projectB', 'Project B')],
      ['r1', makeProject('r1', 'Short 1')],
      ['r2', makeProject('r2', 'Short 2')],
      ['r3', makeProject('r3', 'Short 3')]
    ]);
    jobs = [];
    historyEntries = [];
    storedConversations = new Map();

    bridge = {
      listProjects: vi.fn(async () => ok([...disk.values()])),
      openProject: vi.fn(async ({ projectId }: { projectId: string }) => {
        const found = disk.get(projectId);
        return found ? ok(found) : fail('Project not found');
      }),
      createEditVersion: vi.fn(async ({ projectId }: { projectId: string }) => {
        const source = disk.get(projectId);
        if (source === undefined) return fail('Project not found');
        const version = { ...source, id: 'edit-v2', name: '편집 2', editVersion: { rootProjectId: source.id, number: 2 } };
        disk.set(version.id, version);
        return ok(version);
      }),
      saveTimeline: vi.fn(async ({ projectId, timeline }) => {
        const existing = disk.get(projectId);
        if (!existing) return fail('Project not found');
        const saved = { ...existing, timeline };
        disk.set(projectId, saved);
        return ok(saved);
      }),
      onProjectTimelineChanged: vi.fn(() => () => {}),
      onTimelineMenuCommand: vi.fn(() => () => {}),
      updateTimelineMenuState: vi.fn(),
      onUpdaterStateChanged: vi.fn(() => () => {}),
      getUpdaterState: vi.fn(async () => ok({ kind: 'idle' })),
      getFfmpegRuntimeStatus: vi.fn(async () => ok({ available: false, reason: 'stub' })),
      getAssetPlaybackUrl: vi.fn(async () => fail('media stub')),
      getTitleFontData: vi.fn(async () => fail('font stub')),
      getProviderCredentialStatus: vi.fn(async () => ok({ [availableProvider.credentialKey!]: true })),
      providerModels: vi.fn(async () => ok([availableModel])),
      getChatGptOAuthStatus: vi.fn(async () => ok({ kind: 'disconnected' })),
      agentChatHistoryList: vi.fn(async () => ok(historyEntries)),
      agentChatHistoryGet: vi.fn(async ({ projectId, conversationId }: { projectId: string; conversationId: string }) =>
        ok(storedConversations.get(`${projectId}:${conversationId}`) ?? null)
      ),
      agentChatSend: vi.fn(async ({ conversationId, text }: { conversationId: string; text: string }) =>
        ok({
          conversationId,
          messages: [
            { id: 'u-1', role: 'user', text },
            { id: 'a-1', role: 'assistant', text: '이 프로젝트에서는 일반 편집으로 진행합니다.' }
          ],
          pendingApproval: null,
          status: 'idle'
        })
      ),
      agentChatApprove: vi.fn(async ({ conversationId }: { conversationId: string }) =>
        ok({ conversationId, messages: [], pendingApproval: null, status: 'idle' })
      ),
      agentChatReset: vi.fn(async ({ conversationId }: { conversationId: string }) =>
        ok({ conversationId, messages: [], pendingApproval: null, status: 'idle' })
      ),
      agentChatCancel: vi.fn(async ({ conversationId }: { conversationId: string }) =>
        ok({ conversationId, messages: [], pendingApproval: null, status: 'idle' })
      ),
      agentChatCompact: vi.fn(async ({ conversationId }: { conversationId: string }) =>
        ok({ conversationId, messages: [], pendingApproval: null, status: 'idle' })
      ),
      shortsStart: vi.fn(),
      shortsList: vi.fn(async ({ projectId }: { projectId: string }) =>
        ok(jobs.filter((job) => job.sourceProjectId === projectId))
      ),
      shortsGet: vi.fn(async ({ jobId }: { jobId: string }) => {
        const found = jobs.find((job) => job.id === jobId);
        return found ? ok(found) : fail('Job not found');
      }),
      shortsMaterialize: vi.fn(async ({ jobId, candidateIds }: { jobId: string; candidateIds: readonly string[] }) => {
        jobs = jobs.map((job) =>
          job.id === jobId
            ? {
                ...job,
                stage: 'completed' as const,
                items: candidateIds.map((candidateId) => ({
                  candidateId,
                  resultProjectId: `r${candidateId.slice(1)}`,
                  status: 'ready' as const
                }))
              }
            : job
        );
        return ok(jobs.find((job) => job.id === jobId)!);
      }),
      shortsExport: vi.fn(async ({ jobId, resultProjectIds }: { jobId: string; resultProjectIds: readonly string[] }) => {
        const sourceJob = jobs.find((job) => job.id === jobId)!;
        const run: ShortsJob = {
          ...sourceJob,
          id: `batch-${jobs.length}`,
          parentJobId: jobId,
          stage: 'exporting',
          cleanupComplete: false,
          createdAt: '2026-11-30T02:00:00.000Z',
          items: resultProjectIds.map((resultProjectId) => ({
            candidateId: `c${resultProjectId.slice(1)}`,
            resultProjectId,
            status: 'exporting'
          }))
        };
        jobs = [...jobs, run];
        return ok(run);
      }),
      shortsCancel: vi.fn(async ({ jobId }: { jobId: string }) => {
        jobs = jobs.map((job) => (job.id === jobId ? { ...job, stage: 'cancelling', cleanupComplete: false } : job));
        return ok({ accepted: true });
      }),
      getExportJob: vi.fn(async () => fail('no export job')),
      openExportResult: vi.fn(async () => ok({ opened: true })),
      revealExportResult: vi.fn(async () => ok({ revealed: true })),
      deleteProject: vi.fn(async () => ok({ deleted: true })),
      renameProject: vi.fn(async () => ok({ renamed: true })),
      createProject: vi.fn(async () => fail('unused')),
      openProjectFolder: vi.fn(async () => fail('unused'))
    };

    Object.defineProperty(window, 'videoTool', { configurable: true, value: bridge });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders zero persistent Shorts UI on an ordinary project and never triggers shorts from plain user keywords', async () => {
    await mountActualApp();
    await selectSidebarProject('Project A');

    // Actual AppShell conversational surface is mounted and visible.
    const chatSurface = container.querySelector('.desktop-shell__chat');
    expect(chatSurface).not.toBeNull();
    expect(chatSurface!.hasAttribute('hidden')).toBe(false);
    expect(container.querySelectorAll('#desktop-sidebar')).toHaveLength(1);

    assertZeroPersistentShortsUi();
    expect(bridge.shortsStart).not.toHaveBeenCalled();

    // Send a plain user message mentioning "쇼츠 만들어줘" without a validated shorts tool result.
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit Agent prompt"]');
    expect(textarea).not.toBeNull();
    await setTextareaValue(textarea!, '쇼츠 만들어줘');
    await clickButton('Send Edit Agent prompt', chatSurface!);

    expect(bridge.agentChatSend).toHaveBeenCalledTimes(1);
    expect(bridge.shortsStart).not.toHaveBeenCalled();
    expect(chatSurface!.textContent).toContain('쇼츠 만들어줘');
    assertZeroPersistentShortsUi();
  });

  it('renders a conversation card in actual AppShell chat for a validated shorts tool result and opens the single sidebar review', async () => {
    const job1 = makeReviewJob('projectA', 'job1');
    jobs = [job1];
    historyEntries = [
      {
        projectId: 'projectA',
        projectName: 'Project A',
        conversationId: 'conv-shorts-a',
        title: 'Shorts selection chat',
        updatedAt: '2026-11-30T01:05:00.000Z',
        messageCount: 3
      }
    ];
    storedConversations.set('projectA:conv-shorts-a', {
      id: 'conv-shorts-a',
      title: 'Shorts selection chat',
      createdAt: '2026-11-30T01:00:00.000Z',
      updatedAt: '2026-11-30T01:05:00.000Z',
      messages: [
        { id: 'm1', role: 'user', text: '이 영상으로 쇼츠 후보 뽑아줘' },
        { id: 'm2', role: 'tool', toolName: 'startShortsSelection', text: JSON.stringify(ok(job1)) },
        { id: 'm3', role: 'assistant', text: '쇼츠 후보 3개를 찾았습니다. 검토 패널에서 확인하세요.' }
      ]
    });

    await mountActualApp();
    await selectSidebarProject('Project A');

    await clickButton('Shorts selection chat', container.querySelector('#desktop-sidebar')!);

    const chatSurface = container.querySelector('.desktop-shell__chat')!;
    const card = chatSurface.querySelector('[data-testid="agent-chat-shorts-card"]');
    expect(card).not.toBeNull();
    expect(card!.textContent).toContain('후보 검토 대기');
    expect(card!.textContent).toContain('후보 3개');
    expect(container.querySelector('[aria-label="요청한 쇼츠 검토"]')).toBeNull();

    await clickButton('요청한 쇼츠 검토 열기', chatSurface);

    expect(container.querySelectorAll('#desktop-sidebar')).toHaveLength(1);
    const reviews = container.querySelectorAll('[aria-label="요청한 쇼츠 검토"]');
    expect(reviews).toHaveLength(1);
    expect(reviews[0]!.hasAttribute('hidden')).toBe(false);
    expect(reviews[0]!.textContent).toContain('원본 작업 job1');
    expect(bridge.shortsStart).not.toHaveBeenCalled();
  });

  it('opens the matching transcript and preserves separate drafts across the nested edit-version tree', async () => {
    const edit = { ...makeProject('cut-2', '편집 2'), editVersion: { rootProjectId: 'projectA', number: 2 } };
    disk.set(edit.id, edit);
    for (const [projectId, chatTab, title] of [
      ['projectA', 'original', 'Original transcript'],
      ['projectA', 'edit', 'First cut transcript'],
      [edit.id, 'edit', 'Second cut transcript']
    ] as const) {
      const conversationId = `${projectId}-${chatTab}`;
      const updatedAt = '2026-11-30T01:05:00.000Z';
      historyEntries.push({ projectId, projectName: projectId, chatTab, conversationId, title, updatedAt, messageCount: 1 });
      storedConversations.set(`${projectId}:${conversationId}`, {
        id: conversationId, title, chatTab, createdAt: updatedAt, updatedAt,
        messages: [{ id: 'msg', role: 'user', text: title }]
      });
    }
    await mountActualApp();
    await selectSidebarProject('Project A');
    const chat = container.querySelector('.desktop-shell__chat')!;
    const tabs = container.querySelector('.edit-version-tabs')!;
    const sidebar = container.querySelector('#desktop-sidebar')!;
    expect(chat.textContent).toContain('First cut transcript');
    expect(chat.textContent).not.toContain('Original transcript');
    const projectTree = sidebar.querySelector('[title="Project A"]')!.closest('.desktop-project-row')!.parentElement!;
    expect(projectTree.querySelectorAll('[data-chat-tab]')).toHaveLength(2);
    expect([...projectTree.querySelectorAll('[data-chat-tab]')].map(row => row.getAttribute('data-chat-tab'))).toEqual(['edit', 'edit']);
    expect(sidebar.querySelector('[aria-label="새 채팅 세션"]')).toBeNull();
    await setTextareaValue(chat.querySelector('textarea')!, 'Edit draft');
    await clickButton('Second cut transcript', projectTree);
    expect(chat.textContent).toContain('Second cut transcript');
    expect(chat.querySelector('textarea')!.value).toBe('');
    await setTextareaValue(chat.querySelector('textarea')!, 'Second edit draft');
    await clickButton('First cut transcript', projectTree);
    expect(chat.querySelector('textarea')!.value).toBe('Edit draft');
    await clickButton('Second cut transcript', projectTree);
    expect(findButton('편집 2', tabs).getAttribute('aria-pressed')).toBe('true');
    expect(chat.textContent).toContain('Second cut transcript');
    expect(chat.querySelector('textarea')!.value).toBe('Second edit draft');
    await clickButton('Send Edit Agent prompt', chat);
    expect(bridge.agentChatSend).toHaveBeenLastCalledWith(expect.objectContaining({
      conversationId: `${edit.id}-edit`, activeProject: expect.objectContaining({ projectId: edit.id, chatTab: 'edit' })
    }));
  });

  it('reopens the last selected video with its saved conversation and draft on a fresh mount', async () => {
    const edit = { ...makeProject('saved-cut', '편집 2'), editVersion: { rootProjectId: 'projectA', number: 2 } };
    disk.set(edit.id, edit);
    const updatedAt = '2026-11-30T01:05:00.000Z';
    historyEntries = [{ projectId: edit.id, projectName: edit.name, chatTab: 'edit', conversationId: 'saved-chat',
      title: 'Saved video chat', updatedAt, messageCount: 1 }];
    storedConversations.set(`${edit.id}:saved-chat`, {
      id: 'saved-chat', chatTab: 'edit', title: 'Saved video chat', createdAt: updatedAt, updatedAt,
      messages: [{ id: 'saved-user', role: 'user', text: 'Saved video chat' }]
    });
    await mountActualApp();
    await selectSidebarProject('Project A');
    await clickButton('편집 2', container.querySelector('.edit-version-tabs')!);
    await setTextareaValue(container.querySelector('#edit-agent-prompt')!, 'Resume this draft');

    await act(async () => root.unmount());
    root = createRoot(container);
    await mountActualApp();
    expect(bridge.openProject).toHaveBeenLastCalledWith({ projectId: edit.id });
    expect(findButton('편집 2', container.querySelector('.edit-version-tabs')!).getAttribute('aria-pressed')).toBe('true');
    const restoredChat = container.querySelector('.desktop-shell__chat')!;
    expect(restoredChat.textContent).toContain('Saved video chat');
    expect(restoredChat.querySelector('textarea')!.value).toBe('Resume this draft');

    await clickButton('편집 1', container.querySelector('.edit-version-tabs')!);
    await setTextareaValue(container.querySelector('#edit-agent-prompt')!, 'Original draft');
    await act(async () => root.unmount());
    root = createRoot(container);
    await mountActualApp();
    expect(findButton('편집 1', container.querySelector('.edit-version-tabs')!).getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector<HTMLTextAreaElement>('#edit-agent-prompt')!.value).toBe('Original draft');
    expect(container.querySelector('.desktop-shell__chat')?.textContent).not.toContain('Saved video chat');
  });

  it('changes the display language from Settings without remounting the editor', async () => {
    await mountActualApp();
    try {
      await clickButton('설정', container.querySelector('.desktop-sidebar__footer')!);
      expect(container.querySelector('#desktop-sidebar')?.hasAttribute('hidden')).toBe(true);
      expect(container.querySelector('.desktop-shell__chrome [aria-controls="desktop-sidebar"]')).toBeNull();
      await clickButton('언어', container.querySelector('.settings-workspace__nav')!);
      const select = container.querySelector<HTMLSelectElement>('#settings-language')!;
      expect(select.value).toBe('ko');
      await act(async () => {
        select.value = 'en';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(document.documentElement.lang).toBe('en');
      expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('en');
      expect(container.querySelector('#settings-title')?.textContent).toBe('Settings');
      expect(container.querySelector('.settings-workspace__back')?.textContent).toContain('Back to editor');
      await clickButton('Back to editor', container.querySelector('.settings-workspace__nav')!);
      expect(container.querySelector('.desktop-editor-modes')?.textContent).toBe('ChatEditNodes');
    } finally {
      await act(async () => setLanguage('ko'));
    }
  });

  it('adds completed AutoClip outputs to the current edit tabs without opening review', async () => {
    vi.useFakeTimers();
    await mountActualApp();
    await selectSidebarProject('Project A');
    const tabs = container.querySelector('.edit-version-tabs')!;
    expect(tabs.closest('.desktop-shell__chrome')).not.toBeNull();
    expect(container.querySelector('#desktop-sidebar .video-results')).toBeNull();
    expect(tabs.textContent).not.toContain('쇼츠 1');
    const result = { ...makeProject('short-result', '쇼츠 1'), editVersion: { rootProjectId: 'projectA', number: 2, kind: 'shorts' as const } };
    disk.set(result.id, result);
    const job = makeReviewJob('projectA', 'auto-job', {
      outputMode: 'edit-tabs', stage: 'completed', items: [{ candidateId: 'c1', resultProjectId: result.id, status: 'ready' }]
    });
    jobs = [job];
    bridge.agentChatSend.mockResolvedValueOnce(ok({
      conversationId: 'conv-auto',
      messages: [{ id: 'auto-result', role: 'tool', toolName: 'createAutoClipShorts', text: JSON.stringify(ok(job)) }],
      pendingApproval: null,
      status: 'idle'
    }));
    const chat = container.querySelector('.desktop-shell__chat')!;
    await setTextareaValue(chat.querySelector('textarea')!, '이 영상으로 쇼츠 하나 만들어줘');
    await clickButton('Send Edit Agent prompt', chat);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(chat.querySelector('[data-testid="agent-chat-shorts-card"]')?.textContent).toContain('상단 편집 탭');
    expect(chat.querySelector('[data-testid="agent-chat-shorts-card"]')?.getAttribute('data-stage')).toBe('completed');
    expect(chat.querySelector('[data-testid="agent-chat-shorts-card"] button')).toBeNull();
    expect(container.querySelector('.desktop-shell__title')?.textContent).toContain('Project A');
    await clickButton('쇼츠 1', tabs);
    expect(bridge.openProject).toHaveBeenLastCalledWith({ projectId: result.id });
    expect(chat.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('.edit-version-tabs')?.textContent).toContain('편집 1');
  });

  it('supports scoped re-entry on project A and preserves shared TimelineEditor Undo/Redo, explicit dirty Save guard, and clean return', async () => {
    const job1 = makeReviewJob('projectA', 'job1');
    jobs = [job1];
    bridge.agentChatSend.mockResolvedValueOnce(
      ok({
        conversationId: 'conv-live-a',
        messages: [
          { id: 'u1', role: 'user', text: '하이라이트 쇼츠 후보를 만들어줘' },
          { id: 't1', role: 'tool', toolName: 'startShortsSelection', text: JSON.stringify(ok(job1)) },
          { id: 'a1', role: 'assistant', text: '후보 선정이 완료되었습니다.' }
        ],
        pendingApproval: null,
        status: 'idle'
      })
    );

    await mountActualApp();
    await selectSidebarProject('Project A');

    const chatSurface = container.querySelector('.desktop-shell__chat')!;
    const textarea = chatSurface.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit Agent prompt"]')!;
    await setTextareaValue(textarea, '하이라이트 쇼츠 후보를 만들어줘');
    await clickButton('Send Edit Agent prompt', chatSurface);

    await clickButton('요청한 쇼츠 검토 열기', chatSurface);
    expect(container.querySelector('[aria-label="요청한 쇼츠 검토"]')?.hasAttribute('hidden')).toBe(false);

    // Close and explicitly re-open scoped review on project A without restarting analysis.
    await clickButton('검토 닫기');
    expect(container.querySelector('[aria-label="요청한 쇼츠 검토"]')?.hasAttribute('hidden')).toBe(true);
    await clickButton('요청한 쇼츠 검토 다시 열기');
    expect(container.querySelector('[aria-label="요청한 쇼츠 검토"]')?.hasAttribute('hidden')).toBe(false);
    expect(bridge.shortsStart).not.toHaveBeenCalled();

    // Materialize c1 and open it in the shared TimelineEditor.
    const c1Checkbox = container.querySelector<HTMLInputElement>('input[aria-label="후보 c1 선택"]');
    expect(c1Checkbox).not.toBeNull();
    await act(async () => {
      c1Checkbox!.click();
    });
    await clickButton('선택 후보 승인');
    expect(bridge.shortsMaterialize).toHaveBeenCalledExactlyOnceWith({ jobId: 'job1', candidateIds: ['c1'] });

    await clickButton('c1 · 공유 편집기');
    expect(bridge.openProject).toHaveBeenLastCalledWith({ projectId: 'r1' });

    const sidebarModes = container.querySelector('#desktop-sidebar .desktop-editor-modes');
    expect(sidebarModes?.querySelectorAll('button')).toHaveLength(3);
    expect(sidebarModes?.querySelector('[aria-pressed="true"]')?.textContent).toContain('편집');
    expect(container.querySelector('[data-testid="workspace-safety-strip"]')).toBeNull();

    // Edit through real mounted TimelineEditor controls (shared useTimelineEditor + single Undo/Redo).
    const clipButton = container.querySelector<HTMLButtonElement>('[data-clip-id="clip-1"]');
    expect(clipButton).not.toBeNull();
    await act(async () => {
      clipButton!.click();
    });

    await clickButton('Duplicate selected clip');
    expect(container.querySelectorAll('[data-clip-id]')).toHaveLength(2);

    await clickButton('Application menu', container.querySelector('.application-menu')!);
    await clickButton('File', container.querySelector('[role="menu"]')!);
    expect(container.querySelector(`[role="menu"] [aria-label="${translate('Save timeline', 'ko')}"]`)).not.toBeNull();
    expect(container.querySelector(`[role="menu"] [aria-label="${translate('Export…', 'ko')}"]`)).not.toBeNull();
    await clickButton('Undo', container.querySelector('[role="menu"]')!);
    expect(container.querySelectorAll('[data-clip-id]')).toHaveLength(1);

    await clickButton('Application menu', container.querySelector('.application-menu')!);
    await clickButton('File', container.querySelector('[role="menu"]')!);
    await clickButton('Redo', container.querySelector('[role="menu"]')!);
    expect(container.querySelectorAll('[data-clip-id]')).toHaveLength(2);

    // Explicit dirty Save guard before returning to project A.
    await clickButton('원본 작업으로 돌아가기');
    expect(bridge.saveTimeline).not.toHaveBeenCalled();
    expect(container.querySelector('[aria-label="미저장 편집 확인"]')).not.toBeNull();

    await clickButton('저장 후 이동');
    expect(bridge.saveTimeline).toHaveBeenCalledTimes(1);
    expect(disk.get('r1')!.timeline.tracks[0]!.clips).toHaveLength(2);
    expect(bridge.openProject).toHaveBeenLastCalledWith({ projectId: 'projectA' });
  });

  it('saves a dirty edit before closing its tab and reopens it from the saved version list', async () => {
    await mountActualApp();
    await selectSidebarProject('Project A');
    const tabs = () => container.querySelector('.edit-version-tabs')!;
    await clickButton('편집 1', tabs());
    expect(findButton('편집 1', tabs()).getAttribute('aria-pressed')).toBe('true');
    await clickButton('새 편집본 만들기', tabs());
    expect(findButton('편집 2', tabs()).getAttribute('aria-pressed')).toBe('true');
    expect(bridge.createEditVersion).toHaveBeenCalledWith({ projectId: 'projectA' });

    await clickButton('편집', container.querySelector('.desktop-editor-modes')!);
    await act(async () => container.querySelector<HTMLButtonElement>('[data-clip-id="clip-1"]')!.click());
    await clickButton('Duplicate selected clip');
    await clickButton('편집 2 탭 닫기', tabs());
    expect(bridge.saveTimeline).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'edit-v2' }));
    expect(disk.get('edit-v2')!.timeline).not.toEqual(disk.get('projectA')!.timeline);
    expect(tabs().textContent).not.toContain('편집 2');
    await act(async () => root.unmount());
    root = createRoot(container);
    await mountActualApp();
    await selectSidebarProject('Project A');
    expect(tabs().textContent).not.toContain('편집 2');

    await act(async () => findButton('다시 열기', tabs()).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    await act(async () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === '편집 2')!.click());
    expect(bridge.openProject).toHaveBeenLastCalledWith({ projectId: 'edit-v2' });
    expect(findButton('편집 2', tabs()).getAttribute('aria-pressed')).toBe('true');
  });

  it('invalidates open or closed review, hides conversation card, stops polling, and rejects in-flight navigation on unrelated project switch', async () => {
    vi.useFakeTimers();
    const job1 = makeReviewJob('projectA', 'job1', {
      stage: 'completed',
      items: [{ candidateId: 'c1', resultProjectId: 'r1', status: 'ready' }]
    });
    const activeExportRun: ShortsJob = {
      id: 'batch-active-1',
      parentJobId: 'job1',
      sourceProjectId: 'projectA',
      sourceAssetId: 'asset-video-1',
      stage: 'exporting',
      cleanupComplete: false,
      createdAt: '2026-11-30T02:00:00.000Z',
      updatedAt: '2026-11-30T02:00:00.000Z',
      items: [{ candidateId: 'c1', resultProjectId: 'r1', status: 'exporting' }]
    };
    jobs = [job1, activeExportRun];
    bridge.agentChatSend.mockResolvedValueOnce(
      ok({
        conversationId: 'conv-switch-a',
        messages: [
          { id: 'u1', role: 'user', text: '쇼츠 만들어줘' },
          { id: 't1', role: 'tool', toolName: 'startShortsSelection', text: JSON.stringify(ok(job1)) }
        ],
        pendingApproval: null,
        status: 'idle'
      })
    );

    await mountActualApp();
    await selectSidebarProject('Project A');

    const chatSurface = container.querySelector('.desktop-shell__chat')!;
    const textarea = chatSurface.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit Agent prompt"]')!;
    await setTextareaValue(textarea, '쇼츠 만들어줘');
    await clickButton('Send Edit Agent prompt', chatSurface);

    // 1) Open review on Project A, start an in-flight navigation to r1, then switch to unrelated Project B.
    await clickButton('요청한 쇼츠 검토 열기', chatSurface);
    expect(container.querySelector('[aria-label="요청한 쇼츠 검토"]')).not.toBeNull();

    const pendingRefresh = deferred<ReturnType<typeof ok<LocalProjectSnapshot[]>>>();
    bridge.listProjects.mockReturnValueOnce(pendingRefresh.promise);

    await clickButton('c1 · 공유 편집기');
    await selectSidebarProject('Project B');

    // Resolve stale in-flight navigation from Project A after switching to Project B: must NOT open r1 or clobber Project B.
    const openCallsBeforeResolve = bridge.openProject.mock.calls.length;
    await act(async () => {
      pendingRefresh.resolve(ok([...disk.values()]));
    });
    expect(bridge.openProject).toHaveBeenCalledTimes(openCallsBeforeResolve);
    expect(container.querySelector('.desktop-shell__title')?.textContent).toContain('Project B');

    // Zero persistent Shorts UI on ordinary Project B (no review, no reopen button, no Project A conversation card).
    assertZeroPersistentShortsUi();

    // Verify Project A review polling stopped completely.
    const callsForABefore = bridge.shortsList.mock.calls.filter(([arg]) => arg.projectId === 'projectA').length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    const callsForAAfter = bridge.shortsList.mock.calls.filter(([arg]) => arg.projectId === 'projectA').length;
    expect(callsForAAfter).toBe(callsForABefore);

    // Switching back to Project A must NOT silently auto-open review.
    await selectSidebarProject('Project A');
    expect(container.querySelector('[aria-label="요청한 쇼츠 검토"]')).toBeNull();
    expect(visibleButtons().some((item) => item.textContent?.includes('요청한 쇼츠 검토 다시 열기'))).toBe(false);

    // 2) Explicit re-entry, then close review on Project A, then switch to Project B -> reopen button must disappear.
    await clickButton('요청한 쇼츠 검토 열기', container.querySelector('.desktop-shell__chat')!);
    await clickButton('검토 닫기');
    expect(visibleButtons().some((item) => item.textContent?.includes('요청한 쇼츠 검토 다시 열기'))).toBe(true);

    await selectSidebarProject('Project B');
    assertZeroPersistentShortsUi();
  });

  it('clears active review and reopen button immediately when shortsList confirms job1 is missing/deleted', async () => {
    vi.useFakeTimers();
    const job1 = makeReviewJob('projectA', 'job1');
    jobs = [job1];
    bridge.agentChatSend.mockResolvedValueOnce(
      ok({
        conversationId: 'conv-missing-a',
        messages: [
          { id: 'u1', role: 'user', text: '쇼츠 만들어줘' },
          { id: 't1', role: 'tool', toolName: 'startShortsSelection', text: JSON.stringify(ok(job1)) }
        ],
        pendingApproval: null,
        status: 'idle'
      })
    );

    await mountActualApp();
    await selectSidebarProject('Project A');

    const chatSurface = container.querySelector('.desktop-shell__chat')!;
    const textarea = chatSurface.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit Agent prompt"]')!;
    await setTextareaValue(textarea, '쇼츠 만들어줘');
    await clickButton('Send Edit Agent prompt', chatSurface);

    // Case A: Active review open -> job1 disappears -> active review clears immediately.
    await clickButton('요청한 쇼츠 검토 열기', chatSurface);
    expect(container.querySelector('[aria-label="요청한 쇼츠 검토"]')).not.toBeNull();

    jobs = [];
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(container.querySelector('[aria-label="요청한 쇼츠 검토"]')).toBeNull();
    expect(visibleButtons().some((item) => item.textContent?.includes('요청한 쇼츠 검토 다시 열기'))).toBe(false);

    // Case B: Review closed with reopen button visible -> job1 disappears -> reopen button clears immediately.
    jobs = [job1];
    await clickButton('요청한 쇼츠 검토 열기', chatSurface);
    await clickButton('검토 닫기');
    expect(visibleButtons().some((item) => item.textContent?.includes('요청한 쇼츠 검토 다시 열기'))).toBe(true);

    jobs = [];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(container.querySelector('[aria-label="요청한 쇼츠 검토"]')).toBeNull();
    expect(visibleButtons().some((item) => item.textContent?.includes('요청한 쇼츠 검토 다시 열기'))).toBe(false);

    // Case C: Clicking a historical conversation card after job1 was deleted invalidates immediately via RequestedShortsReview.
    await clickButton('요청한 쇼츠 검토 열기', chatSurface);
    expect(container.querySelector('[aria-label="요청한 쇼츠 검토"]')).toBeNull();
    expect(visibleButtons().some((item) => item.textContent?.includes('요청한 쇼츠 검토 다시 열기'))).toBe(false);
  });
});
