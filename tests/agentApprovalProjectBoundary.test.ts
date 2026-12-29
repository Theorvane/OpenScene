// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
vi.mock("../src/renderer/src/LlmProviderContext", () => ({ useLlmModel: () => ({ providerConfig: {}, credentialStatus: { local_ollama: true } }) }));
vi.mock("../src/renderer/src/ChatGptAuthContext", () => ({ useChatGptAuth: () => ({ isConnected: false }) }));
vi.mock("../src/renderer/src/AiDomainModelContext", () => ({ useAiDomainModel: () => ({ selectedModel: () => ({ id: "local_ollama/fixture", providerId: "local_ollama", available: true }), hasConnectedProvider: true }) }));
const providerPath = "../src/renderer/src/AgentChatContext";
const { AgentChatProvider, useAgentChat } = await import(providerPath);

it('prepares the saved project before a CLI request and does not send when saving fails', async () => {
 Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
 const prepare = vi.fn(async () => false);
 const send = vi.fn(async (_input: unknown) => ({ ok: true, value: { messages: [], pendingApproval: null, status: 'idle' } }));
 Object.assign(window, { videoTool: { agentChatHistoryList: async () => ({ ok: true, value: [] }), agentChatSend: send } });
 let controller!: ReturnType<typeof useAgentChat>;
 function Probe() { controller = useAgentChat(); return null; }
 const root = createRoot(document.createElement('div'));
 try {
  await act(async () => root.render(createElement(AgentChatProvider, { activeProject: { projectId: 'cli-save', name: 'CLI save', assetCount: 1, trackCount: 1 }, prepareProject: prepare }, createElement(Probe))));
  await act(async () => controller.setLocalChatRuntime('claude-code'));
  await act(async () => controller.sendMessage('Inspect the selected video'));
  expect(prepare).toHaveBeenCalledOnce(); expect(send).not.toHaveBeenCalled();
  prepare.mockResolvedValueOnce(true);
  await act(async () => controller.sendMessage('Inspect it after saving'));
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]?.[0]).toMatchObject({ modelId: 'local-cli:claude-code', activeProject: { projectId: 'cli-save' } });
 } finally { await act(async () => root.unmount()); }
});

it('drains the conversation queue in order and lets a follow-up interrupt an active turn', async () => {
 Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
 type Response = { ok: true; value: { messages: { id: string; role: 'user'; text: string }[]; pendingApproval: null; status: 'idle' } };
 const response = (text: string): Response => ({ ok: true, value: { messages: [{ id: text, role: 'user', text }], pendingApproval: null, status: 'idle' } });
 const releases: (() => void)[] = [];
 const send = vi.fn((input: { text: string; restoredMessages?: readonly unknown[] }) =>
  new Promise<Response>(resolve => releases.push(() => resolve(response(input.text)))));
 const cancel = vi.fn(async () => { releases.shift()?.(); return response('third'); });
 Object.assign(window, { videoTool: {
  agentChatHistoryList: async () => ({ ok: true, value: [] }), agentChatSend: send, agentChatCancel: cancel
 } });
 let controller!: ReturnType<typeof useAgentChat>;
 function Probe() { controller = useAgentChat(); return null; }
 const root = createRoot(document.createElement('div'));
 try {
  await act(async () => root.render(createElement(AgentChatProvider, {
   activeProject: { projectId: 'queue-project', name: 'Queue', assetCount: 1, trackCount: 1 }
  }, createElement(Probe))));
  await act(async () => { void controller.sendMessage('first'); });
  await act(async () => { await controller.sendMessage('second'); await controller.sendMessage('third'); });
  expect(send.mock.calls.map(([input]) => input.text)).toEqual(['first']);
  await act(async () => { releases.shift()?.(); });
  expect(send.mock.calls.map(([input]) => input.text)).toEqual(['first', 'second']);
  await act(async () => { releases.shift()?.(); });
  expect(send.mock.calls.map(([input]) => input.text)).toEqual(['first', 'second', 'third']);
  await act(async () => { await controller.sendMessage('fourth'); });
  await act(async () => { controller.sendMessageNow('adjust the cut'); });
  expect(cancel).toHaveBeenCalledOnce();
  expect(send.mock.calls[3]?.[0]).toMatchObject({ text: 'adjust the cut', restoredMessages: [{ text: 'third' }] });
  expect(controller.queuedMessages.map((item: { text: string }) => item.text)).toEqual(['fourth']);
  await act(async () => { releases.shift()?.(); });
  expect(send.mock.calls[4]?.[0].text).toBe('fourth');
  await act(async () => { releases.shift()?.(); });
 } finally { act(() => root.unmount()); }
});

