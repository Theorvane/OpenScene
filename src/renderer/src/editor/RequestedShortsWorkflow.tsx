import { useState, type ComponentProps, type ReactElement } from 'react';
import { VideoResultsList } from './VideoResultsList';
import { RequestedShortsReview, type RequestedShortsContext } from './RequestedShortsReview';

/** Lives in the single application sidebar, independent of editor presentation modes. */
export function RequestedShortsWorkflow({ onEdit, ...props }: Omit<ComponentProps<typeof VideoResultsList>, 'onReviewShorts'> & { readonly onEdit: () => void }): ReactElement {
  const [context, setContext] = useState<RequestedShortsContext | null>(null);
  const [visible, setVisible] = useState(false);
  return <>
    <VideoResultsList {...props} onReviewShorts={(sourceProjectId, jobId) => {
      setContext(current => current?.sourceProjectId === sourceProjectId && current.jobId === jobId ? current : { sourceProjectId, jobId });
      setVisible(true);
    }} />
    {context && <>
      {!visible && <button type="button" onClick={() => setVisible(true)}>요청한 쇼츠 검토 다시 열기</button>}
      <RequestedShortsReview key={`${context.sourceProjectId}:${context.jobId}`} context={context} editor={props.editor} active={props.active && visible} onClose={() => setVisible(false)} onEdit={onEdit} />
    </>}
  </>;
}
