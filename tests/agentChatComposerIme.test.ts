// @vitest-environment jsdom
import { act, createElement, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AgentChatDisplayMessage, AgentChatToolActivity, AgentToolCallProposal } from '../src/shared/agentChat';
const draftModule = '../src/renderer/src/agentChatDraft.ts';
const { readChatDraft } = await import(draftModule);

const fixture = vi.hoisted(() => ({
  send: vi.fn(), respond: vi.fn(), setInput: vi.fn(), input: undefined as string | undefined,
  busy: false, activity: null as AgentChatToolActivity | null,
  messages: [] as AgentChatDisplayMessage[], ready: true,
  pending: null as AgentToolCallProposal | null, queue: [] as { id: string; text: string }[]
}));
vi.mock('../src/renderer/src/AgentChatContext', () => ({ useAgentChat: () => ({
  selectedModel: { label: 'Fixture', providerLabel: 'Fixture' }, isLocalModel: true, modelReady: fixture.ready,
  input: fixture.input ?? '조합 중인 한국어', setInput: fixture.setInput, messages: fixture.messages, pendingApproval: fixture.pending,
  status: fixture.busy ? 'thinking' : 'idle', isBusy: fixture.busy,
  activity: fixture.activity,
  interactionMode: 'project-tools', activeProject: null, sendMessage: fixture.send,
  queuedMessages: fixture.queue,
  changeInteractionMode: vi.fn(), respondToApproval: fixture.respond, resetConversation: vi.fn(), compactConversation: vi.fn()
}) }));
vi.mock('../src/renderer/src/AgentModelPicker', () => ({ AgentModelPicker: () => null }));
vi.mock('../src/renderer/src/AgentChatSessionPicker', () => ({ AgentChatSessionPicker: () => null }));
vi.mock('../src/renderer/src/cua/useCuaOverlay', () => ({ useCuaOverlay: () => null }));

let cleanup: (() => void) | undefined;
beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  (globalThis as unknown as { HTMLElement: { prototype: { scrollIntoView: () => void } } }).HTMLElement.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  act(() => cleanup?.());
  cleanup = undefined;
  fixture.send.mockClear();
  fixture.respond.mockClear();
  fixture.setInput.mockClear();
  fixture.input = undefined;
  fixture.busy = false;
  fixture.activity = null;
  fixture.messages = []; fixture.ready = true; fixture.pending = null; fixture.queue = [];
  vi.unstubAllGlobals();
});

it('sends only current question choices through ordinary chat and guards drafts, work, approvals, queues and unavailable models', async () => {
  const path = '../src/renderer/src/AgentChatPanel.tsx';
  const { AgentChatPanel } = await import(path) as { AgentChatPanel: ComponentType<Record<string, unknown>> };
  const text = 'Choose an editing direction.\n\n```openscene-choices\n' + JSON.stringify({ choices: [
    { label: 'Keep full length', message: 'Keep the full length and apply styling.' },
    { label: 'Make highlights', message: 'Make highlights; help me choose a target length.' }
  ] }) + '\n```';
  const question = { id: 'q1', role: 'assistant', text } as const;
  fixture.input = ''; fixture.messages = [question];
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); cleanup = () => { root.unmount(); host.remove(); };
  const render = async () => { await act(async () => root.render(createElement(AgentChatPanel))); };
  const first = () => host.querySelector<HTMLButtonElement>('.agent-chat-replies button')!;
  await render();
  expect(first().disabled).toBe(false);
  const card = host.querySelector('.agent-chat-question')!;
  const composer = host.querySelector('.agent-chat-panel__form')!;
  expect(card.parentElement).toBe(composer.parentElement);
  expect(card.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const answerInput = card.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(answerInput, 'My custom duration');
    answerInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const skip = [...card.querySelectorAll('button')].find(button => button.textContent === '건너뛰기' || button.textContent === 'Skip')!;
  await act(async () => skip.click());
  expect(host.querySelector<HTMLElement>('.agent-chat-question')?.hidden).toBe(true);
  expect(fixture.send).not.toHaveBeenCalled();
  await act(async () => host.querySelector<HTMLButtonElement>('.agent-chat-question-reopen button')!.click());
  expect(host.querySelector<HTMLInputElement>('.agent-chat-question input')!.value).toBe('My custom duration');
  expect(first().disabled).toBe(false);
  fixture.messages = [{ ...question }];
  await render();
  expect(host.querySelector<HTMLInputElement>('.agent-chat-question input')!.value).toBe('');
  fixture.messages = [question];
  await render();
  const guards = [
    () => { fixture.input = 'My unsent preference'; },
    () => { fixture.busy = true; },
    () => { fixture.ready = false; },
    () => { fixture.pending = { proposalId: 'proposal-approval', toolCallId: 'approval', toolName: 'createProjectEdit', args: {} }; },
    () => { fixture.queue = [{ id: 'queued', text: 'Existing queued reply' }]; }
  ];
  for (const guard of guards) {
    fixture.input = ''; fixture.busy = false; fixture.ready = true; fixture.pending = null; fixture.queue = [];
    guard(); await render();
    expect(first().disabled).toBe(true);
    await act(async () => first().click());
    expect(fixture.send).not.toHaveBeenCalled();
  }
  fixture.queue = []; fixture.input = ''; await render();
  await act(async () => first().click());
  expect(fixture.send).toHaveBeenCalledExactlyOnceWith('Keep the full length and apply styling.');
  expect(fixture.setInput).not.toHaveBeenCalled();
  fixture.messages = [question, { id: 'user-answer', role: 'user', text: 'My own answer' }];
  await render();
  expect(host.querySelector('.agent-chat-replies')).toBeNull();
  fixture.messages = [{ id: 'other-project', role: 'assistant', text: 'Another project conversation.' }];
  await render();
  expect(host.querySelector('.agent-chat-replies')).toBeNull();
});

