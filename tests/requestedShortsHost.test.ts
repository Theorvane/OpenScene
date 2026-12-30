// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalProjectSnapshot } from '../src/shared/timelineTypes';
import { DEFAULT_CLIP_EFFECTS } from '../src/shared/timelineTypes';
const i18nPath = '../src/renderer/src/i18n';
const { translate } = await import(i18nPath) as { translate: (text: string, language: 'ko' | 'en') => string };
import type { ShortsJob } from '../src/shared/shortsTypes';


vi.mock('../src/renderer/src/editor/useTimelineEditor', async importOriginal => { const mod = await importOriginal<{ useTimelineEditor: () => EditorProbe }>(); return { ...mod, useTimelineEditor: () => { editor = mod.useTimelineEditor(); return editor; } }; });
vi.mock('../src/renderer/src/AppShell', async () => {
  const applicationMenuContextPath = '../src/renderer/src/ApplicationMenuContext';
  const { ApplicationMenuProvider } = await import(applicationMenuContextPath);
  const applicationMenuBarPath = '../src/renderer/src/ApplicationMenuBar';
  const { ApplicationMenuBar } = await import(applicationMenuBarPath);
  const messagePath = '../src/renderer/src/AgentChatMessageView';
  const { AgentChatMessageView } = await import(messagePath);
  return {
    AppShell: ({ sidebar, children, onPageChange, activeProjectContext, onOpenShortsReview }: { sidebar: ReactNode; children: ReactNode; onPageChange: (page: 'edit' | 'settings') => void; activeProjectContext: { projectId: string } | null; onOpenShortsReview: (projectId: string, jobId: string) => void }) =>
      createElement(ApplicationMenuProvider, { children: createElement('div', {},
        createElement(ApplicationMenuBar, { editorActive: true, onProjects: () => {}, onSettings: () => {}, onToggleAssistant: () => {}, assistantVisible: false, canToggleAssistant: false }),
        createElement('button', { onClick: () => onPageChange('settings') }, 'Fixture hide workspace'),
        createElement('button', { onClick: () => onPageChange('edit') }, 'Fixture show workspace'),
        createElement(AgentChatMessageView, {
          message: { id: 'fixture-validated-shorts', role: 'tool', toolName: 'listShortsJobs', text: JSON.stringify({ ok: true, value: jobs }) },
          activeProjectId: activeProjectContext?.projectId ?? null, onOpenShortsReview
        }),
        sidebar, children) })
  };
});
vi.mock('../src/renderer/src/SettingsWorkspace', () => ({ SettingsWorkspace: () => null }));
vi.mock('../src/renderer/src/FirstRunOnboarding', () => ({ FirstRunOnboarding: () => null }));
vi.mock('../src/renderer/src/ProjectSettingsDialog', () => ({ ProjectSettingsDialog: () => null }));
vi.mock('../src/renderer/src/ProjectCover', () => ({ ProjectCover: () => null }));

vi.mock('../src/renderer/src/AgentChatContext', () => ({ useAgentChat: () => ({ isBusy: false, pendingApproval: null, sessions: [] }) }));
vi.mock('../src/renderer/src/editor/useTimelineShortcuts', () => ({ useTimelineShortcuts: () => {} }));
vi.mock('../src/renderer/src/editor/AssetMetadataProbeHost', () => ({ AssetMetadataProbeHost: () => null }));
vi.mock('../src/renderer/src/editor/ExportPanel', () => ({ ExportPanel: () => null }));
vi.mock('../src/renderer/src/editor/InspectorPanel', () => ({ InspectorPanel: () => null }));
vi.mock('../src/renderer/src/editor/TimelineEditorLeftDock', () => ({ TimelineEditorLeftDock: () => null }));
vi.mock('../src/renderer/src/editor/EditorPreview', () => ({ EditorPreview: () => null }));
vi.mock('../src/renderer/src/editor/TimelineCanvas', () => ({ TimelineCanvas: () => null }));
vi.mock('../src/renderer/src/editor/VideoConnectionCanvas', () => ({ VideoConnectionCanvas: () => null }));
vi.mock('../src/renderer/src/editor/ReaEditorAnalysisHost', () => ({ ReaEditorAnalysisHost: () => null }));

const appPath = '../src/renderer/src/App';
const { App } = await import(appPath) as { readonly App: import('react').ComponentType };

