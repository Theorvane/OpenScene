import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { ShortsJob } from '../../../shared/shortsTypes';
import { RequestedShortsReview, type RequestedShortsContext } from './RequestedShortsReview';
import { isReviewableSourceShortsJob, shortsJobOwnedProjectIds } from './requestedShortsCard';
import type { TimelineEditorController } from './useTimelineEditor';

type VerifiedReviewScope = {
  readonly sourceProjectId: string;
  readonly jobId: string;
  readonly ownedProjectIds: readonly string[];
};

function sameStringList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export type RequestedShortsWorkflowProps = {
  readonly editor: TimelineEditorController;
  readonly active: boolean;
  readonly reviewContext: RequestedShortsContext | null;
  readonly reviewVisible: boolean;
  readonly reviewActivationId: number;
  readonly onCloseReview: () => void;
  readonly onReopenReview: () => void;
  readonly onInvalidateReview: () => void;
  readonly onEdit: () => void;
};

/** Lives in the single application sidebar, independent of editor presentation modes. */
export function RequestedShortsWorkflow({
  reviewContext,
  reviewVisible,
  reviewActivationId,
  onCloseReview,
  onReopenReview,
  onInvalidateReview,
  onEdit,
  ...props
}: RequestedShortsWorkflowProps): ReactElement {
  const currentProjectId = props.editor.project?.id ?? null;
  const [verifiedScope, setVerifiedScope] = useState<VerifiedReviewScope | null>(null);
  const reviewContextRef = useRef(reviewContext);
  reviewContextRef.current = reviewContext;
  const currentProjectIdRef = useRef(currentProjectId);
  currentProjectIdRef.current = currentProjectId;
  const editTabJobsSeen = useRef(new Set<string>());
  const refreshProjects = props.editor.refreshProjects;

  const handleScopeVerified = useCallback((sourceProjectId: string, jobId: string, ownedProjectIds: readonly string[]): void => {
    setVerifiedScope((current) => {
      if (
        current !== null &&
        current.sourceProjectId === sourceProjectId &&
        current.jobId === jobId &&
        sameStringList(current.ownedProjectIds, ownedProjectIds)
      ) {
        return current;
      }
      return { sourceProjectId, jobId, ownedProjectIds };
    });
  }, []);

  const handleInvalidate = useCallback((): void => {
    setVerifiedScope(null);
    onInvalidateReview();
  }, [onInvalidateReview]);

  useEffect(() => {
    if (reviewContext === null) {
      setVerifiedScope(null);
      return;
    }
    setVerifiedScope((current) =>
      current !== null &&
      current.sourceProjectId === reviewContext.sourceProjectId &&
      current.jobId === reviewContext.jobId
        ? current
        : null
    );
  }, [reviewContext]);

  const handleJobsObserved = useCallback((observedProjectId: string, jobs: readonly ShortsJob[]): void => {
    const newTabJobs = jobs.filter(job => job.outputMode === 'edit-tabs' && job.cleanupComplete &&
      job.items.some(item => item.resultProjectId) && !editTabJobsSeen.current.has(job.id));
    if (newTabJobs.length) {
      for (const job of newTabJobs) editTabJobsSeen.current.add(job.id);
      void refreshProjects();
    }
    const activeContext = reviewContextRef.current;
    if (activeContext === null || activeContext.sourceProjectId !== observedProjectId) return;
    const parent = jobs.find((item) => item.id === activeContext.jobId && isReviewableSourceShortsJob(item, observedProjectId));
    if (!parent) {
      handleInvalidate();
      return;
    }
    const ownedProjectIds = shortsJobOwnedProjectIds(parent);
    const projectId = currentProjectIdRef.current;
    if (projectId === null || !ownedProjectIds.includes(projectId)) {
      handleInvalidate();
      return;
    }
    handleScopeVerified(activeContext.sourceProjectId, activeContext.jobId, ownedProjectIds);
  }, [handleInvalidate, handleScopeVerified, refreshProjects]);

  useEffect(() => {
    if (!props.active || currentProjectId === null) return;
    let observing = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observe = async (): Promise<void> => {
      try {
        const response = await window.videoTool.shortsList({ projectId: currentProjectId });
        if (observing && currentProjectIdRef.current === currentProjectId && response.ok) {
          handleJobsObserved(currentProjectId, response.value.filter(job => job.sourceProjectId === currentProjectId));
        }
      } catch {
        // A transient read failure is not evidence that a job was removed.
      } finally {
        if (observing) timer = setTimeout(() => void observe(), 2000);
      }
    };
    void observe();
    return () => {
      observing = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [props.active, currentProjectId, handleJobsObserved]);

  const verifiedMatchesContext =
    reviewContext !== null &&
    verifiedScope !== null &&
    verifiedScope.sourceProjectId === reviewContext.sourceProjectId &&
    verifiedScope.jobId === reviewContext.jobId;
  const currentProjectInVerifiedScope =
    currentProjectId !== null &&
    verifiedMatchesContext &&
    verifiedScope.ownedProjectIds.includes(currentProjectId);

  useEffect(() => {
    if (reviewContext === null) return;
    if (currentProjectId === null) {
      handleInvalidate();
      return;
    }
    if (verifiedMatchesContext && !currentProjectInVerifiedScope) {
      handleInvalidate();
    }
  }, [reviewContext, currentProjectId, verifiedMatchesContext, currentProjectInVerifiedScope, handleInvalidate]);

  const canReopen = reviewContext !== null && !reviewVisible && currentProjectInVerifiedScope;

  return <>
    {reviewContext && <>
      {canReopen && <button type="button" onClick={onReopenReview}>요청한 쇼츠 검토 다시 열기</button>}
      <RequestedShortsReview
        key={`${reviewContext.sourceProjectId}:${reviewContext.jobId}`}
        context={reviewContext}
        editor={props.editor}
        active={props.active && reviewVisible}
        activationId={reviewActivationId}
        onClose={onCloseReview}
        onEdit={onEdit}
        onInvalidate={handleInvalidate}
        onScopeVerified={handleScopeVerified}
      />
    </>}
  </>;
}