describe('actual AgentChatPanel composer IME boundary', () => {
  it('ignores composing Enter, key229 and Process; keeps Shift+Enter and ordinary Enter behavior', async () => {
    const path = '../src/renderer/src/AgentChatPanel.tsx';
    const { AgentChatPanel } = await import(path) as { AgentChatPanel: ComponentType<Record<string, unknown>> };
    const doc = (globalThis as unknown as { document: { createElement: (tag: string) => Element; body: { appendChild: (node: Element) => void } } }).document;
    const container = doc.createElement('div'); doc.body.appendChild(container);
    const root = createRoot(container); cleanup = () => { root.unmount(); container.remove(); };
    await act(async () => root.render(createElement(AgentChatPanel, { width: 360, onCollapse: vi.fn() })));
    const textarea = container.querySelector('[aria-label="Edit Agent prompt"]')!;
    const EventCtor = (globalThis as unknown as { KeyboardEvent: new (name: string, options: object) => Event }).KeyboardEvent;
    for (const options of [{ key: 'Enter', isComposing: true }, { key: 'Enter', keyCode: 229 }, { key: 'Process' }, { key: 'Enter', shiftKey: true }]) {
      const event = new EventCtor('keydown', { bubbles: true, cancelable: true, ...options });
      act(() => { textarea.dispatchEvent(event); });
      expect(fixture.send).not.toHaveBeenCalled(); expect(event.defaultPrevented).toBe(false);
    }
    const enter = new EventCtor('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    act(() => { textarea.dispatchEvent(enter); });
    expect(fixture.send).toHaveBeenCalledExactlyOnceWith('조합 중인 한국어'); expect(enter.defaultPrevented).toBe(true);
  });
});

it('shows the matching installed skill and inserts it into the existing draft without sending', async () => {
  fixture.input = 'Please /auto for this video';
  vi.stubGlobal('videoTool', { agentExtensions: vi.fn(async () => ({ ok: true, value: [
    { id: 'autoclip', kind: 'skill', builtIn: true, name: 'AutoClip' },
    { id: 'ffmpeg-skill', kind: 'skill', builtIn: true, name: 'FFmpeg Skill' }
  ] })) });
  const path = '../src/renderer/src/AgentChatPanel.tsx';
  const { AgentChatPanel } = await import(path) as { AgentChatPanel: ComponentType<Record<string, unknown>> };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); container.remove(); };
  await act(async () => root.render(createElement(AgentChatPanel)));
  const textarea = container.querySelector('textarea')!;
  await act(async () => {
    textarea.setSelectionRange('Please /auto'.length, 'Please /auto'.length);
    textarea.focus();
  });
  const list = document.querySelector('[role="listbox"]');
  expect(list?.querySelectorAll('[role="option"]')).toHaveLength(1);
  expect(list?.textContent).toContain('/autoclip');
  act(() => { textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  const tagged = fixture.setInput.mock.calls.at(-1)?.[0];
  expect(readChatDraft(tagged)).toMatchObject({ text: 'Please for this video', tags: [{ label: '/autoclip', prompt: expect.stringContaining('AutoClip') }] });
  expect(fixture.send).not.toHaveBeenCalled();
  expect(document.querySelector('[role="listbox"]')).toBeNull();
  fixture.input = tagged;
  await act(async () => root.render(createElement(AgentChatPanel)));
  expect(container.querySelector('.agent-chat-draft-tag')?.textContent).toContain('/autoclip');
  expect(textarea.value).toBe('Please for this video');
  act(() => { textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  expect(fixture.send).toHaveBeenCalledWith(expect.stringMatching(/AutoClip.*\nPlease for this video$/));
});

it('filters project files from an @ mention and inserts the selected asset reference', async () => {
  fixture.input = 'Review @take.mp please';
  const path = '../src/renderer/src/AgentChatPanel.tsx';
  const { AgentChatPanel } = await import(path) as { AgentChatPanel: ComponentType<Record<string, unknown>> };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); container.remove(); };
  await act(async () => root.render(createElement(AgentChatPanel, { projectAssets: [
    { id: 'video-fixture', displayName: 'Take.mp4', kind: 'video' },
    { id: 'audio-fixture', displayName: 'Music.wav', kind: 'audio' }
  ] })));
  const textarea = container.querySelector('textarea')!;
  await act(async () => {
    textarea.setSelectionRange('Review @take.mp'.length, 'Review @take.mp'.length);
    textarea.focus();
  });
  const options = document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]');
  expect(options).toHaveLength(1);
  expect(options[0]?.textContent).toContain('Take.mp4');
  act(() => options[0]?.click());
  const tagged = fixture.setInput.mock.calls.at(-1)?.[0];
  expect(readChatDraft(tagged)).toMatchObject({ text: 'Review please', tags: [{ label: '@Take.mp4', prompt: expect.stringContaining('video-fixture') }] });
  expect(fixture.send).not.toHaveBeenCalled();
});

