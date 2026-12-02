export type ChatDraftTag = { readonly id: string; readonly label: string; readonly prompt: string };
type ChatDraft = { readonly text: string; readonly tags: readonly ChatDraftTag[] };

const TAGGED_DRAFT_PREFIX = 'openscene-tagged-draft-v1:';

export function readChatDraft(input: string): ChatDraft {
  if (input.startsWith(TAGGED_DRAFT_PREFIX)) {
    try {
      const draft = JSON.parse(input.slice(TAGGED_DRAFT_PREFIX.length)) as ChatDraft;
      if (typeof draft.text === 'string' && Array.isArray(draft.tags) && draft.tags.every(tag =>
        tag && typeof tag.id === 'string' && typeof tag.label === 'string' && typeof tag.prompt === 'string')) return draft;
    } catch {
      // Preserve the draft as plain text if it cannot be decoded.
    }
  }
  return { text: input, tags: [] };
}

export function writeChatDraft(draft: ChatDraft): string {
  return draft.tags.length === 0 ? draft.text : TAGGED_DRAFT_PREFIX + JSON.stringify(draft);
}

export function chatDraftMessage(draft: ChatDraft): string {
  if (draft.tags.length === 0) return draft.text;
  return [...draft.tags.map(tag => tag.prompt.trim()), draft.text.trim()].filter(Boolean).join('\n');
}
