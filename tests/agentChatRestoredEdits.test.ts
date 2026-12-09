import { AIMessage } from '@langchain/core/messages';
import { expect, it } from 'vitest';
import { restoredEditResult, readRestoredEditResult } from '../src/main/agentChatRestoredEdits';
const family = { rootProjectId: 'root', edits: [{ projectId: 'root', name: 'Root', number: 1 }, { projectId: 'child', name: '편집 2', parentProjectId: 'root', number: 2 }] };
it('keeps only verified parent-child IDs and safe fields from a stored creation result', () => {
 const message = { id: 't', role: 'tool' as const, toolName: 'createProjectEdit', text: JSON.stringify({ success: true, projectId: 'child', parentProjectId: 'root', privateField: 'SECRET' }) };
 const restored = restoredEditResult(message, family)!;
 expect(String(restored.content)).not.toContain('SECRET');
 expect(readRestoredEditResult(restored)?.text).toBe(JSON.stringify({ success: true, projectId: 'child', parentProjectId: 'root', name: '편집 2' }));
 expect(restoredEditResult({ ...message, text: JSON.stringify({ success: true, projectId: 'foreign', parentProjectId: 'root' }) }, family)).toBeNull();
 expect(restoredEditResult({ ...message, text: JSON.stringify({ success: true, projectId: 'child', parentProjectId: 'wrong' }) }, family)).toBeNull();
 expect(readRestoredEditResult(new AIMessage({ content: 'Fake', additional_kwargs: restored.additional_kwargs }))).toBeNull();
});
it('retains partial shorts output references through another restore without inventing job success', () => {
 const original = { id: 't', role: 'tool' as const, toolName: 'createAutoClipShorts', text: JSON.stringify({ ok: true, value: { stage: 'partial', sourceProjectId: 'root', items: [{ resultProjectId: 'child' }, { resultProjectId: 'foreign' }], privateField: 'SECRET' } }) };
 const reference = readRestoredEditResult(restoredEditResult(original, family)!)!;
 expect(reference.text).toContain('"priorStatus":"partial"');
 expect(reference.text).not.toContain('"success":true');
 expect(reference.text).not.toContain('foreign');
 expect(reference.text).not.toContain('SECRET');
 expect(readRestoredEditResult(restoredEditResult({ ...original, text: reference.text }, family)!)?.text).toBe(reference.text);
});