it('skips general loading and keeps measured tool progress', async () => {
  fixture.busy = true;
  const path = '../src/renderer/src/AgentChatPanel.tsx';
  const { AgentChatPanel } = await import(path) as { AgentChatPanel: ComponentType<Record<string, unknown>> };
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  cleanup = () => { root.unmount(); host.remove(); };
  await act(async () => root.render(createElement(AgentChatPanel)));
  expect(host.querySelector('progress')).toBeNull();

  fixture.activity = { toolName: 'getProjectTimeline' };
  await act(async () => root.render(createElement(AgentChatPanel)));
  expect(host.querySelector('.agent-chat-work__running')?.textContent).toContain('getProjectTimeline');
  expect(host.querySelector('progress')).toBeNull();

  fixture.activity = { toolName: 'exportSpeechSubtitles', stage: 'transcribing', percent: 35 };
  await act(async () => root.render(createElement(AgentChatPanel)));
  expect(host.querySelector('progress')?.value).toBe(35);
});

it('defaults eligible approval to scoped reuse while retaining one-call approval', async () => {
  const path = '../src/renderer/src/AgentChatPanel.tsx';
  const { AgentChatPanel } = await import(path) as { AgentChatPanel: ComponentType<Record<string, unknown>> };
  fixture.pending = { proposalId: 'proposal-speech-1', toolCallId: 'speech-1', toolName: 'transcribeProjectVideoRange', args: { projectId: 'current' }, approvalGroup: 'transcription' };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); cleanup = () => { root.unmount(); host.remove(); };
  await act(async () => root.render(createElement(AgentChatPanel)));
  const primary = host.querySelector<HTMLButtonElement>('.agent-chat-approval__actions .os-ui-button--primary')!;
  expect(primary.textContent).toMatch(/음성 전사 허용|Allow transcription/);
  await act(async () => primary.click());
  expect(fixture.respond).toHaveBeenCalledWith('always');
  const once = [...host.querySelectorAll<HTMLButtonElement>('.agent-chat-approval__actions button')].find(b => /한 번 승인|Approve once/.test(b.textContent ?? ''))!;
  await act(async () => once.click());
  expect(fixture.respond).toHaveBeenCalledWith('approve');
});

it('hides the settled approval throughout resumed work, including five automatic-call activity gaps', async () => {
  const path = '../src/renderer/src/AgentChatPanel.tsx';
  const { AgentChatPanel } = await import(path) as { AgentChatPanel: ComponentType<Record<string, unknown>> };
  fixture.pending = { proposalId: 'proposal-speech-first', toolCallId: 'speech-first', toolName: 'transcribeProjectVideoRange', args: { projectId: 'current' }, approvalGroup: 'transcription' };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); cleanup = () => { root.unmount(); host.remove(); };
  const render = async () => { await act(async () => root.render(createElement(AgentChatPanel))); };
  const card = () => host.querySelector('.agent-chat-approval');
  await render();
  expect(card()).not.toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('.agent-chat-approval__actions .os-ui-button--primary')!.click());
  expect(fixture.respond).toHaveBeenCalledExactlyOnceWith('always');
  // Controller retains the proposal until the resumed IPC request settles.
  fixture.busy = true;
  await render();
  expect(card()).toBeNull();
  for (let i = 0; i < 5; i++) {
    fixture.activity = { toolName: 'transcribeProjectVideoRange', stage: 'transcribing' };
    await render();
    expect(card()).toBeNull();
    fixture.activity = null;
    fixture.messages = [...fixture.messages, { id: `transcript-${i}`, role: 'tool', toolName: 'transcribeProjectVideoRange', text: JSON.stringify({ success: true }) }];
    await render();
    expect(card()).toBeNull();
    expect(host.querySelectorAll('.agent-chat-tool')).toHaveLength(i + 1);
  }
  fixture.pending = null; fixture.busy = false;
  await render();
  expect(card()).toBeNull();
  // A genuinely new operation outside the grant must still ask.
  fixture.pending = { proposalId: 'proposal-export-new', toolCallId: 'export-new', toolName: 'exportProjectVideo', args: { projectId: 'current' } };
  await render();
  expect(card()).not.toBeNull();
});
