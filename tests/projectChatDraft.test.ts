// @vitest-environment jsdom
import { expect, it } from 'vitest';
const draftModule = '../src/renderer/src/workspaceRestore';
const { readProjectChatDraft, writeProjectChatDraft, readVideoChatDraft, writeVideoChatDraft } = await import(draftModule);
it('migrates the selected legacy draft without deleting keys and never resurrects a cleared shared draft', () => {
 window.localStorage.clear();
 writeVideoChatDraft('child:edit', 'Legacy draft');
 expect(readProjectChatDraft('root', ['child:edit', 'root:edit'])).toBe('Legacy draft');
 expect(readVideoChatDraft('child:edit')).toBe('Legacy draft');
 writeProjectChatDraft('root', '');
 expect(readProjectChatDraft('root', ['child:edit'])).toBe('');
 writeProjectChatDraft('other', 'Other project');
 expect(readProjectChatDraft('other', [])).toBe('Other project');
 expect(readProjectChatDraft('root', [])).toBe('');
});