it.each(['before', 'during'])('rejects an approval when the project changes %s preparation', async (when) => {
 Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
 const proposal = { proposalId: 'proposal-A', toolCallId:"call-A", toolName:"editProject", args:{projectId:"A", operations:[]}};
 const approve = vi.fn(async () => ({ok:true,value:{messages:[],pendingApproval:null,status:"idle"}}));
 Object.assign(window,{videoTool:{agentChatHistoryList:async()=>({ok:true,value:[]}),agentChatSend:async()=>({ok:true,value:{messages:[],pendingApproval:proposal,status:"awaiting-approval"}}),agentChatApprove:approve}});
 let controller!: ReturnType<typeof useAgentChat>;
 function Probe(){controller=useAgentChat();return null;}
 const root=createRoot(document.createElement("div"));
 const prepared:string[]=[];
 let release: (() => void) | undefined;
 const preparing = new Promise<void>(resolve => { release = resolve; });
 const draw=async(id:string)=>act(async()=>root.render(createElement(AgentChatProvider,{activeProject:{projectId:id,name:id,assetCount:1,trackCount:1},prepareProject:async()=>{prepared.push(id);if(when === 'during' && prepared.length > 1) await preparing;return true;}},createElement(Probe))));
 try { await draw("A"); await act(async()=>controller.sendMessage("trim A")); expect(controller.pendingApproval).toEqual(proposal);
 if (when === 'before') {
  await draw("B");
  await act(async()=>controller.respondToApproval("approve"));
  expect(prepared).toEqual(["A"]);
 } else {
  let response!: Promise<void>;
  act(() => { response = controller.respondToApproval('approve'); });
  await draw('B');
  await act(async () => { release!(); await response; });
  expect(prepared).toEqual(['A', 'A']);
 }
 expect(controller.activeProject?.projectId).toBe("B");expect(approve).not.toHaveBeenCalled();
 expect(controller.pendingApproval).toBeNull();
 if (when === 'during') expect(controller.error).toContain("another project");
 } finally {act(()=>root.unmount());}
});

it('shares conversation, draft and pending work across edit tabs of one root project', async () => {
 Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
 let release!: (value: unknown) => void;
 const proposal = { proposalId: 'proposal-edit-one', toolCallId: 'edit-one', toolName: 'createProjectEdit', args: { projectId: 'child-one', operations: [] } };
 const send = vi.fn((_input: unknown) => new Promise(resolve => { release = resolve; }));
 const approve = vi.fn(async () => ({ ok: true, value: { messages: [{ id: 'done', role: 'assistant', text: 'Done' }], pendingApproval: null, status: 'idle' } }));
 Object.assign(window, { videoTool: { agentChatHistoryList: async () => ({ ok: true, value: [] }), agentChatSend: send, agentChatApprove: approve } });
 let controller!: ReturnType<typeof useAgentChat>;
 function Probe() { controller = useAgentChat(); return null; }
 const root = createRoot(document.createElement('div'));
 const draw = async (id: string) => act(async () => root.render(createElement(AgentChatProvider, { activeProject: { projectId: id, rootProjectId: 'shared-root', name: id, chatTab: 'edit', assetCount: 1, trackCount: 1 } }, createElement(Probe))));
 try {
  await draw('child-one');
  await act(async () => controller.setInput('An unsent shared draft'));
  await draw('child-two');
  expect(controller.input).toBe('An unsent shared draft');
  let sending!: Promise<void>;
  await act(async () => { sending = controller.sendMessage('Add titles to edit one'); });
  const conversationId = (send.mock.calls[0]![0] as { conversationId: string }).conversationId;
  await draw('shared-root');
  expect(controller.isBusy).toBe(true);
  expect(controller.messages.some((message: { text: string }) => message.text === 'Add titles to edit one')).toBe(true);
  await act(async () => { release({ ok: true, value: { messages: [{ id: 'request', role: 'user', text: 'Add titles to edit one' }], pendingApproval: proposal, status: 'awaiting-approval' } }); await sending; });
  expect(controller.pendingApproval).toEqual(proposal);
  await draw('child-one');
  expect(controller.pendingApproval).toEqual(proposal);
  await act(async () => controller.respondToApproval('always'));
  expect(approve).toHaveBeenCalledWith(expect.objectContaining({ conversationId, proposalId: 'proposal-edit-one', toolCallId: 'edit-one' }));
  expect(controller.error).toBeUndefined();
  expect(controller.messages.at(-1)?.text).toBe('Done');
 } finally { await act(async () => root.unmount()); }
});
