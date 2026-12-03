import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const AGENT_CONTEXT_URL = new URL('../src/renderer/src/AgentChatContext.tsx', import.meta.url);
const PROJECT_SIDEBAR_URL = new URL('../src/renderer/src/ProjectSidebar.tsx', import.meta.url);
const AGENT_PANEL_URL = new URL('../src/renderer/src/AgentChatPanel.tsx', import.meta.url);

describe('Edit Agent workspace wiring', () => {
  it('renders the self-contained Edit Agent panel with model, context, conversation, approval, reset, and prompt regions', async () => {
    const [context, panel, sidebar] = await Promise.all([
      readFile(AGENT_CONTEXT_URL, 'utf8'),
      readFile(AGENT_PANEL_URL, 'utf8'),
      readFile(PROJECT_SIDEBAR_URL, 'utf8')
    ]);

    expect(context).toContain("getSelectedDomainModel('edit-agent')");
    expect(context).toContain('messages');
    expect(context).toContain('pendingApproval');
    expect(context).toContain('resetConversation');
    expect(context).toContain('activeProject');
    expect(context).toContain('sendMessage');
    expect(panel).not.toContain('agent-chat-panel__title');
    expect(panel).toContain('<AgentModelPicker reasoningEffort={reasoningEffort} onReasoningEffortChange={setReasoningEffort} onOpenSettings={onOpenSettings} />');
    expect(panel).not.toContain('AgentChatSessionPicker');
    expect(sidebar).toContain('videoChatTabs={editTree(project, props.projects.filter(child => child.editVersion?.rootProjectId === project.id))}');
    expect(sidebar).toContain('onOpenVideoChat={props.onOpenVideoChat}');
    expect(sidebar).toContain('project.id === props.activeProjectId && <AgentChatSessionPicker');
    expect(context).toContain('startNewSession');
    expect(context).toContain('switchSession');
    expect(panel).toContain('agent-chat-log');
    expect(panel).toContain('rows.map((row, index) => {');
    // Rendering lives in AgentChatMessageView: markdown for turns, a collapsed
    // status row for tool payloads.
    expect(panel).toContain("if (row.kind === 'message') return <AgentChatMessageView key={row.message.id} message={row.message} />");
    expect(panel).toContain('row.messages.map(message => <li key={message.id}><AgentChatMessageView message={message} /></li>)');
    expect(panel).toContain('agent-chat-approval');
    expect(panel).not.toContain('Reset conversation');
    expect(panel).toContain('Tell OpenScene what to do…');
    expect(panel).toContain('Write a follow-up…');
    expect(panel).toContain('Queued messages ({count})');
    expect(panel).toContain('agent-chat-panel__form');
    expect(panel).not.toContain('EditAgentWorkspace');
    expect(panel).not.toContain('AgentChatToggle');
    expect(panel).not.toContain('LlmAssistantCopilot');
  });
});
