import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactElement } from 'react';
import type { ShortsJob } from '../../../shared/shortsTypes';
import { VideoResultsList } from './VideoResultsList';
import { RequestedShortsReview, type RequestedShortsContext } from './RequestedShortsReview';
import { isReviewableSourceShortsJob, shortsJobOwnedProjectIds } from './requestedShortsCard';

type VerifiedReviewScope = {
  readonly sourceProjectId: string;
  readonly jobId: string;
  readonly ownedProjectIds: readonly string[];
};

function sameStringList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export type RequestedShortsWorkflowProps = Omit<ComponentProps<typeof VideoResultsList>, 'onReviewShorts' | 'onJobsObserved'> & {
  readonly reviewContext: RequestedShortsContext | null;
  readonly reviewVisible: boolean;
  readonly reviewActivationId: number;
  readonly onOpenReview: (sourceProjectId: string, jobId: string) => void;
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
  onOpenReview,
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
  }, [handleInvalidate, handleScopeVerified]);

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
    <VideoResultsList
      {...props}
      onReviewShorts={onOpenReview}
      onJobsObserved={handleJobsObserved}
    />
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
