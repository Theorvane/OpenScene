import { describe, expect, it, vi } from 'vitest';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { createAgentChatModel } from '../src/main/agentChatModel';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { AgentChatSessionManager } from '../src/main/agentChatSession';

const fixture = vi.hoisted(() => ({ launches: 0, images: 0 }));
vi.mock('node:child_process', async original => {
  const actual = await original<typeof import('node:child_process')>();
  return { ...actual, spawn: (_file: string, args: string[], options: Parameters<typeof actual.spawn>[2]) => {
    expect(args).toEqual(expect.arrayContaining(['--tools', '', '--strict-mcp-config', '--safe-mode']));
    fixture.launches++;
    if (args.includes('--input-format')) fixture.images++;
    const script = String.raw`
      let input=''; process.stdin.setEncoding('utf8'); process.stdin.on('data',c=>input+=c);
      process.stdin.on('end',()=>{
        let prompt=input;
        if(input.trim().startsWith('{' )) {
          const wire=JSON.parse(input);
          if(!wire.message.content.some(b=>b.type==='image' && b.source.type==='base64')) process.exit(3);
          prompt=wire.message.content[0].text;
        }
        const request=JSON.parse(prompt.slice(prompt.indexOf('\n\n')+2));
        if(!request.messages.some(m=>m.role==='system' && m.text.includes('projectId=project-1'))) process.exit(4);
        const results=request.messages.filter(m=>m.role==='tool');
        const call=(name,args)=>({type:'tool_calls',calls:[{name,args}]});
        let result;
        if(results.some(m=>m.text.includes('User denied'))) result={type:'message',text:'Edit was denied; original preserved.'};
        else if(!results.length) result=call('getProjectTimeline',{projectId:'project-1'});
        else if(!results.some(m=>m.name==='watchProjectVideo')) result=call('watchProjectVideo',{projectId:'project-1'});
        else if(!results.some(m=>m.name==='transcribeProjectVideoRange')) result=call('transcribeProjectVideoRange',{projectId:'project-1'});
        else if(!results.some(m=>m.name==='createProjectEdit')) {
          if(!results.some(m=>m.text.includes('real transcript evidence'))) process.exit(5);
          result=call('createProjectEdit',{projectId:'project-1'});
        } else result={type:'message',text:'Inspected footage and transcript; saved child edit-1.'};
        console.log(JSON.stringify({type:'result',subtype:'success',result:JSON.stringify(result)}));
      });`;
    return actual.spawn(process.execPath, ['-e', script], options);
  } };
});

function session() {
  const edited = vi.fn();
  const transcribed = vi.fn();
  const schema = z.object({ projectId: z.string() });
  const tools = [
    tool(async () => JSON.stringify({ success: true, assetId: 'video-1', durationMs: 9000 }), { name: 'getProjectTimeline', description: 'Read timeline', schema }),
    tool(async () => JSON.stringify({ success: true, summary: 'Frame at 1000ms', frames: [{ timeMs: 1000, jpegBase64: 'aGVsbG8=' }] }), { name: 'watchProjectVideo', description: 'Inspect frame', schema }),
    tool(async () => { transcribed(); return 'real transcript evidence'; }, { name: 'transcribeProjectVideoRange', description: 'Transcribe', schema }),
    tool(async () => { edited(); return JSON.stringify({ success: true, projectId: 'edit-1' }); }, { name: 'createProjectEdit', description: 'Create edit', schema })
  ];
  const manager = new AgentChatSessionManager(buildAgentChatGraph({ tools,
    mutatingToolNames: new Set(['transcribeProjectVideoRange', 'createProjectEdit']), createModel: createAgentChatModel(tools) }));
  return { manager, edited, transcribed };
}
const send = { conversationId: 'cli-project', modelId: 'local-cli:claude-code/opus', text: 'Analyze my video and make the requested edit',
  activeProject: { projectId: 'project-1', name: 'Film', assetCount: 1, trackCount: 1 } };
describe('isolated CLI drives the existing OpenScene graph', () => {
  it('inspects actual tool results/frames and waits for transcription and edit approval', async () => {
    fixture.images = 0;
    const { manager, edited, transcribed } = session();
    const first = await manager.sendMessage(send);
    expect(first.pendingApproval?.toolName).toBe('transcribeProjectVideoRange');
    expect(transcribed).not.toHaveBeenCalled(); expect(edited).not.toHaveBeenCalled();
    expect(fixture.images).toBeGreaterThan(0);
    const second = await manager.respondToApproval({ conversationId: send.conversationId, proposalId: first.pendingApproval!.proposalId, toolCallId: first.pendingApproval!.toolCallId, decision: 'approve' });
    expect(transcribed).toHaveBeenCalledTimes(1);
    expect(second.pendingApproval?.toolName).toBe('createProjectEdit');
    expect(edited).not.toHaveBeenCalled();
    const final = await manager.respondToApproval({ conversationId: send.conversationId, proposalId: second.pendingApproval!.proposalId, toolCallId: second.pendingApproval!.toolCallId, decision: 'approve' });
    expect(final.status).toBe('idle'); expect(edited).toHaveBeenCalledTimes(1);
    expect(final.messages.at(-1)?.text).toContain('saved child edit-1');
  });
  it('does not execute a denied edit or repeat it after receiving denial evidence', async () => {
    const { manager, edited } = session();
    const first = await manager.sendMessage(send);
    const second = await manager.respondToApproval({ conversationId: send.conversationId, proposalId: first.pendingApproval!.proposalId, toolCallId: first.pendingApproval!.toolCallId, decision: 'approve' });
    const final = await manager.respondToApproval({ conversationId: send.conversationId, proposalId: second.pendingApproval!.proposalId, toolCallId: second.pendingApproval!.toolCallId, decision: 'deny' });
    expect(edited).not.toHaveBeenCalled(); expect(final.status).toBe('idle');
    expect(final.messages.at(-1)?.text).toContain('denied');
  });
});
