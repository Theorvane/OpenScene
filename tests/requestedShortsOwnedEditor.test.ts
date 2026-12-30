// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalProjectSnapshot } from '../src/shared/timelineTypes';
import { DEFAULT_CLIP_EFFECTS } from '../src/shared/timelineTypes';
const i18nPath = '../src/renderer/src/i18n';
const { translate } = await import(i18nPath) as { translate: (text: string, language: 'ko' | 'en') => string };
import type { ShortsJob } from '../src/shared/shortsTypes';

vi.mock('../src/renderer/src/editor/clipThumbnails', () => ({ useClipThumbnails: () => [] }));
vi.mock('../src/renderer/src/editor/clipWaveform', () => ({ useClipWaveform: () => [] }));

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
vi.mock('../src/renderer/src/editor/TimelineEditorLeftDock', () => ({ TimelineEditorLeftDock: () => null }));
vi.mock('../src/renderer/src/editor/EditorPreview', () => ({ EditorPreview: () => null }));
vi.mock('../src/renderer/src/editor/VideoConnectionCanvas', () => ({ VideoConnectionCanvas: () => null }));
vi.mock('../src/renderer/src/editor/ReaEditorAnalysisHost', () => ({ ReaEditorAnalysisHost: () => null }));

const appPath = '../src/renderer/src/App';
const { App } = await import(appPath) as { readonly App: import('react').ComponentType };

function project(id: string): LocalProjectSnapshot {
  return { schemaVersion: 4, id, name: id, createdAt: '2026-11-30T00:00:00.000Z', updatedAt: '2026-11-30T00:00:00.000Z', ai: {} as LocalProjectSnapshot['ai'],
    assets: [{ id: 'asset', displayName: 'Authored fixture', kind: 'video', mimeType: 'video/mp4', projectRelativePath: 'assets/fixture.mp4', byteLength: 1, createdAt: '2026-11-30T00:00:00.000Z', updatedAt: '2026-11-30T00:00:00.000Z', metadata: { durationMs: 24000, width: 640, height: 360 } }],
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
type EditorProbe = { playheadMs: number; project: LocalProjectSnapshot | null; hasUnsavedTimeline: boolean; openProject: (id: string, guard?: { isCurrent: () => boolean }) => Promise<boolean>; setSelectedClipId: (id: string) => void; updateSelectedClipEffects: (effects: { positionX: number }) => void; addTimelineTrack: (kind: 'audio') => void; trimSelectedClip: (edge: 'left' | 'right', deltaMs: number) => void; addTitleAtPlayhead: () => string | null; editTitle: (id: string, changes: { text: string }) => void };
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
async function refresh() { await click('영상 목록 새로고침'); }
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
  Object.assign(bridge, { getAssetPlaybackUrl: vi.fn(async () => fail()) });
  Object.defineProperty(window, 'videoTool', { configurable: true, value: bridge });
  node = document.createElement('div'); document.body.appendChild(node); root = createRoot(node);
  await act(async () => root.render(createElement(App)));
  await act(async () => { await editor.openProject('source'); });
});
afterEach(() => { act(() => root.unmount()); node.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

function field(label: string): HTMLInputElement {
  const input = node.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  expect(input, label).not.toBeNull(); return input!;
}
async function category(text: string) {
  const target = [...node.querySelectorAll<HTMLButtonElement>('[aria-label="Clip editing categories"] button')].find(item => item.textContent === text)!;
  expect(target).toBeDefined(); await act(async () => target.click());
}
async function value(label: string, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(label), text);
    field(label).dispatchEvent(new Event('input', { bubbles: true }));
    field(label).dispatchEvent(new Event('change', { bubbles: true }));
  });
}
function committed(label: string) { return node.querySelector(`output[aria-label="${label} committed value"]`)?.getAttribute('data-committed-ms'); }

