import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { LocalExportJob } from '../../../shared/exportTypes';
import type { ShortsJob } from '../../../shared/shortsTypes';
import type { TimelineEditorController } from './useTimelineEditor';
import { ShortsBatchExportPanel } from './shorts/ShortsBatchExportPanel';
import { aggregateShortsExports, shouldPollShortsJob } from './shorts/shortsReviewState';
import { writeExportFramePreference } from './exportFramePreference';
import { isReviewableSourceShortsJob, shortsJobOwnedProjectIds } from './requestedShortsCard';
import './shorts/shortsReview.css';

export type RequestedShortsContext = { readonly sourceProjectId: string; readonly jobId: string };

/** On-demand review only. Selection is authored here; result edits belong to the shared editor. */
export function RequestedShortsReview({
  context,
  editor,
  active,
  activationId = 0,
  onClose,
  onEdit,
  onInvalidate,
  onScopeVerified
}: {
  readonly context: RequestedShortsContext;
  readonly editor: TimelineEditorController;
  readonly active: boolean;
  readonly activationId?: number;
  readonly onClose: () => void;
  readonly onEdit: () => void;
  readonly onInvalidate?: () => void;
  readonly onScopeVerified?: (sourceProjectId: string, jobId: string, ownedProjectIds: readonly string[]) => void;
}): ReactElement {
  const [jobs, setJobs] = useState<readonly ShortsJob[]>([]);
  const [hasVerifiedList, setHasVerifiedList] = useState(false);
  const [exports, setExports] = useState<Readonly<Record<string, LocalExportJob>>>({});
  const [candidates, setCandidates] = useState<readonly string[]>([]);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [pendingProject, setPendingProject] = useState<string | null>(null);
  const [savedNavigation, setSavedNavigation] = useState<{ target: string; epoch: number; activation: number; fingerprint: string } | null>(null);
  const latest = useRef(editor); latest.current = editor;
  const enabled = useRef(active); enabled.current = active;
  const onInvalidateRef = useRef(onInvalidate); onInvalidateRef.current = onInvalidate;
  const onScopeVerifiedRef = useRef(onScopeVerified); onScopeVerifiedRef.current = onScopeVerified;
  const openedFromProjectIdRef = useRef<string | null>(editor.project?.id ?? null);
  const live = useRef(false);
  const actionLock = useRef(false);
  const generation = useRef(0);
  const job = jobs.find(item => item.id === context.jobId && isReviewableSourceShortsJob(item, context.sourceProjectId)) ?? null;
  const runs = jobs.filter(item => item.parentJobId === context.jobId);
  const ownedProjects = new Set<string>([
    context.sourceProjectId,
    ...(job !== null
      ? job.items.flatMap(item => item.resultProjectId ? [item.resultProjectId] : [])
      : (!hasVerifiedList && openedFromProjectIdRef.current !== null ? [openedFromProjectIdRef.current] : []))
  ]);
  const inScope = editor.project !== null && ownedProjects.has(editor.project.id);
  const activationEpoch = useRef(0);
  const previousActivation = useRef({ active: active && inScope, activationId });
  if (previousActivation.current.active !== (active && inScope) || previousActivation.current.activationId !== activationId) {
    previousActivation.current = { active: active && inScope, activationId };
    activationEpoch.current += 1;
  }
  const projectId = editor.project?.id;
  const projectEpoch = useRef(0);
  const previousProject = useRef(projectId);
  if (previousProject.current !== projectId) { previousProject.current = projectId; projectEpoch.current += 1; }
  useEffect(() => { live.current = true; return () => { live.current = false; generation.current += 1; activationEpoch.current += 1; }; }, []);
  useEffect(() => { setPendingProject(null); }, [projectId]);
  useEffect(() => {
    if (!inScope) {
      activationEpoch.current += 1;
      onInvalidateRef.current?.();
    }
  }, [inScope]);

  useEffect(() => {
    if (!active || !inScope) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async (): Promise<void> => {
      try {
        const response = await window.videoTool.shortsList({ projectId: context.sourceProjectId });
        if (cancelled) return;
        if (!response.ok) throw new Error(response.error.message);
        const scoped = response.value.filter(item => item.sourceProjectId === context.sourceProjectId);
        const parent = scoped.find(item => item.id === context.jobId && isReviewableSourceShortsJob(item, context.sourceProjectId));
        if (!parent) {
          activationEpoch.current += 1;
          onInvalidateRef.current?.();
          return;
        }
        const liveOwnedIds = shortsJobOwnedProjectIds(parent);
        if (latest.current.project === null || !liveOwnedIds.includes(latest.current.project.id)) {
          activationEpoch.current += 1;
          onInvalidateRef.current?.();
          return;
        }
        const related = scoped.filter(item => item.parentJobId === context.jobId);
        const exportJobs: Record<string, LocalExportJob> = {};
        await Promise.all(related.flatMap(run => run.items).map(async item => {
          if (!item.exportJobId || !item.resultProjectId) return;
          const result = await window.videoTool.getExportJob({ jobId: item.exportJobId });
          if (result.ok && result.value.id === item.exportJobId && result.value.projectId === item.resultProjectId) exportJobs[item.exportJobId] = result.value;
        }));
        if (cancelled) return;
        if (latest.current.project === null || !liveOwnedIds.includes(latest.current.project.id)) {
          activationEpoch.current += 1;
          onInvalidateRef.current?.();
          return;
        }
        setHasVerifiedList(true);
        onScopeVerifiedRef.current?.(context.sourceProjectId, context.jobId, liveOwnedIds);
        setJobs(scoped); setExports(exportJobs);
        if (!shouldPollShortsJob(parent) && !related.some(shouldPollShortsJob)) return;
      } catch (cause) { if (!cancelled) setError(cause instanceof Error ? cause.message : '작업을 불러오지 못했습니다.'); }
      if (!cancelled) timer = setTimeout(() => { void refresh(); }, 1000);
    };
    void refresh();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [active, inScope, context.sourceProjectId, context.jobId, revision]);

  const summary = aggregateShortsExports({ reviewJob: job, exportRuns: runs, exportJobsById: exports,
    unavailableExportJobIds: new Set(runs.flatMap(run => run.items).flatMap(item => item.exportJobId && !exports[item.exportJobId] ? [item.exportJobId] : [])) });
  const working = busy || (job !== null && shouldPollShortsJob(job)) || runs.some(shouldPollShortsJob);
  const locked = !active || !inScope || editor.isBusy || editor.isSavingTimeline;

  const action = async (start: () => Promise<{ readonly ok: boolean; readonly error?: { readonly message: string } }>): Promise<void> => {
    if (actionLock.current || locked) return;
    actionLock.current = true;
    const token = ++generation.current;
    const activation = activationEpoch.current;
    const epoch = projectEpoch.current;
    const ownsAction = (): boolean => live.current && token === generation.current && activation === activationEpoch.current && epoch === projectEpoch.current;
    setBusy(true); setError(null);
    try {
      const result = await start();
      if (!ownsAction()) return;
      if (!result.ok) setError(result.error?.message ?? '작업을 시작하지 못했습니다.');
      setRevision(value => value + 1);
    } catch (cause) { if (ownsAction()) setError(cause instanceof Error ? cause.message : '작업 실패'); }
    finally { actionLock.current = false; if (live.current && token === generation.current) setBusy(false); }
  };
  const navigate = async (target: string): Promise<void> => {
    if (locked || busy || !ownedProjects.has(target)) return;
    if (editor.hasUnsavedTimeline) { setPendingProject(target); return; }
    const epoch = projectEpoch.current;
    const activation = activationEpoch.current;
    const navigation = editor.prepareProjectNavigation();
    const isCurrent = (): boolean => live.current && enabled.current && activation === activationEpoch.current && epoch === projectEpoch.current;
    await action(async () => {
      await editor.refreshProjects();
      if (!isCurrent() || !navigation.isCurrent() || latest.current.hasUnsavedTimeline) return { ok: false, error: { message: '프로젝트 또는 편집이 변경되었습니다. 다시 선택하세요.' } };
      if (target !== context.sourceProjectId) writeExportFramePreference(target, 'portrait');
      const opened = await navigation.openProject(target, isCurrent);
      if (live.current && activation === activationEpoch.current && opened) { setPendingProject(null); if (target !== context.sourceProjectId) onEdit(); }
      return { ok: opened };
    });
  };
  const saveAndContinue = async (): Promise<void> => {
    const target = pendingProject;
    if (!target || locked || actionLock.current) return;
    actionLock.current = true;
    const epoch = projectEpoch.current;
    const activation = activationEpoch.current;
    const fingerprint = editor.contentFingerprint;
    setBusy(true); setError(null);
    try {
      const saved = await editor.saveTimeline();
      if (!live.current || activation !== activationEpoch.current || epoch !== projectEpoch.current) return;
      // Save owns only its submitted revision. Never navigate past a newer local edit.
      if (!saved) { setError('저장 후에도 미저장 편집이 있습니다. 확인하고 다시 저장하세요.'); return; }
      // Continue from a committed render, never the pre-Save dirty closure.
      setSavedNavigation({ target, epoch, activation, fingerprint });
    } catch { if (live.current && activation === activationEpoch.current && epoch === projectEpoch.current) setError('저장하거나 프로젝트를 열지 못했습니다. 편집은 유지됩니다.'); }
    finally { actionLock.current = false; if (live.current) setBusy(false); }
  };
  useEffect(() => {
    if (!savedNavigation) return;
    setSavedNavigation(null);
    if (!active || savedNavigation.activation !== activationEpoch.current || savedNavigation.epoch !== projectEpoch.current) return;
    if (editor.hasUnsavedTimeline || editor.contentFingerprint !== savedNavigation.fingerprint) {
      setError('새 편집이 있습니다. 저장 후 다시 이동하세요.'); return;
    }
    void navigate(savedNavigation.target);
  }, [savedNavigation, active, editor.hasUnsavedTimeline, editor.contentFingerprint]);
  const exportSelected = (ids: readonly string[]): void => {
    if (!job || working || locked) return;
    if (editor.hasUnsavedTimeline) { setError('현재 편집을 명시적으로 저장한 뒤 일괄 내보내기를 시작하세요.'); return; }
    const valid = ids.filter(id => summary.items.some(item => item.resultProjectId === id));
    if (valid.length === 0 || valid.length !== ids.length) return;
    void action(() => window.videoTool.shortsExport({ jobId: job.id, resultProjectIds: [...valid] }));
  };

  return <section className="shorts-section" aria-label="요청한 쇼츠 검토" hidden={!active || !inScope}>
    <header><h2>요청한 쇼츠 검토</h2><button type="button" onClick={() => { activationEpoch.current += 1; onClose(); }}>검토 닫기</button></header>
    <p>원본 작업 {context.jobId} · 후보를 선택해 별도 프로젝트를 만든 후 기존 편집기에서 수정하고 저장하세요.</p>
    {error && <p role="alert">{error}</p>}
    {job === null ? <p role="status">저장된 작업을 확인하는 중</p> : <>
      <p role="status">{job.stage} · {job.cleanupComplete ? '정리 완료' : '정리 대기'}</p>
      {job.error && <p role="alert">{job.error}</p>}
      <fieldset disabled={locked || working || job.stage !== 'review'}><legend>검토 후 만들 후보 선택</legend>
        {(job.recipes ?? []).map(recipe => <label className="shorts-section" key={recipe.candidate.id}>
          <input type="checkbox" aria-label={`후보 ${recipe.candidate.id} 선택`} checked={candidates.includes(recipe.candidate.id)} onChange={event => setCandidates(current => event.target.checked ? [...current, recipe.candidate.id] : current.filter(id => id !== recipe.candidate.id))} />
          {recipe.candidate.id} · {recipe.candidate.startMs}–{recipe.candidate.endMs} ms · {recipe.candidate.reason}
          <span>{recipe.evidenceSnapshot.map(cue => `${cue.startMs}–${cue.endMs}: ${cue.text}`).join(' / ')}</span>
        </label>)}
        <button type="button" disabled={candidates.length === 0} onClick={() => { void action(() => window.videoTool.shortsMaterialize({ jobId: job.id, candidateIds: [...candidates] })); }}>선택 후보 승인 · 프로젝트 만들기</button>
      </fieldset>
      <div aria-label="쇼츠 결과 편집">
        {job.items.filter(item => item.resultProjectId).map(item => <button type="button" key={item.resultProjectId} disabled={locked || busy || projectId === item.resultProjectId} onClick={() => { void navigate(item.resultProjectId!); }}>{item.candidateId} · 공유 편집기에서 수정</button>)}
        {projectId !== context.sourceProjectId && <button type="button" disabled={locked || busy} onClick={() => { void navigate(context.sourceProjectId); }}>원본 작업으로 돌아가기</button>}
      </div>
      {pendingProject && <div role="group" aria-label="미저장 편집 확인"><p>현재 편집을 저장해야 이동할 수 있습니다. 자동 저장하거나 버리지 않습니다.</p><button type="button" disabled={locked || busy} onClick={() => { void saveAndContinue(); }}>저장 후 이동</button><button type="button" onClick={() => setPendingProject(null)}>계속 편집</button></div>}
      <fieldset disabled={locked || busy}><legend>저장된 결과 선택 · 일괄 내보내기 승인</legend>
        <ShortsBatchExportPanel summary={summary} selectedResultProjectIds={selected} isStartingExport={busy || working} isCancellingExport={summary.isCancelling} exportActionNotice={null} activeExportRuns={runs}
          onToggleSelectAll={checked => setSelected(checked ? summary.readyResultProjectIds : [])}
          onToggleItem={(id, checked) => setSelected(current => checked ? [...new Set([...current, id])] : current.filter(item => item !== id))}
          onStartBatchExport={() => exportSelected(selected)} onRetryFailed={() => exportSelected(summary.failedResultProjectIds)}
          onCancelExport={() => { const run = runs.find(shouldPollShortsJob); if (run) void action(() => window.videoTool.shortsCancel({ jobId: run.id })); }}
          onOpenExportResult={jobId => { void action(() => window.videoTool.openExportResult({ jobId })); }}
          onRevealExportResult={jobId => { void action(() => window.videoTool.revealExportResult({ jobId })); }} />
      </fieldset>
    </>}
  </section>;
}
