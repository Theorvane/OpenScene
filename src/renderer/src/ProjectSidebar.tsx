import { useI18n } from './i18n';
import { useRef, useState, type ReactElement } from 'react';
import { SidebarIcon } from './SidebarIcon';
import { AgentChatSessionPicker } from './AgentChatSessionPicker';
import type { VideoChatTab, VideoChatTreeNode } from './agentChatSessions';
import type { ProjectEditVersion } from '../../shared/timelineTypes';
import { Button, Input, Dialog, DialogContent, DialogTitle, DialogDescription } from '../components/ui';

type Project = { readonly id: string; readonly name: string; readonly storage?: string; readonly editVersion?: ProjectEditVersion };
type Props = {
  readonly projects: readonly Project[];
  readonly activeProjectId: string | null;
  readonly busy: boolean;
  readonly onSelect: (id: string) => void;
  readonly onCreate: (name: string) => Promise<boolean>;
  readonly onOpen: () => void;
  readonly onOpenChat: () => void;
  readonly editTabPending?: boolean;
  readonly onOpenVideo?: (projectId: string, view: 'shorts' | 'timeline' | 'canvas') => void;
  readonly onExportVideo?: (projectId: string) => void;
  readonly onOpenVideoChat?: (tab: VideoChatTab) => void;
  readonly onRename: (id: string, name: string) => Promise<boolean>;
  readonly onCloseProject: (id: string) => void;
  readonly onRemove: (id: string) => Promise<boolean>;
};
type Action = { kind: 'create' } | { kind: 'rename' | 'delete'; project: Project };

function editTree(project: Project, children: readonly Project[]): readonly VideoChatTab[] {
  type Branch = VideoChatTab & { children: VideoChatTreeNode[] };
  type Run = { runId: string; children: Branch[] };
  const root: Branch = { projectId: project.id, chatTab: 'edit', label: project.editVersion ? project.name : '편집 1', children: [] };
  const branches = new Map([[project.id, root]]);
  const runs = new Map<string, Run>();
  for (const child of [...children].sort((a, b) => a.editVersion!.number - b.editVersion!.number)) {
    const branch: Branch = { projectId: child.id, chatTab: 'edit', label: child.name, children: [] };
    const parent = branches.get(child.editVersion!.parentProjectId ?? project.id) ?? root;
    const runId = child.editVersion!.autoClipRunId;
    if (runId) {
      const key = `${parent.projectId}:${runId}`;
      let run = runs.get(key);
      if (!run) {
        run = { runId, children: [] };
        runs.set(key, run);
        parent.children.push(run);
      }
      run.children.push(branch);
    } else {
      parent.children.push(branch);
    }
    branches.set(child.id, branch);
  }
  return [root];
}