function project(id: string): LocalProjectSnapshot {
  return { schemaVersion: 4, id, name: id, createdAt: 'original', updatedAt: 'original', ai: {} as LocalProjectSnapshot['ai'],
    assets: [{ id: 'asset', displayName: 'Authored fixture', kind: 'video', mimeType: 'video/mp4', projectRelativePath: 'assets/fixture.mp4', byteLength: 1, createdAt: 'original', updatedAt: 'original', metadata: { durationMs: 24000, width: 640, height: 360 } }],
    timeline: { schemaVersion: 3, transitions: [], tracks: [{ id: 'video', name: 'Video', kind: 'video', clips: [{ id: 'clip', assetId: 'asset', timelineStartMs: 0, sourceStartMs: 1000, sourceEndMs: 5000, sourceDurationMs: 24000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [] }] }] } };
}
function review(): ShortsJob {
  return { id: 'review', sourceProjectId: 'source', sourceAssetId: 'asset', stage: 'review', cleanupComplete: true, createdAt: '1', updatedAt: '1', items: [], recipes: [1, 2, 3, 4].map(index => ({ version: 1, sourceProjectId: 'source', sourceAssetId: 'asset', sourceDurationMs: 24000, sourceSha256: 'a'.repeat(64), sourceDimensions: { width: 640, height: 360 }, createdAt: '1', output: { width: 1080, height: 1920, frameRate: 30, fit: 'contain' }, evidenceSnapshot: [{ id: 'authored', startMs: 1000, endMs: 5000, text: `Authored evidence ${index}` }], candidate: { id: `c${index}`, startMs: (index - 1) * 6000 + 1000, endMs: (index - 1) * 6000 + 5000, reason: 'Authored ranking fixture', evidenceIds: ['authored'], context: { completeThought: true, notes: 'Authored fixture' } } })) };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}
