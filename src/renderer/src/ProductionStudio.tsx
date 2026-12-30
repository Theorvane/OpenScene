import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { LOCAL_CHAT_MODEL_IDS } from '../../shared/agentChat';
import type { ShortsJob } from '../../shared/shortsTypes';
import { useAgentChat } from './AgentChatContext';
import { useLlmModel } from './LlmProviderContext';
import { ShortsReferencePicker } from './ProductionReferences';
import { VideoResultActions, type OpenVideoResult } from './VideoResultActions';
import { ShotStudio } from './ShotStudio';
import { useI18n } from './i18n';
import { Button, Textarea } from '../components/ui';
import type { TimelineEditorController } from './editor/useTimelineEditor';
import './productionStudio.css';

export type ProductionMode = 'shortStudio' | 'shotStudio';
type StudioProps = {
  readonly editor: TimelineEditorController;
  readonly mode: ProductionMode;
  readonly active?: boolean;
  readonly onOpenResult: OpenVideoResult;
  readonly onOpenGenerationSettings: () => void;
};

function ShortsStudio({ editor, onOpenResult, active = true }: StudioProps): ReactElement {
  const { t } = useI18n();
  const { isBusy: chatBusy, pendingApproval, selectedModel, modelReady, localChatRuntime, localChatModel, reasoningEffort } = useAgentChat();
  const { providerConfig } = useLlmModel();
  const modelId = localChatRuntime ? `${LOCAL_CHAT_MODEL_IDS[localChatRuntime]}${localChatModel ? `/${localChatModel.id}` : ''}` : selectedModel.id;
  const projectId = editor.project!.id;
  const videos = (editor.project?.assets ?? []).filter(asset => asset.kind === 'video');
  const [assetId, setAssetId] = useState('');
  const hasTimelineVideo = editor.project?.timeline.tracks.some(track =>
    track.kind === 'video' && track.clips.some(clip => videos.some(video => video.id === clip.assetId))) ?? false;
  const [useTimeline, setUseTimeline] = useState(hasTimelineVideo);
  const timelineSource = useTimeline && hasTimelineVideo;
  const selectedId = videos.find(video => video.id === assetId)?.id ?? videos[0]?.id ?? '';
  const [reference, setReference] = useState('');
  const [referenceAssetId, setReferenceAssetId] = useState('');
  const [referenceUrl, setReferenceUrl] = useState('');
  const sourceVideoRef = useRef<HTMLVideoElement | null>(null);
  const referenceVideoRef = useRef<HTMLVideoElement | null>(null);
  const [count, setCount] = useState(3);
  const [jobs, setJobs] = useState<readonly ShortsJob[]>([]);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const running = jobs.find(job => !job.cleanupComplete && job.errorCode !== 'interrupted');
  const latest = jobs.reduce<ShortsJob | undefined>((newest, job) =>
    !newest || job.createdAt > newest.createdAt ? job : newest, undefined);
  const visibleJob = running ?? (!starting && latest?.error && latest.stage !== 'cancelled' ? latest : undefined);
  const latestResultId = latest?.items.find(item => (item.status === 'ready' || item.status === 'completed') &&
    editor.projects.some(project => project.id === item.resultProjectId))?.resultProjectId;
  useEffect(() => {
    let active = true;
    let interval: ReturnType<typeof setTimeout>;
    const poll = async (): Promise<void> => {
      try {
        const response = await window.videoTool.shortsList({ projectId });
        if (active && response.ok) {
          const projectJobs = response.value.filter(job => job.outputMode === 'edit-tabs' && job.sourceProjectId === projectId);
          const current = projectJobs.find(job => !job.cleanupComplete);
          const detail = current ? await window.videoTool.shortsGet({ jobId: current.id }) : null;
          if (active) setJobs(projectJobs.map(job => detail?.ok && detail.value.id === job.id ? detail.value : job));
        }
      } catch {
        // A subsequent poll can recover the existing job.
      } finally {
        if (active) interval = setTimeout(() => void poll(), 1500);
      }
    };
    void poll();
    return () => { active = false; clearTimeout(interval); };
  }, [projectId]);
  useEffect(() => {
    setPreviewUrl('');
    if (!selectedId || timelineSource) return;
    let active = true;
    void window.videoTool.getAssetPlaybackUrl({ projectId, assetId: selectedId })
      .then(response => { if (active && response.ok) setPreviewUrl(response.value.url); }).catch(() => {});
    return () => { active = false; };
  }, [projectId, selectedId, timelineSource]);

  useEffect(() => {
    setReferenceUrl('');
    if (!referenceAssetId) return;
    let active = true;
    void window.videoTool.getAssetPlaybackUrl({ projectId, assetId: referenceAssetId })
      .then(response => { if (active && response.ok) setReferenceUrl(response.value.url); }).catch(() => {});
    return () => { active = false; };
  }, [projectId, referenceAssetId]);

  useEffect(() => {
    if (active) return;
    sourceVideoRef.current?.pause();
    referenceVideoRef.current?.pause();
  }, [active, previewUrl, referenceUrl]);

  const start = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (starting || running || !selectedId || !modelReady) return;
    setStarting(true);
    setError('');
    try {
      if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
      const response = await window.videoTool.shortsStart({
        projectId, assetId: selectedId, modelId, outputMode: 'edit-tabs',
        ...(timelineSource ? { sourceMode: 'timeline' as const } : {}),
        ...(!localChatRuntime && selectedModel.openAiAuthMode ? { openAiAuthMode: selectedModel.openAiAuthMode } : {}),
        ...(providerConfig.ollamaBaseUrl ? { ollamaBaseUrl: providerConfig.ollamaBaseUrl } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
        requestedCount: count, referenceNotes: reference.trim(),
        ...(referenceAssetId ? { referenceAssetId } : {})
      });
      if (response.ok) setJobs(current => [response.value, ...current.filter(job => job.id !== response.value.id)]);
      else setError(response.error.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setStarting(false);
    }
  };
  const cancel = async (id: string): Promise<void> => {
    try {
      const response = await window.videoTool.shortsCancel({ jobId: id });
      if (!response.ok) setError(response.error.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  return <>
    <div className="production-studio__grid">
      <div className="production-studio__source">
        {timelineSource ? <span>{t('Current edit timeline')}</span> : previewUrl ? <video ref={sourceVideoRef} key={previewUrl} src={previewUrl} controls preload="metadata" /> : <span>{t('Select a source video')}</span>}
      </div>
      <form className="production-studio__form" onSubmit={event => void start(event)}>
        <label>{t('Source video')}<select className="os-ui-input" value={timelineSource ? '' : selectedId} onChange={event => {
          const id = event.target.value;
          setUseTimeline(!id);
          setAssetId(id);
        }}>
          {hasTimelineVideo && <option value="">{t('Current edit timeline')}</option>}
          {videos.length === 0 && <option value="">{t('Select a source video')}</option>}
          {videos.map(asset => <option key={asset.id} value={asset.id}>{asset.displayName}</option>)}
        </select></label>
        <Button type="button" size="sm" disabled={editor.isBusy} onClick={() => {
          void editor.importAssets(['video']).then(assets => {
            if (assets?.[0]) { setAssetId(assets[0].id); setUseTimeline(false); }
          });
        }}>{t('Import video')}</Button>
        <label>{t('Reference video (optional)')}
          <select className="os-ui-input" value={referenceAssetId} onChange={event => setReferenceAssetId(event.target.value)}>
            <option value="">{t('None')}</option>
            {videos.map(asset => <option value={asset.id} key={asset.id}>{asset.displayName}</option>)}
          </select>
        </label>
        <div className="production-studio__cards">
          <Button type="button" size="sm" disabled={editor.isBusy} onClick={() => void editor.importAssets(['video'])}>{t('Import reference video')}</Button>
          <ShortsReferencePicker onPick={setReference} />
        </div>
        {referenceUrl && <>
          <video ref={referenceVideoRef} className="production-studio__reference" src={referenceUrl} controls preload="metadata" />
          {editor.project?.ai?.transcriptionDraft?.sourceAssetId !== referenceAssetId &&
            <p>{t('Add style notes for a reference without a project transcript.')}</p>}
        </>}
        <label>{t('Shorts reference')}
          <Textarea value={reference} maxLength={4000} rows={3} onChange={event => setReference(event.target.value)}
            placeholder={t('Describe the reference hook, pacing, or topics to keep.')} />
        </label>
        <label>{t('Maximum clips')}<select className="os-ui-input" value={count} onChange={event => setCount(Number(event.target.value))}>
          {[1, 2, 3, 4, 5].map(value => <option key={value}>{value}</option>)}
        </select></label>
        {(!modelReady) && <p>{t('Choose a connected model in chat to generate Shorts.')}</p>}
        <Button type="submit" variant="primary" disabled={editor.isBusy || starting || !!running || !selectedId || !modelReady}>{t('Create Shorts')}</Button>
      </form>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="production-studio__results" aria-live="polite">
      {latestResultId && <article className="production-studio__card">
        <strong>{t('Latest short')}</strong>
        <VideoResultActions projectId={latestResultId} onOpen={onOpenResult} disabled={editor.isBusy || chatBusy || !!pendingApproval} />
      </article>}
      {visibleJob && <article>
        <strong>{t(visibleJob.cleanupComplete ? visibleJob.stage : `Shorts: ${visibleJob.stage}`)}</strong>
        {visibleJob === running && visibleJob.stage !== 'cancelling' && <Button size="sm" onClick={() => void cancel(visibleJob.id)}>{t('Cancel')}</Button>}
        {visibleJob.renderProgressPercent !== undefined && <progress max={100} value={visibleJob.renderProgressPercent} />}
        {visibleJob.stage === 'transcribing' && visibleJob.transcription && <progress max={100} value={visibleJob.transcription.progressPercent} />}
        {visibleJob.error && <p role="alert">{t(visibleJob.error)}</p>}
      </article>}
    </div>
  </>;
}

export function ProductionStudio(props: StudioProps): ReactElement {
  const { t } = useI18n();
  const project = props.editor.project;
  return <section className="production-studio" data-mode={props.mode} aria-label={t(props.mode === 'shortStudio' ? 'Create Shorts' : 'Generate video')}>
    <header className="production-studio__heading">
      <h1>{t(props.mode === 'shortStudio' ? 'Create Shorts' : 'Generate video')}</h1>
      {project && <span>{project.name}</span>}
    </header>
    {!project ? <p>{t('Open or create a project to start.')}</p> : props.mode === 'shortStudio'
      ? <ShortsStudio key={project.id} {...props} />
      : <ShotStudio key={project.id} editor={props.editor} onOpenResult={props.onOpenResult} onOpenGenerationSettings={props.onOpenGenerationSettings} />}
  </section>;
}
