import type { LocalProjectSnapshot } from '../shared/timelineTypes';

type EditIdentity = Pick<LocalProjectSnapshot, 'id' | 'editVersion'>;
/** Verify stored ancestry in main; a matching name/root hint alone is insufficient. */
export async function isSavedChildEdit(
  openProject: (projectId: string) => Promise<EditIdentity | null>,
  activeProjectId: string,
  targetProjectId: string
): Promise<boolean> {
  if (!activeProjectId || !targetProjectId || targetProjectId === activeProjectId) return false;
  try {
    const active = await openProject(activeProjectId);
    if (active?.id !== activeProjectId) return false;
    const rootId = active.editVersion?.rootProjectId ?? active.id;
    const visited = new Set([activeProjectId]);
    let candidateId = targetProjectId;
    for (let depth = 0; depth < 256; depth++) {
      if (visited.has(candidateId)) return false;
      visited.add(candidateId);
      const candidate = await openProject(candidateId);
      if (candidate?.id !== candidateId || candidate.editVersion?.rootProjectId !== rootId) return false;
      const parentId = candidate.editVersion.parentProjectId;
      if (parentId === activeProjectId) return true;
      if (!parentId) return false;
      candidateId = parentId;
    }
  } catch { /* Missing, corrupt or unavailable project metadata fails closed. */ }
  return false;
}