type EditorProbe = { project: LocalProjectSnapshot | null; hasUnsavedTimeline: boolean; refreshProjects: () => Promise<void>; openProject: (id: string, guard?: { isCurrent: () => boolean }) => Promise<boolean>; setSelectedClipId: (id: string) => void; updateSelectedClipEffects: (effects: { positionX: number }) => void; addTimelineTrack: (kind: 'audio') => void; trimSelectedClip: (edge: 'left' | 'right', deltaMs: number) => void; addTitleAtPlayhead: () => string | null; editTitle: (id: string, changes: { text: string }) => void };
let editor: EditorProbe;
let root: Root;
let node: HTMLDivElement;
let jobs: ShortsJob[];
let disk: Map<string, LocalProjectSnapshot>;
let bridge: Record<'listProjects' | 'openProject' | 'saveTimeline' | 'onProjectTimelineChanged' | 'onTimelineMenuCommand' | 'updateTimelineMenuState' | 'shortsStart' | 'shortsList' | 'shortsMaterialize' | 'shortsExport' | 'shortsCancel' | 'getExportJob' | 'openExportResult' | 'revealExportResult', ReturnType<typeof vi.fn>>;
const ok = <T,>(value: T) => ({ ok: true as const, value });
const fail = () => ({ ok: false as const, error: { code: 'STORAGE_FAILED', message: 'Fixture write failed' } });
function button(text: string): HTMLButtonElement {
  const labels = [text, translate(text, 'ko')];
  const result = [...node.querySelectorAll('button')].find(item => labels.some(label => item.textContent?.includes(label) || item.getAttribute('aria-label')?.includes(label)) && !item.closest('[hidden]'));
  expect(result, `Missing button: ${text}`).toBeDefined(); return result!;
}
async function click(text: string) { await act(async () => button(text).click()); }
async function check(label: string) {
  const input = node.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  expect(input).not.toBeNull(); await act(async () => input.click());
}
async function entry() {
  expect(node.querySelector('[data-testid="agent-chat-shorts-card"]')).not.toBeNull();
  await click('요청한 쇼츠 검토 열기');
}
async function materialize() { await entry(); for (const n of [1, 2, 3, 4]) await check(`후보 c${n} 선택`); await click('선택 후보 승인'); }
async function refresh() { await act(async () => editor.refreshProjects()); }
beforeEach(async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); }, clear: () => values.clear() };
  vi.stubGlobal('localStorage', storage);
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
  jobs = [review()]; disk = new Map(['source', 'other', 'r1', 'r2', 'r3', 'r4'].map(id => [id, project(id)]));
  bridge = {
    listProjects: vi.fn(async () => ok([...disk.values()])),
    openProject: vi.fn(async ({ projectId }: { projectId: string }) => ok(disk.get(projectId)!)),
    saveTimeline: vi.fn(async ({ projectId, timeline }) => { const value = { ...disk.get(projectId)!, timeline }; disk.set(projectId, value); return ok(value); }),
    onProjectTimelineChanged: vi.fn(() => () => {}),
    onTimelineMenuCommand: vi.fn(() => () => {}),
    updateTimelineMenuState: vi.fn(),
    shortsStart: vi.fn(),
    shortsList: vi.fn(async ({ projectId }) => ok(jobs.filter(job => job.sourceProjectId === projectId))),
    shortsMaterialize: vi.fn(async ({ candidateIds }) => { jobs = [{ ...jobs[0]!, stage: 'completed', items: candidateIds.map((id: string) => ({ candidateId: id, resultProjectId: `r${id.slice(1)}`, status: 'ready' })) }]; return ok(jobs[0]); }),
    shortsExport: vi.fn(async ({ resultProjectIds }) => { const run: ShortsJob = { ...jobs[0]!, id: `batch-${jobs.length}`, parentJobId: 'review', stage: 'exporting', cleanupComplete: false, createdAt: String(jobs.length + 1), items: resultProjectIds.map((id: string) => ({ candidateId: `c${id.slice(1)}`, resultProjectId: id, status: 'exporting' })) }; jobs = [...jobs, run]; return ok(run); }),
    shortsCancel: vi.fn(async ({ jobId }) => { jobs = jobs.map(job => job.id === jobId ? { ...job, stage: 'cancelling', cleanupComplete: false } : job); return ok({ accepted: true }); }),
    getExportJob: vi.fn(async () => fail()), openExportResult: vi.fn(), revealExportResult: vi.fn()
  };
  Object.defineProperty(window, 'videoTool', { configurable: true, value: bridge });
  node = document.createElement('div'); document.body.appendChild(node); root = createRoot(node);
  await act(async () => root.render(createElement(App)));
  await act(async () => { await editor.openProject('source'); });
});
afterEach(() => { act(() => root.unmount()); node.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('requested shorts in the actual mounted desktop host + shared timeline hook', () => {
  it('has no startup review or automatic mutation, explicitly reviews restored jobs and sends one selected batch', async () => {
    expect(node.querySelector('[aria-label="요청한 쇼츠 검토"]')).toBeNull();
    expect(bridge.shortsStart).not.toHaveBeenCalled(); expect(bridge.shortsMaterialize).not.toHaveBeenCalled(); expect(bridge.shortsExport).not.toHaveBeenCalled();
    await materialize();
    expect(bridge.shortsMaterialize).toHaveBeenCalledExactlyOnceWith({ jobId: 'review', candidateIds: ['c1', 'c2', 'c3', 'c4'] });
    await check('Select all materialized shorts for batch export');
    await act(async () => node.querySelector<HTMLInputElement>('[data-testid="shorts-export-checkbox-r2"]')!.click());
    await click('선택 쇼츠 Export');
    expect(bridge.shortsExport).toHaveBeenCalledExactlyOnceWith({ jobId: 'review', resultProjectIds: ['r1', 'r3', 'r4'] });
    expect(bridge.saveTimeline).not.toHaveBeenCalled(); expect(bridge.shortsStart).not.toHaveBeenCalled();
  });

  it('edits/Undo/Redo through one controller, explicitly saves before return and retains batch selection', async () => {
    await materialize(); await check('Select all materialized shorts for batch export');
    await click('c1 · 공유 편집기'); expect(editor.project?.id).toBe('r1');
    const before = editor.project!.timeline;
    act(() => { editor.setSelectedClipId('clip'); });
    act(() => editor.updateSelectedClipEffects({ positionX: 30 }));
    expect(editor.hasUnsavedTimeline).toBe(true);
    const edited = editor.project!.timeline;
    await click('Application menu'); await click('File'); await click('Undo'); expect(editor.project!.timeline).toEqual(before);
    await click('Application menu'); await click('File'); await click('Redo'); expect(editor.project!.timeline).toEqual(edited);
    await click('원본 작업으로 돌아가기');
    expect(editor.project?.id).toBe('r1'); expect(bridge.saveTimeline).not.toHaveBeenCalled();
    await click('저장 후 이동'); expect(editor.project?.id).toBe('source');
    expect(disk.get('r1')!.timeline).toEqual(edited);
    expect(node.querySelector<HTMLInputElement>('[data-testid="shorts-export-checkbox-r1"]')!.checked).toBe(true);
    await click('선택 쇼츠 Export'); expect(bridge.shortsExport).toHaveBeenLastCalledWith({ jobId: 'review', resultProjectIds: ['r1', 'r2', 'r3', 'r4'] });
  });

  it('keeps dirty baseline on save failure and rejects a deferred Save superseded by a fresh edit', async () => {
    await materialize(); await click('c1 · 공유 편집기');
    act(() => editor.addTimelineTrack('audio'));
    const dirty = editor.project!.timeline;
    await click('원본 작업으로 돌아가기'); bridge.saveTimeline.mockResolvedValueOnce(fail());
    await click('저장 후 이동'); expect(editor.project?.id).toBe('r1'); expect(editor.project!.timeline).toEqual(dirty);
    const pending = deferred<ReturnType<typeof ok<LocalProjectSnapshot>>>();
    bridge.saveTimeline.mockReturnValueOnce(pending.promise);
    act(() => button('저장 후 이동').click());
    act(() => editor.addTimelineTrack('audio')); const newer = editor.project!.timeline;
    await act(async () => pending.resolve(ok({ ...project('r1'), timeline: dirty })));
    expect(editor.project?.id).toBe('r1'); expect(editor.project!.timeline).toEqual(newer); expect(editor.hasUnsavedTimeline).toBe(true);
    expect(bridge.openProject.mock.calls.map(call => call[0].projectId)).toEqual(['source', 'r1']);
  });

  it('saves boundary/caption edits and Undo returns to a prior dirty baseline without touching source', async () => {
    const sourceBefore = JSON.stringify(disk.get('source'));
    await materialize(); await click('c1 · 공유 편집기');
    act(() => editor.setSelectedClipId('clip'));
    act(() => editor.trimSelectedClip('right', -500));
    const baseline = editor.project!.timeline;
    act(() => editor.updateSelectedClipEffects({ positionX: 42 }));
    await click('Application menu'); await click('File'); await click('Undo'); expect(editor.project!.timeline).toEqual(baseline); expect(editor.hasUnsavedTimeline).toBe(true);
    await click('Application menu'); await click('File'); await click('Redo');
    let title: string | null = null;
    act(() => { title = editor.addTitleAtPlayhead(); });
    expect(title).not.toBeNull(); act(() => editor.editTitle(title!, { text: 'Reviewed authored caption' }));
    const reviewed = editor.project!.timeline;
    expect(reviewed.tracks[0]!.clips[0]!.sourceEndMs).toBe(4500);
    await click('원본 작업으로 돌아가기'); await click('저장 후 이동');
    expect(disk.get('r1')!.timeline).toEqual(reviewed);
    expect(JSON.stringify(disk.get('source'))).toBe(sourceBefore);
  });

  it('blocks dirty batch rendering without implicit Save', async () => {
    await materialize(); await check('Select all materialized shorts for batch export');
    act(() => editor.addTimelineTrack('audio'));
    await click('선택 쇼츠 Export'); expect(bridge.shortsExport).not.toHaveBeenCalled(); expect(bridge.saveTimeline).not.toHaveBeenCalled();
    expect(node.textContent).toContain('명시적으로 저장');
  });

  it('ignores deferred review reads after switching projects and does not rerun on close/reopen', async () => {
    const pending = deferred<ReturnType<typeof ok<ShortsJob[]>>>();
    bridge.shortsList.mockReturnValueOnce(pending.promise);
    await entry();
    await act(async () => { await editor.openProject('other'); });
    await act(async () => pending.resolve(ok([review()])));
    expect(node.querySelector('[aria-label="요청한 쇼츠 검토"]')).toBeNull();
    expect([...node.querySelectorAll('button')].some(item => item.textContent?.includes('요청한 쇼츠 검토 다시 열기'))).toBe(false);
    await act(async () => { await editor.openProject('source'); });
    expect(node.querySelector('[aria-label="요청한 쇼츠 검토"]')).toBeNull();
    await refresh(); await entry(); await click('검토 닫기'); await click('요청한 쇼츠 검토 다시 열기');
    expect(bridge.shortsStart).not.toHaveBeenCalled(); expect(bridge.shortsExport).not.toHaveBeenCalled(); expect(bridge.shortsMaterialize).not.toHaveBeenCalled();
  });

  it.each(['project switch', 'new request', 'new dirty edit', 'closed review'])('rejects a late result-open after %s', async reason => {
    await materialize();
    const pending = deferred<ReturnType<typeof ok<LocalProjectSnapshot>>>();
    bridge.openProject.mockReturnValueOnce(pending.promise);
    await click('c1 · 공유 편집기');
    if (reason === 'project switch') await act(async () => { await editor.openProject('other'); });
    if (reason === 'new request') await act(async () => { await editor.openProject('r2', { isCurrent: () => true }); });
    if (reason === 'new dirty edit') act(() => editor.addTimelineTrack('audio'));
    if (reason === 'closed review') await click('검토 닫기');
    const before = editor.project;
    await act(async () => pending.resolve(ok(project('r1'))));
    expect(editor.project).toBe(before); expect(editor.project?.id).not.toBe('r1');
    expect(bridge.saveTimeline).not.toHaveBeenCalled();
    if (reason === 'new dirty edit') expect(editor.hasUnsavedTimeline).toBe(true);
  });

  it('does not navigate or mutate from a response after actual App unmount', async () => {
    await materialize();
    const pending = deferred<ReturnType<typeof ok<LocalProjectSnapshot>>>();
    bridge.openProject.mockReturnValueOnce(pending.promise);
    await click('c1 · 공유 편집기');
    act(() => root.unmount());
    const before = editor.project;
    await act(async () => pending.resolve(ok(project('r1'))));
    expect(editor.project).toBe(before); expect(bridge.saveTimeline).not.toHaveBeenCalled();
  });

  it('keeps cancellation pending through cleanup, shows partial status and retries failed/cancelled only', async () => {
    vi.useFakeTimers();
    await materialize(); await check('Select all materialized shorts for batch export'); await click('선택 쇼츠 Export');
    await click('일괄 취소');
    expect(bridge.shortsCancel).toHaveBeenCalledExactlyOnceWith({ jobId: 'batch-1' });
    expect(node.textContent).toContain('취소 정리 중');
    expect(bridge.shortsExport).toHaveBeenCalledTimes(1);
    jobs = [jobs[0]!, { ...jobs[1]!, stage: 'partial', cleanupComplete: true, items: [
      { candidateId: 'c1', resultProjectId: 'r1', exportJobId: 'e1', status: 'completed' },
      { candidateId: 'c2', resultProjectId: 'r2', status: 'failed', error: 'Authored output failure' },
      { candidateId: 'c3', resultProjectId: 'r3', status: 'cancelled' },
      { candidateId: 'c4', resultProjectId: 'r4', exportJobId: 'e4', status: 'completed' }
    ] }];
    // Missing/mismatched public export records must not become playable.
    bridge.getExportJob.mockImplementation(async ({ jobId }) => ok({ id: jobId, projectId: 'unrelated', state: { kind: 'completed' } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(node.querySelector<HTMLButtonElement>('[data-testid="shorts-export-item-open-r1"]')!.disabled).toBe(true);
    expect(node.textContent).toContain('Authored output failure');
    await click('실패 항목 재시도');
    expect(bridge.shortsExport).toHaveBeenLastCalledWith({ jobId: 'review', resultProjectIds: ['r2', 'r3'] });
    expect(bridge.shortsExport).toHaveBeenCalledTimes(2);
    expect(bridge.shortsStart).not.toHaveBeenCalled();
  });
  it("REVIEW: scoped result opening preserves edit made during list refresh", async () => {
    await materialize(); await refresh();
    const pending = deferred<ReturnType<typeof ok<LocalProjectSnapshot[]>>>();
    bridge.listProjects.mockReturnValueOnce(pending.promise);
    await click("c1 · 공유 편집기");
    act(() => editor.addTimelineTrack("audio"));
    const draft = editor.project;
    expect(editor.hasUnsavedTimeline).toBe(true);
    await act(async () => pending.resolve(ok([...disk.values()])));
    expect(editor.project).toBe(draft);
    expect(editor.hasUnsavedTimeline).toBe(true);
    expect(bridge.saveTimeline).not.toHaveBeenCalled();
  });

  it("REVIEW: closing and reopening review invalidates pending navigation", async () => {
    await materialize();
    const pending = deferred<ReturnType<typeof ok<LocalProjectSnapshot>>>();
    bridge.openProject.mockReturnValueOnce(pending.promise);
    await click("c1 · 공유 편집기");
    await click("검토 닫기");
    await click("요청한 쇼츠 검토 다시 열기");
    const before = editor.project;
    await act(async () => pending.resolve(ok(project("r1"))));
    expect(editor.project).toBe(before);
  });

  it.each(['close/reopen', 'hide/show'])('invalidates review navigation across %s during refresh', async lifecycle => {
    await materialize();
    const pending = deferred<ReturnType<typeof ok<LocalProjectSnapshot[]>>>();
    bridge.listProjects.mockReturnValueOnce(pending.promise);
    await click('c1 · 공유 편집기');
    if (lifecycle === 'close/reopen') { await click('검토 닫기'); await click('요청한 쇼츠 검토 다시 열기'); }
    else { await click('Fixture hide workspace'); await click('Fixture show workspace'); }
    const calls = bridge.openProject.mock.calls.length;
    await act(async () => pending.resolve(ok([...disk.values()])));
    expect(editor.project?.id).toBe('source'); expect(bridge.openProject).toHaveBeenCalledTimes(calls);
  });

  it('invalidates a pending open across workspace hide/show', async () => {
    await materialize();
    const pending = deferred<ReturnType<typeof ok<LocalProjectSnapshot>>>();
    bridge.openProject.mockReturnValueOnce(pending.promise);
    await click('c1 · 공유 편집기');
    await click('Fixture hide workspace'); await click('Fixture show workspace');
    const before = editor.project;
    await act(async () => pending.resolve(ok(project('r1'))));
    expect(editor.project).toBe(before);
  });

  it.each(['close/reopen', 'hide/show'])('never continues a saved navigation after %s during explicit Save', async lifecycle => {
    await materialize(); await click('c1 · 공유 편집기');
    act(() => editor.addTimelineTrack('audio'));
    const submitted = editor.project!;
    await click('원본 작업으로 돌아가기');
    const pending = deferred<ReturnType<typeof ok<LocalProjectSnapshot>>>();
    bridge.saveTimeline.mockReturnValueOnce(pending.promise);
    await click('저장 후 이동');
    if (lifecycle === 'close/reopen') { await click('검토 닫기'); await click('요청한 쇼츠 검토 다시 열기'); }
    else { await click('Fixture hide workspace'); await click('Fixture show workspace'); }
    const calls = bridge.openProject.mock.calls.length;
    await act(async () => pending.resolve(ok(submitted)));
    expect(editor.project?.id).toBe('r1'); expect(bridge.openProject).toHaveBeenCalledTimes(calls);
    expect(editor.project!.timeline).toEqual(submitted.timeline);
  });

  it.each(['edit', 'new request', 'hide/show'])('invalidates scoped result navigation during refresh after %s', async reason => {
    await materialize(); await refresh();
    const pending = deferred<ReturnType<typeof ok<LocalProjectSnapshot[]>>>();
    bridge.listProjects.mockReturnValueOnce(pending.promise);
    await click('c1 · 공유 편집기');
    if (reason === 'edit') act(() => editor.addTimelineTrack('audio'));
    if (reason === 'new request') {
      // The scoped UI intentionally disables a second click while navigating.
      // A separate editor caller can still supersede the in-flight request.
      expect(button('c2 · 공유 편집기').disabled).toBe(true);
      await act(async () => { await editor.openProject('r2', { isCurrent: () => true }); });
    }
    if (reason === 'hide/show') { await click('Fixture hide workspace'); await click('Fixture show workspace'); }
    const before = editor.project;
    await act(async () => pending.resolve(ok([...disk.values()])));
    expect(editor.project).toBe(before); expect(bridge.saveTimeline).not.toHaveBeenCalled();
  });
});
