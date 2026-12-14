import type { ProjectStore } from './projectStore';
import type { ProjectEditFamily } from '../shared/projectEditFamily';
import { isSavedChildEdit } from './projectEditScope';
type Projects = Pick<ProjectStore, 'open' | 'list'>;

/** Resolve roots only through actual saved ancestry, never renderer hints. */
export async function savedProjectRoot(projects: Pick<Projects, 'open'>, projectId: string): Promise<string | null> {
  try {
    const project = await projects.open(projectId);
    if (project?.id !== projectId) return null;
    const rootId = project.editVersion?.rootProjectId ?? project.id;
    if (rootId === project.id) return project.editVersion?.parentProjectId ? null : rootId;
    return await isSavedChildEdit(id => projects.open(id), rootId, projectId) ? rootId : null;
  } catch { return null; }
}
/**
 * Resolve a saved project's chat/history root. When full ancestry is intact,
 * shares the verified root; when an ancestor was deleted or a legacy edit lacks
 * parentProjectId, falls back to a singleton self-root (never forged/self-parented)
 * so surviving projects keep self-scoped chat and history.
 */
export async function savedProjectChatRoot(projects: Pick<Projects, 'open'>, projectId: string): Promise<string | null> {
  const verifiedRoot = await savedProjectRoot(projects, projectId);
  if (verifiedRoot) return verifiedRoot;
  try {
    const project = await projects.open(projectId);
    if (project?.id !== projectId) return null;
    if (project.editVersion?.parentProjectId === project.id) return null;
    return project.id;
  } catch { return null; }
}
export async function areSavedProjectVersionsRelated(projects: Pick<Projects, 'open'>, activeId: string, targetId: string): Promise<boolean> {
  const activeRoot = await savedProjectRoot(projects, activeId);
  return activeRoot !== null && activeRoot === await savedProjectRoot(projects, targetId);
}
export async function getSavedProjectFamily(projects: Projects, projectId: string): Promise<ProjectEditFamily | null> {
  // Reuse ancestry reads only within this resolution; later calls see fresh storage.
  const reads = new Map<string, ReturnType<Projects['open']>>();
  const open = (id: string) => {
    let pending = reads.get(id);
    if (!pending) { pending = projects.open(id); reads.set(id, pending); }
    return pending;
  };
  const rootProjectId = await savedProjectRoot({ open }, projectId);
  if (!rootProjectId) {
    const self = await open(projectId);
    if (self?.id !== projectId || self.editVersion?.parentProjectId === self.id) return null;
    return { rootProjectId: self.id, edits: [{ projectId: self.id, name: self.name, number: self.editVersion?.number ?? 1 }] };
  }
  const root = await open(rootProjectId);
  if (!root) return null;
  const edits: ProjectEditFamily['edits'][number][] = [{ projectId: root.id, name: root.name, number: root.editVersion?.number ?? 1 }];
  const candidates = (await projects.list()).filter(item => item.id !== root.id && item.editVersion?.rootProjectId === root.id)
    .sort((a, b) => a.editVersion!.number - b.editVersion!.number);
  for (const candidate of candidates) {
    if (await isSavedChildEdit(open, root.id, candidate.id)) edits.push({
      projectId: candidate.id, name: candidate.name, number: candidate.editVersion!.number,
      ...(candidate.editVersion?.parentProjectId ? { parentProjectId: candidate.editVersion.parentProjectId } : {})
    });
  }
  return { rootProjectId, edits };
}