describe('actual App requested batch + OpenScene-owned editor controls', () => {
  it('commits trim/playhead/caption/crop through mounted controls, one history, SaveReturn and selected parent batch', async () => {
    const source = JSON.stringify(disk.get('source'));
    await materialize(); await check('Select all materialized shorts for batch export');
    await click('c1 · 공유 편집기');
    const precision = [...node.querySelectorAll<HTMLButtonElement>('.desktop-editor-modes button')].find(item => item.textContent === '편집')!;
    expect(precision).toBeDefined(); await act(async () => precision.click()); act(() => editor.setSelectedClipId('clip'));
    const before = editor.project!.timeline;
    await value('Playhead position in seconds', '0.500');
    expect(editor.playheadMs).toBe(0); expect(button('Apply Playhead position in seconds').disabled).toBe(false);
    await click('Apply Playhead position in seconds');
    expect(editor.playheadMs).toBe(500); expect(committed('Playhead position in seconds')).toBe('500');
    expect(editor.hasUnsavedTimeline).toBe(false); // seeking is not an edit
    await click('Trim selected clip start to playhead');
    expect(editor.project!.timeline.tracks[0]!.clips[0]!.sourceStartMs).toBe(1500);
    await value('Clip timeline end in seconds', '3.500');
    expect(committed('Clip timeline end in seconds')).toBe('4000');
    await click('Apply Clip timeline end in seconds');
    expect(committed('Clip timeline end in seconds')).toBe('3500');
    expect(editor.project!.timeline.tracks[0]!.clips[0]!.sourceEndMs).toBe(4500);
    const trimmed = editor.project!.timeline;
    await click('Application menu'); await click('File'); await click('Undo'); expect(editor.project!.timeline).not.toEqual(trimmed);
    await click('Application menu'); await click('File'); await click('Redo'); expect(editor.project!.timeline).toEqual(trimmed);
    expect(editor.project!.timeline).not.toEqual(before);
    await category('Video'); await value('Clip effect position X', '30'); await value('Clip effect scale', '150');
    expect(editor.project!.timeline.tracks[0]!.clips[0]!.effects).toMatchObject({ positionX: 30, scale: 1.5 });
    await category('Text'); await click('Add title'); await value('Title text', 'Native reviewed fixture 1');
    const edited = editor.project!.timeline;
    expect(JSON.stringify(edited)).toContain('Native reviewed fixture 1');
    await click('원본 작업으로 돌아가기'); expect(bridge.saveTimeline).not.toHaveBeenCalled();
    await click('저장 후 이동'); expect(editor.project?.id).toBe('source');
    expect(disk.get('r1')!.timeline).toEqual(edited); expect(JSON.stringify(disk.get('source'))).toBe(source);
    await check('Select all materialized shorts for batch export');
    // The checkbox above toggles the retained all-selection off; choose two exact saved IDs.
    await act(async () => node.querySelector<HTMLInputElement>('[data-testid="shorts-export-checkbox-r1"]')!.click());
    await act(async () => node.querySelector<HTMLInputElement>('[data-testid="shorts-export-checkbox-r3"]')!.click());
    await click('선택 쇼츠 Export');
    expect(bridge.shortsExport).toHaveBeenCalledExactlyOnceWith({ jobId: 'review', resultProjectIds: ['r1', 'r3'] });
    expect(bridge.shortsStart).not.toHaveBeenCalled();
  });

  it('uses the native millisecond playhead without timeline history and resets unapplied draft on project switch', async () => {
    await materialize(); await click('c1 · 공유 편집기');
    const precision = [...node.querySelectorAll<HTMLButtonElement>('.desktop-editor-modes button')].find(item => item.textContent === '편집')!;
    expect(precision).toBeDefined(); await act(async () => precision.click()); act(() => editor.setSelectedClipId('clip'));
    const timeline = editor.project!.timeline;
    expect(field('Timeline playhead position').type).toBe('range'); expect(field('Timeline playhead position').step).toBe('1');
    await value('Timeline playhead position', '750');
    expect(editor.playheadMs).toBe(750); expect(node.querySelector('[aria-label="Timeline playhead readout"]')?.getAttribute('data-playhead-ms')).toBe('750');
    expect(editor.project!.timeline).toBe(timeline); expect(editor.hasUnsavedTimeline).toBe(false);
    await value('Clip timeline end in seconds', '2.000');
    await act(async () => { await editor.openProject('r2'); });
    act(() => editor.setSelectedClipId('clip'));
    expect(field('Clip timeline end in seconds').value).toBe('4.000');
    expect(button('Apply Clip timeline end in seconds').disabled).toBe(true);
    expect(bridge.saveTimeline).not.toHaveBeenCalled(); expect(disk.get('r1')!.timeline).toEqual(timeline);
  });

  it('retains committed edits and dirty history after failed SaveReturn and superseding project epoch', async () => {
    await materialize(); await click('c1 · 공유 편집기');
    const precision = [...node.querySelectorAll<HTMLButtonElement>('.desktop-editor-modes button')].find(item => item.textContent === '편집')!;
    expect(precision).toBeDefined(); await act(async () => precision.click()); act(() => editor.setSelectedClipId('clip'));
    await value('Clip timeline end in seconds', '3.500'); await click('Apply Clip timeline end in seconds');
    const edited = editor.project!.timeline;
    await click('원본 작업으로 돌아가기'); bridge.saveTimeline.mockResolvedValueOnce(fail()); await click('저장 후 이동');
    expect(editor.project?.id).toBe('r1'); expect(editor.project!.timeline).toEqual(edited); expect(editor.hasUnsavedTimeline).toBe(true);
    const pending = deferred<ReturnType<typeof ok<LocalProjectSnapshot>>>(); bridge.saveTimeline.mockReturnValueOnce(pending.promise);
    act(() => button('저장 후 이동').click());
    await act(async () => { await editor.openProject('other'); });
    await act(async () => pending.resolve(ok({ ...project('r1'), timeline: edited })));
    expect(editor.project?.id).toBe('other'); expect(bridge.shortsExport).not.toHaveBeenCalled();
  });
});

