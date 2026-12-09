import type { EditorViewMode } from './editor/TimelineEditor';

const ACTIVE_VIDEO_KEY = 'openscene.active-video';
const CHAT_DRAFT_PREFIX = 'openscene.chat-draft:';

type ActiveVideo = {
  readonly projectId: string;
  readonly source: boolean;
  readonly view: EditorViewMode;
};

export function readActiveVideo(): ActiveVideo | null {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(ACTIVE_VIDEO_KEY) ?? 'null');
    if (typeof value !== 'object' || value === null) return null;
    const { projectId, source, view } = value as Partial<ActiveVideo>;
    if (typeof projectId !== 'string' || !projectId.trim() || typeof source !== 'boolean' ||
      (view !== 'shorts' && view !== 'timeline' && view !== 'canvas')) return null;
    return { projectId, source, view };
  } catch {
    return null;
  }
}

export function writeActiveVideo(video: ActiveVideo | null): void {
  try {
    if (video === null) window.localStorage.removeItem(ACTIVE_VIDEO_KEY);
    else window.localStorage.setItem(ACTIVE_VIDEO_KEY, JSON.stringify(video));
  } catch {
    // Storage availability must not block navigation.
  }
}

export function readVideoChatDraft(sessionKey: string | null): string {
  if (sessionKey === null) return '';
  try {
    return window.localStorage.getItem(CHAT_DRAFT_PREFIX + sessionKey) ?? '';
  } catch {
    return '';
  }
}

export function writeVideoChatDraft(sessionKey: string | null, draft: string): void {
  if (sessionKey === null) return;
  try {
    const storageKey = CHAT_DRAFT_PREFIX + sessionKey;
    if (draft) window.localStorage.setItem(storageKey, draft);
    else window.localStorage.removeItem(storageKey);
  } catch {
    // Keep the draft in memory while storage is unavailable.
  }
}

/** New shared key retains an empty value so cleared drafts never resurrect legacy text. */
export function readProjectChatDraft(rootId: string | null, legacyKeys: readonly string[]): string {
  if (rootId === null) return '';
  try {
    const key = CHAT_DRAFT_PREFIX + rootId + ':project';
    const shared = window.localStorage.getItem(key);
    if (shared !== null) return shared;
    const legacy = legacyKeys.map(readVideoChatDraft).find(value => value.length > 0) ?? '';
    window.localStorage.setItem(key, legacy);
    return legacy;
  } catch { return ''; }
}
export function writeProjectChatDraft(rootId: string | null, draft: string): void {
  if (rootId === null) return;
  try { window.localStorage.setItem(CHAT_DRAFT_PREFIX + rootId + ':project', draft); } catch { /* Keep memory usable. */ }
}