export function ProjectSidebar(props: Props): ReactElement {
  const { t } = useI18n();
  const projectIndex = new Map(props.projects.map(project => [project.id, project]));
  const projectRoots = props.projects.filter(project => !props.onOpenVideoChat ||
    project.editVersion === undefined || !projectIndex.has(project.editVersion.rootProjectId));
  const [action, setAction] = useState<Action | null>(null);
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const restoreFocus = useRef<HTMLElement | null>(null);
  const busy = props.busy || pending;
  const openAction = (next: Action, trigger?: HTMLElement): void => {
    restoreFocus.current = trigger?.closest('details')?.querySelector('summary') ?? trigger ?? null;
    setError(''); setName(next.kind === 'rename' ? next.project.name : t('새 프로젝트')); setAction(next);
  };
  const submit = async (): Promise<void> => {
    if (!action || busy || (action.kind !== 'delete' && !name.trim())) return;
    setPending(true); setError('');
    try {
      const success = action.kind === 'delete' ? await props.onRemove(action.project.id)
        : action.kind === 'rename' ? await props.onRename(action.project.id, name.trim()) : await props.onCreate(name.trim());
      if (success) setAction(null);
      else setError(action.kind === 'delete' ? '프로젝트를 삭제하지 못했습니다. 다시 시도하세요.' : '프로젝트 변경을 저장하지 못했습니다. 다시 시도하세요.');
    } catch { setError('프로젝트 작업을 완료하지 못했습니다. 다시 시도하세요.'); }
    finally { setPending(false); }
  };
  const renderProjectMenu = (project: Project, videoOnly = false): ReactElement => <details className="desktop-project-row__menu"><summary aria-label={t('{project} 프로젝트 메뉴', { project: project.name })} title={t('프로젝트 메뉴')}>⋯</summary><div>
            {props.onOpenVideo && ([
              ['timeline', 'Open in editor'], ['canvas', 'Open in nodes'], ['shorts', 'Open video chat']
            ] as const).map(([view, label]) => <button key={view} type="button" disabled={busy || props.editTabPending} onClick={event => {
              event.currentTarget.closest('details')!.open = false;
              props.onOpenVideo?.(project.id, view);
            }}>{t(label)}</button>)}
            {props.onExportVideo && <button type="button" disabled={busy || props.editTabPending} onClick={event => {
              event.currentTarget.closest('details')!.open = false;
              props.onExportVideo?.(project.id);
            }}>{t('Export video')}</button>}
            {!videoOnly && <>
            <button type="button" disabled={busy} onClick={event => { event.currentTarget.closest('details')!.open = false; openAction({ kind: 'rename', project }, event.currentTarget); }}>{t("이름 변경")}</button>
            <button type="button" disabled={busy} onClick={event => { event.currentTarget.closest('details')!.open = false; props.onCloseProject(project.id); }}>{t("닫기")}</button>
            <button type="button" disabled={busy} onClick={event => { event.currentTarget.closest('details')!.open = false; openAction({ kind: 'delete', project }, event.currentTarget); }}>{t("삭제")}</button>
          </>}
          </div></details>;
  const external = action?.kind === 'delete' && action.project.storage === 'external';
  return <section className="desktop-projects" aria-label={t("프로젝트 목록")}>
    <div className="desktop-projects__heading"><span>{t("프로젝트")}</span><div className="desktop-projects__actions">
      <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t("새 프로젝트")} title={t("새 프로젝트")} disabled={busy} onClick={event => openAction({ kind: 'create' }, event.currentTarget)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></Button>
    </div></div>
    <div className="desktop-projects__list">
      {projectRoots.map(project => <div key={project.id}>
        <div className="desktop-project-row" data-active={project.id === props.activeProjectId}>
          <Button variant="ghost" size="sm" className="desktop-project-row__select" title={project.name} aria-current={project.id === props.activeProjectId ? 'page' : undefined} disabled={busy} onClick={() => props.onSelect(project.id)}><SidebarIcon name="folder" /><span>{project.name}</span></Button>
          {renderProjectMenu(project)}
        </div>
        {props.onOpenVideoChat ? <AgentChatSessionPicker busy={busy || props.editTabPending === true} onOpenChat={props.onOpenChat}
          videoChatTabs={editTree(project, props.projects.filter(child => child.editVersion?.rootProjectId === project.id))}
          onOpenVideoChat={props.onOpenVideoChat} renderVideoActions={projectId => {
            const version = projectIndex.get(projectId);
            return version && (version.id !== project.id || props.onExportVideo || props.onOpenVideo) ? renderProjectMenu(version, version.id === project.id) : null;
          }} /> : project.id === props.activeProjectId && <AgentChatSessionPicker busy={busy} onOpenChat={props.onOpenChat} />}
        {props.onOpenVideoChat && (project.id === props.activeProjectId || projectIndex.get(props.activeProjectId ?? '')?.editVersion?.rootProjectId === project.id) &&
          <AgentChatSessionPicker busy={busy} onOpenChat={props.onOpenChat} />}
      </div>)}
      {props.projects.length === 0 && <p className="desktop-projects__empty">{t("프로젝트를 만들거나 폴더를 여세요.")}</p>}
    </div>
    <Dialog open={action !== null} onOpenChange={open => { if (!open && !pending) setAction(null); }}>
      <DialogContent closeLabel={t("프로젝트 작업 닫기")} onCloseAutoFocus={event => { event.preventDefault(); restoreFocus.current?.focus(); }}>
        <DialogTitle>{action?.kind === 'delete' ? t("프로젝트 삭제") : action?.kind === 'rename' ? t("프로젝트 이름 변경") : t("새 프로젝트")}</DialogTitle>
        <DialogDescription>{action?.kind === 'delete' ? external ? '목록에서 제거합니다. 폴더와 파일은 보존됩니다.' : '앱 저장소의 프로젝트와 복사된 자산을 삭제합니다. 되돌릴 수 없습니다. 외부 원본 파일은 보존됩니다.' : t("프로젝트 이름을 입력하세요.")}</DialogDescription>
        <form className="desktop-projects__form" onSubmit={event => { event.preventDefault(); void submit(); }}>
          {action?.kind !== 'delete' && <label>{t("이름")}<Input autoFocus value={name} onChange={event => setName(event.target.value)} disabled={busy} /></label>}
          {action?.kind === 'delete' && <strong>{action.project.name}</strong>}
        {error && <p role="alert">{t(error)}</p>}
          <Button variant="primary" type="submit" disabled={busy || (action?.kind !== 'delete' && !name.trim())}>{pending ? t("처리 중…") : action?.kind === 'delete' ? external ? t("목록에서 제거") : t("영구 삭제") : action?.kind === 'create' ? t("폴더 선택") : t("저장")}</Button>
          {action?.kind === 'create' && <Button variant="ghost" type="button" disabled={busy} onClick={() => { setAction(null); props.onOpen(); }}>{t("프로젝트 폴더 열기")}</Button>}
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}
