import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { AiProjectDocument } from '../../../shared/aiProjectDomain';
import { applyTitleAppearanceToAutomaticCaptions } from '../../../shared/captionStyle';
import { detachVideoAudioOnTimeline } from '../../../shared/detachVideoAudio';
import type { NarrationPlan } from '../../../shared/narrationPlan';
import { addSubtitleFileToTimeline, applySubtitleCues } from '../../../shared/subtitleWorkflow';
import { clipDurationMs, clipTimelineEndMs } from '../../../shared/timelineClipGeometry';
import { isValidClipEffects } from '../../../shared/timelineEffects';
import {
  addTrack,
  addTrackBeside,
  deleteClip,
  moveClip,
  placeClip,
  removeTrack,
  renameTrack,
  splitClip,
  timelineDurationMs,
  trimClipLeft,
  trimClipRight,
  updateClipEffects
} from '../../../shared/timelineLogic';
import { addTitle, removeTitle, titleAt, updateTitle } from '../../../shared/timelineTitleLogic';
import {
  cutNearest,
  removeTransitionAtCut,
  setTransitionAtCut,
  transitionForCut,
  type TimelineCut
} from '../../../shared/timelineTransitionLogic';
import type {
  ClipEffects,
  LocalProjectSnapshot,
  LocalProjectSummary,
  MediaKind,
  TimelineDocument,
  TransitionType
} from '../../../shared/timelineTypes';
import { DEFAULT_CLIP_EFFECTS } from '../../../shared/timelineTypes';
import { applyTranscriptionCues, type TranscriptionDraft } from '../../../shared/transcription';
import { connectVideoClips } from '../../../shared/videoCanvas';
import { applyCanvasBlock } from '../../../shared/videoCanvasBlocks';
import { EMPTY_CANVAS_GRAPH, parseVideoCanvasGraph, type VideoCanvasGraph } from '../../../shared/videoCanvasGraph';
import { applyEditorOperations } from '../../../shared/editorOperations';
import { applyVerifiedGenerationImport } from '../../../shared/reaGenerationImport';
import type { PreparedGenerationImport } from '../../../shared/reaGenerationResults';

export function computeTimelineContentFingerprint(
  project: Pick<LocalProjectSnapshot, 'id' | 'timeline' | 'assets'> | null
): string {
  return project === null ? 'null' : JSON.stringify([project.id, project.timeline, project.assets]);
}
import { errorMessage, type StatusMessage } from '../appTypes';
import { createTimelineHistory, pushTimelineHistory, redoTimelineHistory, undoTimelineHistory, type TimelineHistory } from './editorTimelineHistory';
import { timelineUsesMediaAsset } from '../../../shared/mediaLibraryView';
import { findClipSelection, findFirstCompatibleTrack, insertionStartForTrack, mediaAssetReady, nextTrackName, placeReadyAssetOnTimeline } from './editorTimelineView';
import { metadataProbeFailureMessage } from './mediaLoadFailures';
import { useProjectAssetImports } from './useProjectAssetImports';
import { useTimelinePlayback } from './useTimelinePlayback';
import { recoverTimelineDraft, storeTimelineDraft } from './timelineDraftRecovery';

type TimelineUpdate = (timeline: TimelineDocument) => TimelineDocument | null;

function createOpaqueId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function useTimelineEditor() {
  const [projects, setProjects] = useState<readonly LocalProjectSummary[]>([]);
  const [project, setProjectState] = useState<LocalProjectSnapshot | null>(null);
  const projectRef = useRef<LocalProjectSnapshot | null>(null);
  const savedTimelineBase = useRef<{ projectId: string; timeline: string } | null>(null);
  const projectGenerationRef = useRef(0);
  const projectLoadEpochRef = useRef(0);
  const projectOpenRequestRef = useRef(0);
  const manualSaveRef = useRef<object | null>(null);
  const pendingFirstVideoRef = useRef<string | null>(null);
  // Update request ownership synchronously, including edits batched before render.
  const setProject: typeof setProjectState = useCallback((update) => {
    const next = typeof update === 'function' ? update(projectRef.current) : update;
    const base = savedTimelineBase.current;
    if (next && base?.projectId === next.id && next.timeline !== projectRef.current?.timeline) {
      storeTimelineDraft(next.id, base.timeline, next.timeline);
    }
    if (next !== projectRef.current) projectGenerationRef.current += 1;
    projectRef.current = next;
    setProjectState(next);
  }, []);
  const [newProjectName, setNewProjectName] = useState('Untitled cutdown');
  const [selectedAssetId, setSelectedAssetId] = useState('');
  const [selectedClipId, setSelectedClipId] = useState('');
  // Multi-selection for bulk actions (select all, delete). The single
  // selectedClipId stays the primary selection that drives the Inspector.
  const [selectedClipIds, setSelectedClipIds] = useState<readonly string[]>([]);
  const [timelineHistory, setTimelineHistory] = useState<TimelineHistory | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [hasUnsavedTimeline, setHasUnsavedTimeline] = useState(false);
  const [isSavingTimeline, setIsSavingTimeline] = useState(false);
  const [timelineSaveError, setTimelineSaveError] = useState<string | null>(null);
  const [hasSavedTimelineOnce, setHasSavedTimelineOnce] = useState(false);
  const [metadataProbeFailuresByAssetId, setMetadataProbeFailuresByAssetId] = useState<Readonly<Record<string, string>>>({});
  const [metadataProbeRetryRevisionsByAssetId, setMetadataProbeRetryRevisionsByAssetId] = useState<Readonly<Record<string, number>>>({});
  const [statusMessage, setStatusMessage] = useState<StatusMessage>({ tone: 'neutral', text: 'Create or open a project to start editing locally.' });
  // Monotonic committed content revision for stale project response rejection.
  // Increments ONLY when committed project/timeline/assets content actually changes
  // (never on selection, focus, playhead, uncommitted drag preview, HUD changes, or
  // no-op saveTimeline round-trips returning identical timeline/assets content).
  const contentRevisionRef = useRef<{
    projectId: string | null;
    timeline: TimelineDocument | null;
    assets: LocalProjectSnapshot['assets'] | null;
    fingerprint: string;
    revision: number;
  }>({
    projectId: null,
    timeline: null,
    assets: null,
    fingerprint: 'null',
    revision: 0
  });

  const nextProjectId = project?.id ?? null;
  const nextTimeline = project?.timeline ?? null;
  const nextAssets = project?.assets ?? null;
  if (
    contentRevisionRef.current.projectId !== nextProjectId ||
    contentRevisionRef.current.timeline !== nextTimeline ||
    contentRevisionRef.current.assets !== nextAssets
  ) {
    const nextFingerprint = computeTimelineContentFingerprint(project);
    if (nextFingerprint !== contentRevisionRef.current.fingerprint) {
      contentRevisionRef.current.revision += 1;
      contentRevisionRef.current.fingerprint = nextFingerprint;
    }
    contentRevisionRef.current.projectId = nextProjectId;
    contentRevisionRef.current.timeline = nextTimeline;
    contentRevisionRef.current.assets = nextAssets;
  }
  const contentRevision = contentRevisionRef.current.revision;
  const contentFingerprint = contentRevisionRef.current.fingerprint;
  const selectedAsset = useMemo(
    () => project?.assets.find((asset) => asset.id === selectedAssetId) ?? null,
    [project, selectedAssetId]
  );
  const selectedClip = useMemo(
    () => project === null || selectedClipId.length === 0 ? null : findClipSelection(project.timeline, project.assets, selectedClipId),
    [project, selectedClipId]
  );
  const playback = useTimelinePlayback(project);

  const setLoadedProject = useCallback((snapshot: LocalProjectSnapshot | null) => {
    projectLoadEpochRef.current += 1;
    pendingFirstVideoRef.current = null;
    manualSaveRef.current = null;
    setIsSavingTimeline(false);
    const recovered = snapshot === null ? null : recoverTimelineDraft(snapshot);
    savedTimelineBase.current = snapshot === null ? null : { projectId: snapshot.id, timeline: JSON.stringify(snapshot.timeline) };
    const loaded = snapshot === null || recovered === null ? snapshot : { ...snapshot, timeline: recovered };
    setProject(loaded);
    setHasUnsavedTimeline(recovered !== null);
    setSelectedClipIds([]);
    setTimelineHistory(loaded === null ? null : createTimelineHistory(loaded.timeline));
    setTimelineSaveError(null);
    setHasSavedTimelineOnce(false);
    playback.resetPlayback(loaded);
  }, [playback]);

  const refreshProjects = useCallback(async () => {
    try {
      const response = await window.videoTool.listProjects();
      if (response.ok) {
        setProjects(response.value);
        return;
      }
      setStatusMessage({ tone: 'danger', text: errorMessage(response.error) });
    } catch (error: unknown) {
      setStatusMessage({ tone: 'danger', text: error instanceof Error ? error.message : 'Projects could not be listed.' });
    }
  }, []);

  useEffect(() => {
    void refreshProjects();
  }, [refreshProjects]);

  useEffect(() => {
    setMetadataProbeFailuresByAssetId({});
    setMetadataProbeRetryRevisionsByAssetId({});
  }, [project?.id]);

  const clearMetadataProbeFailure = useCallback((assetId: string) => {
    setMetadataProbeFailuresByAssetId((current) => {
      if (current[assetId] === undefined) return current;
      const next = { ...current };
      delete next[assetId];
      return next;
    });
  }, []);

  const reportMetadataProbeFailure = useCallback((assetId: string) => {
    setMetadataProbeFailuresByAssetId((current) => ({ ...current, [assetId]: metadataProbeFailureMessage() }));
  }, []);

  const retryAssetMetadataProbe = useCallback((assetId: string) => {
    clearMetadataProbeFailure(assetId);
    setMetadataProbeRetryRevisionsByAssetId((current) => ({ ...current, [assetId]: (current[assetId] ?? 0) + 1 }));
  }, [clearMetadataProbeFailure]);

  const invokeWhileBusy = useCallback(async <T,>(invoke: () => Promise<T>, failureMessage: string): Promise<T | null> => {
    setIsBusy(true);
    try {
      return await invoke();
    } catch (error: unknown) {
      setStatusMessage({ tone: 'danger', text: error instanceof Error ? error.message : failureMessage });
      return null;
    } finally {
      setIsBusy(false);
    }
  }, []);

  const openProject = useCallback(async (projectId: string, guard?: { readonly isCurrent: () => boolean }): Promise<boolean> => {
    const request = ++projectOpenRequestRef.current;
    const generation = projectGenerationRef.current;
    const epoch = projectLoadEpochRef.current;
    const current = (): boolean => guard === undefined || (request === projectOpenRequestRef.current &&
      generation === projectGenerationRef.current && epoch === projectLoadEpochRef.current && guard.isCurrent());
    // Requested-shorts navigation must not install a reply over another project,
    // request or local edit. Existing callers keep their established behavior.
    const guardedOpen = async () => {
      setIsBusy(true);
      try { return await window.videoTool.openProject({ projectId }); }
      catch { if (current()) setStatusMessage({ tone: 'danger', text: 'The project could not be opened.' }); return null; }
      finally { if (request === projectOpenRequestRef.current) setIsBusy(false); }
    };
    const response = guard === undefined
      ? await invokeWhileBusy(() => window.videoTool.openProject({ projectId }), 'The project could not be opened.')
      : await guardedOpen();
    if (!current()) return false;
    if (response === null) return false;
    if (response.ok) {
      setLoadedProject(response.value);
      setSelectedAssetId(response.value.assets[0]?.id ?? '');
      setSelectedClipId('');
      setStatusMessage({ tone: 'neutral', text: '' });
      return true;
    }
    setStatusMessage({ tone: 'danger', text: errorMessage(response.error) });
    return false;
  }, [invokeWhileBusy, setLoadedProject]);

  // Capture before any prerequisite IPC (for example refreshing the project
  // inventory). A late refresh must not bless a newer dirty revision as safe.
  const prepareProjectNavigation = useCallback(() => {
    const generation = projectGenerationRef.current;
    const epoch = projectLoadEpochRef.current;
    const request = projectOpenRequestRef.current;
    const ownsState = (): boolean => generation === projectGenerationRef.current && epoch === projectLoadEpochRef.current;
    const isCurrent = (): boolean => ownsState() && request === projectOpenRequestRef.current;
    return {
      isCurrent,
      openProject: (projectId: string, isActive: () => boolean): Promise<boolean> => {
        if (!isCurrent() || !isActive()) return Promise.resolve(false);
        return openProject(projectId, { isCurrent: () => ownsState() && isActive() });
      }
    };
  }, [openProject]);

  const createProjectForImport = useCallback(async (name = newProjectName): Promise<LocalProjectSnapshot | null> => {
    const response = await invokeWhileBusy(() => window.videoTool.createProject({ name }), 'The project could not be created.');
    if (response === null) return null;
    if (response.ok) {
      if (response.value.cancelled) {
        return null;
      }
      const project = response.value.project;
      setLoadedProject(project);
      setSelectedAssetId('');
      setSelectedClipId('');
      await refreshProjects();
      setStatusMessage({ tone: 'success', text: `Created ${project.name} in its own folder.` });
      return project;
    }
    setStatusMessage({ tone: 'danger', text: errorMessage(response.error) });
    return null;
  }, [invokeWhileBusy, newProjectName, refreshProjects, setLoadedProject]);

  const createProject = useCallback(async (name?: string): Promise<boolean> => (await createProjectForImport(name)) !== null, [createProjectForImport]);

  const openProjectFolder = useCallback(async (projectType: import('../../../shared/projectTypes').ProjectType = 'editing'): Promise<boolean> => {
    const response = await invokeWhileBusy(() => window.videoTool.openProjectFolder({ projectType }), 'The project folder could not be opened.');
    if (response === null) return false;
    if (response.ok) {
      if (response.value.cancelled) {
        return false;
      }
      const project = response.value.project;
      setLoadedProject(project);
      setSelectedAssetId(project.assets[0]?.id ?? '');
      setSelectedClipId('');
      await refreshProjects();
      setStatusMessage(response.value.created
        ? { tone: 'success', text: `Created ${project.name} in the selected folder.` }
        : { tone: 'neutral', text: '' });
      return true;
    }
    setStatusMessage({ tone: 'danger', text: errorMessage(response.error) });
    return false;
  }, [invokeWhileBusy, refreshProjects, setLoadedProject]);

  const deleteCurrentProject = useCallback(async () => {
    if (project === null) return false;
    const response = await invokeWhileBusy(() => window.videoTool.deleteProject({ projectId: project.id }), 'The project could not be deleted.');
    if (response === null) return false;
    if (response.ok && response.value.deleted) {
      setLoadedProject(null);
      setSelectedAssetId('');
      setSelectedClipId('');
      setHasUnsavedTimeline(false);
      await refreshProjects();
      setStatusMessage({ tone: 'warning', text: 'Project deleted locally.' });
      return true;
    }
    setStatusMessage({ tone: 'danger', text: response.ok ? 'The project could not be deleted.' : errorMessage(response.error) });
    return false;
  }, [invokeWhileBusy, project, refreshProjects, setLoadedProject]);

  const closeProject = useCallback(() => { setLoadedProject(null); setSelectedAssetId(''); setSelectedClipId(''); setHasUnsavedTimeline(false); }, [setLoadedProject]);

  const setProjectFromExternalImport: typeof setProject = useCallback((next) => {
    setProject(next);
  }, []);
  const queueFirstImportedVideo = useCallback((projectId: string, assetId: string) => {
    const current = projectRef.current;
    if (current?.id !== projectId || current.projectType === 'generation' ||
        current.assets.some((asset) => asset.kind === 'video') ||
        current.timeline.tracks.some((track) => track.clips.length > 0)) return;
    pendingFirstVideoRef.current = assetId;
  }, []);
  const { importAssets, importRecordingResult, mergeAssetsIntoProject } = useProjectAssetImports({
    project, createProjectForImport, onVideoImported: queueFirstImportedVideo, setIsBusy,
    setProject: setProjectFromExternalImport, setSelectedAssetId, setStatusMessage
  });

  const replaceTimeline = useCallback((update: TimelineUpdate, successText: string, rejectionText?: string, importedAssets?: LocalProjectSnapshot['assets']): TimelineDocument | null => {
    if (project === null) return null;
    const timeline = update(project.timeline);
    if (timeline === null) {
      // The generic message is right for clip edits, where the rule broken is
      // rarely one the user was thinking about. Track edits get to say why.
      setStatusMessage({
        tone: 'warning',
        text: rejectionText ?? 'Timeline edit was rejected because it would break track or clip rules.'
      });
      return null;
    }
    const nextProject = { ...project, timeline, assets: importedAssets ?? project.assets };
    const nextFingerprint = computeTimelineContentFingerprint(nextProject);
    const changed = nextFingerprint !== computeTimelineContentFingerprint(project);
    setProject(nextProject);
    setTimelineHistory((current) => current === null ? createTimelineHistory(timeline) : pushTimelineHistory(current, timeline));
    playback.clampToTimeline(timeline);
    setHasUnsavedTimeline(true);
    setTimelineSaveError(null);
    setStatusMessage({ tone: 'neutral', text: successText });
    return timeline;
  }, [playback, project]);

  /*
    Transitions.

    Addressed by the playhead, like a title and for a sharper reason: a
    transition lives *between* two clips, and there is nothing between two clips
    to select. Park the playhead near a cut and the controls apply to that cut.
  */
  const cutAtPlayhead = useMemo<TimelineCut | null>(
    () => (project === null ? null : cutNearest(project.timeline, playback.playheadMs)),
    [playback.playheadMs, project]
  );

  const transitionAtPlayhead = useMemo(
    () => (project === null || cutAtPlayhead === null ? null : transitionForCut(project.timeline, cutAtPlayhead)),
    [cutAtPlayhead, project]
  );

  const setTransitionAtPlayhead = useCallback(
    (type: TransitionType, durationMs?: number) => {
      if (cutAtPlayhead === null) return;
      replaceTimeline(
        (timeline) =>
          setTransitionAtCut(timeline, cutAtPlayhead, durationMs === undefined ? { type } : { type, durationMs }),
        'Set the transition.',
        'A transition has to fit inside both of the clips it joins.'
      );
    },
    [cutAtPlayhead, replaceTimeline]
  );

  const removeTransitionAtPlayhead = useCallback(() => {
    if (cutAtPlayhead === null) return;
    replaceTimeline((timeline) => removeTransitionAtCut(timeline, cutAtPlayhead), 'Removed the transition.');
  }, [cutAtPlayhead, replaceTimeline]);

  /*
    Titles.

    They are not clips, so they do not go through the placement rules — a title
    overlaps whatever it likes, which is the point of a caption. What they do
    share is the undo history and the "rejected, and here is why" path, because
    a rule that refuses silently is the thing this editor keeps being caught by.
  */
  const addTitleAtPlayhead = useCallback((text?: string) => {
    const id = createOpaqueId('title');
    const result = replaceTimeline(
      (timeline) => addTitle(timeline, { id, atMs: playback.playheadMs, ...(text === undefined ? {} : { text }) }),
      'Added a title.'
    );
    return result === null ? null : id;
  }, [playback.playheadMs, replaceTimeline]);

  const editTitle = useCallback(
    (id: string, changes: Parameters<typeof updateTitle>[2]) => {
      replaceTimeline(
        (timeline) => updateTitle(timeline, id, changes),
        'Updated the title.',
        'That change would leave the title with nothing to draw.'
      );
    },
    [replaceTimeline]
  );

  const deleteTitle = useCallback(
    (id: string) => {
      replaceTimeline((timeline) => removeTitle(timeline, id), 'Removed the title.');
    },
    [replaceTimeline]
  );

  const applyTitleStyleToAutomaticCaptions = useCallback(
    (sourceTitleId: string) => {
      replaceTimeline(
        (timeline) => applyTitleAppearanceToAutomaticCaptions(timeline, sourceTitleId),
        'Applied the title appearance to every automatic caption.',
        'There are no automatic captions to style.'
      );
    },
    [replaceTimeline]
  );

  const applyNarrationSubtitles = useCallback((plan: NarrationPlan): boolean => {
    if (project === null) return false;
    try {
      return replaceTimeline(() => applySubtitleCues(project.timeline, plan), `Applied ${plan.cues.length} reviewed subtitle cue(s).`) !== null;
    } catch {
      return false;
    }
  }, [project, replaceTimeline]);

  const applyTranscriptionSubtitles = useCallback((draft: TranscriptionDraft): boolean => {
    if (project === null) return false;
    try {
      return replaceTimeline(() => applyTranscriptionCues(project.timeline, draft), `Applied ${draft.cues.length} reviewed transcript cue(s).`) !== null;
    } catch {
      return false;
    }
  }, [project, replaceTimeline]);

  const placeSubtitleFile = useCallback(async (fileId: string): Promise<boolean> => {
    if (!project || project !== projectRef.current) return false;
    const response = await invokeWhileBusy(
      () => window.videoTool.readProjectSubtitle(project.id, fileId),
      'Could not read the SRT timestamps or text.'
    );
    if (!response || project !== projectRef.current) return false;
    if (!response.ok) {
      setStatusMessage({ tone: 'danger', text: errorMessage(response.error) });
      return false;
    }
    return replaceTimeline(timeline => addSubtitleFileToTimeline(timeline, fileId, response.value),
      'Added subtitle file to the timeline.') !== null;
  }, [invokeWhileBusy, project, replaceTimeline]);

  /** The title under the playhead, which is the one an inspector should be showing. */
  const titleAtPlayhead = useMemo(
    () => (project === null ? null : titleAt(project.timeline, playback.playheadMs)),
    [playback.playheadMs, project]
  );

  const placeSelectedAsset = useCallback(() => {
    if (project === null || selectedAsset === null || !mediaAssetReady(selectedAsset)) return;
    const track = findFirstCompatibleTrack(project.timeline, selectedAsset.kind);
    if (track === null) return;
    const placement = placeReadyAssetOnTimeline(project.timeline, selectedAsset, track.id, createOpaqueId('clip'), insertionStartForTrack(track));
    if (placement === null) return;
    const timeline = replaceTimeline(() => placement.timeline, `Placed ${selectedAsset.displayName} on ${track.name}.`);
    if (timeline === null) return;
    playback.setPlayheadMs(placement.playheadMs, timeline);
    setSelectedClipId(placement.clip.id);
    setSelectedClipIds([placement.clip.id]);
  }, [playback, project, replaceTimeline, selectedAsset]);

  const placeAssetOnTimeline = useCallback((assetId: string): boolean => {
    if (project === null) return false;
    const asset = project.assets.find((candidate) => candidate.id === assetId);
    if (asset === undefined || !mediaAssetReady(asset)) return false;
    const track = findFirstCompatibleTrack(project.timeline, asset.kind);
    if (track === null) return false;
    const placement = placeReadyAssetOnTimeline(project.timeline, asset, track.id, createOpaqueId('clip'), insertionStartForTrack(track));
    if (placement === null) return false;
    const timeline = replaceTimeline(() => placement.timeline, `Placed ${asset.displayName} on ${track.name}.`);
    if (timeline === null) return false;
    playback.setPlayheadMs(placement.playheadMs, timeline);
    setSelectedAssetId(asset.id);
    setSelectedClipId(placement.clip.id);
    setSelectedClipIds([placement.clip.id]);
    return true;
  }, [playback, project, replaceTimeline]);

  useEffect(() => {
    const assetId = pendingFirstVideoRef.current;
    if (assetId === null || project === null || project !== projectRef.current) return;
    const asset = project.assets.find((candidate) => candidate.id === assetId);
    if (asset === undefined || project.timeline.tracks.some((track) => track.clips.length > 0)) {
      pendingFirstVideoRef.current = null;
      return;
    }
    if (!mediaAssetReady(asset)) return;
    pendingFirstVideoRef.current = null;
    placeAssetOnTimeline(assetId);
  }, [placeAssetOnTimeline, project]);

  const placeAssetOnTrack = useCallback((assetId: string, trackId: string, timelineStartMs: number) => {
    if (project === null) return;
    const asset = project.assets.find((candidate) => candidate.id === assetId) ?? null;
    if (asset === null) return;
    const placement = placeReadyAssetOnTimeline(project.timeline, asset, trackId, createOpaqueId('clip'), timelineStartMs);
    if (placement === null) return;
    const timeline = replaceTimeline(() => placement.timeline, `Placed ${asset.displayName} on the timeline.`);
    if (timeline === null) return;
    playback.setPlayheadMs(placement.playheadMs, timeline);
    setSelectedAssetId(asset.id);
    setSelectedClipId(placement.clip.id);
    setSelectedClipIds([placement.clip.id]);
  }, [playback, project, replaceTimeline]);

  const addTimelineTrack = useCallback((kind: MediaKind) => {
    replaceTimeline((timeline) => addTrack(timeline, { id: createOpaqueId(`${kind}-track`), kind, name: nextTrackName(timeline, kind) }), `Added a ${kind} track.`);
  }, [replaceTimeline]);

  const removeTimelineTrack = useCallback((trackId: string) => {
    replaceTimeline(
      (timeline) => removeTrack(timeline, trackId),
      'Removed the track.',
      // The model refuses to remove the last track of a kind; say why rather
      // than letting the click look like it did nothing.
      'A project needs at least one video and one audio track.'
    );
  }, [replaceTimeline]);

  const renameTimelineTrack = useCallback((trackId: string, name: string) => {
    replaceTimeline((timeline) => renameTrack(timeline, trackId, name), 'Renamed the track.', 'That track name is not valid.');
  }, [replaceTimeline]);

  /** Inserts a same-kind track above or below an existing one. */
  const insertTimelineTrack = useCallback((trackId: string, position: 'above' | 'below') => {
    replaceTimeline((timeline) => {
      const kind = timeline.tracks.find((track) => track.id === trackId)?.kind;
      if (kind === undefined) return null;
      return addTrackBeside(
        timeline,
        { trackId, position },
        { id: createOpaqueId(`${kind}-track`), kind, name: nextTrackName(timeline, kind) }
      );
    }, 'Added a track.', 'The track could not be added.');
  }, [replaceTimeline]);

  const selectClip = useCallback((clipId: string) => {
    setSelectedClipId(clipId);
    setSelectedClipIds(clipId.length === 0 ? [] : [clipId]);
  }, []);

  const selectAllClips = useCallback(() => {
    if (project === null) return;
    const clipIds = project.timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id));
    setSelectedClipIds(clipIds);
    // The Inspector needs one clip; keep the current one when it is still there.
    setSelectedClipId((current) => (clipIds.includes(current) ? current : clipIds[0] ?? ''));
    setStatusMessage({
      tone: 'neutral',
      text: clipIds.length === 0 ? 'No clips on the timeline to select.' : `Selected ${clipIds.length} clips.`
    });
  }, [project]);

  const clearSelection = useCallback(() => {
    selectClip('');
  }, [selectClip]);

  const stepPlayhead = useCallback((deltaMs: number) => {
    playback.setPlayheadMs(Math.max(0, playback.playheadMs + deltaMs), project?.timeline);
  }, [playback, project]);

  const goToTimelineStart = useCallback(() => {
    playback.setPlayheadMs(0, project?.timeline);
  }, [playback, project]);

  const goToTimelineEnd = useCallback(() => {
    if (project === null) return;
    playback.setPlayheadMs(timelineDurationMs(project.timeline), project.timeline);
  }, [playback, project]);

  const deleteSelectedClip = useCallback(() => {
    const clipIds = selectedClipIds.length > 0 ? selectedClipIds : selectedClip === null ? [] : [selectedClip.clip.id];
    if (clipIds.length === 0) return;
    replaceTimeline(
      (timeline) => clipIds.reduce<TimelineDocument | null>((next, clipId) => next === null ? null : deleteClip(next, clipId), timeline),
      clipIds.length === 1 ? 'Deleted selected clip.' : `Deleted ${clipIds.length} clips.`
    );
    setSelectedClipId('');
    setSelectedClipIds([]);
  }, [replaceTimeline, selectedClip, selectedClipIds]);

  const moveSelectedClip = useCallback((deltaMs: number) => {
    if (selectedClip === null) return;
    const startMs = Math.max(0, selectedClip.clip.timelineStartMs + deltaMs);
    replaceTimeline((timeline) => moveClip(timeline, { clipId: selectedClip.clip.id, targetTrackId: selectedClip.track.id, timelineStartMs: startMs }), 'Moved selected clip.');
  }, [replaceTimeline, selectedClip]);

  const moveClipToTrack = useCallback((clipId: string, trackId: string, timelineStartMs: number) => {
    replaceTimeline((timeline) => moveClip(timeline, { clipId, targetTrackId: trackId, timelineStartMs: Math.max(0, timelineStartMs) }), 'Moved selected clip.');
    setSelectedClipId(clipId);
  }, [replaceTimeline]);

  const trimSelectedClip = useCallback((edge: 'left' | 'right', deltaMs: number) => {
    if (selectedClip === null) return;
    replaceTimeline((timeline) => edge === 'left'
      ? trimClipLeft(timeline, { clipId: selectedClip.clip.id, timelineStartMs: selectedClip.clip.timelineStartMs + deltaMs })
      : trimClipRight(timeline, { clipId: selectedClip.clip.id, timelineEndMs: clipTimelineEndMs(selectedClip.clip) + deltaMs }), 'Trimmed selected clip.');
  }, [replaceTimeline, selectedClip]);

  const trimClipTo = useCallback((clipId: string, edge: 'left' | 'right', timelineMs: number) => {
    replaceTimeline((timeline) => edge === 'left'
      ? trimClipLeft(timeline, { clipId, timelineStartMs: timelineMs })
      : trimClipRight(timeline, { clipId, timelineEndMs: timelineMs }), 'Trimmed selected clip.');
    setSelectedClipId(clipId);
  }, [replaceTimeline]);

  const splitSelectedClip = useCallback(() => {
    if (selectedClip === null) return;
    const midpointMs = selectedClip.clip.timelineStartMs + Math.round(clipDurationMs(selectedClip.clip) / 2);
    replaceTimeline((timeline) => splitClip(timeline, { clipId: selectedClip.clip.id, atMs: midpointMs, rightClipId: createOpaqueId('clip') }), 'Split selected clip at its midpoint.');
  }, [replaceTimeline, selectedClip]);

  const splitAtPlayhead = useCallback(() => {
    if (selectedClip === null) return;
    replaceTimeline((timeline) => splitClip(timeline, { clipId: selectedClip.clip.id, atMs: playback.playheadMs, rightClipId: createOpaqueId('clip') }), 'Split selected clip at the playhead.');
  }, [playback.playheadMs, replaceTimeline, selectedClip]);

  const splitClipAt = useCallback((clipId: string, atMs: number) => {
    replaceTimeline((timeline) => splitClip(timeline, { clipId, atMs, rightClipId: createOpaqueId('clip') }), 'Split clip with the razor tool.');
  }, [replaceTimeline]);

  const duplicateSelectedClip = useCallback(() => {
    if (selectedClip === null) return;
    const source = selectedClip.clip;
    const duplicatedStartMs = clipTimelineEndMs(source);
    const timeline = replaceTimeline(
      (current) => placeClip(current, {
        trackId: selectedClip.track.id,
        clip: { ...source, id: createOpaqueId('clip'), timelineStartMs: duplicatedStartMs }
      }),
      'Duplicated the selected clip after itself.'
    );
    if (timeline === null) return;
  }, [replaceTimeline, selectedClip]);

  const updateSelectedClipEffects = useCallback((effects: Partial<ClipEffects>) => {
    if (selectedClip === null) return;
    /*
      Two ways this can be refused, and the generic message fits only one.

      Until speed, an effect could only be out of range. Speed changes how much
      room the clip takes, so slowing one down can also be refused for running
      into its neighbour — and the shared rule returns `null` either way. If the
      values themselves are fine, the refusal was about where the clip lands.
    */
    const next: ClipEffects = { ...DEFAULT_CLIP_EFFECTS, ...selectedClip.clip.effects, ...effects };
    replaceTimeline(
      (timeline) => updateClipEffects(timeline, { clipId: selectedClip.clip.id, effects }),
      'Updated selected clip effects.',
      isValidClipEffects(next)
        ? 'A slower clip needs more room — move the next clip along first.'
        : undefined
    );
  }, [replaceTimeline, selectedClip]);

  const detachSelectedClipAudio = useCallback(async (): Promise<void> => {
    const sourceProject = projectRef.current;
    const sourceSelection = selectedClip;
    if (sourceProject === null || sourceSelection?.asset?.kind !== 'video') return;

    setStatusMessage({ tone: 'neutral', text: 'Extracting the selected video audio with FFmpeg…' });
    const response = await invokeWhileBusy(() => window.videoTool.detachVideoAudio({
      projectId: sourceProject.id,
      assetId: sourceSelection.asset!.id
    }), 'The video audio extraction request failed.');
    if (response === null) return;
    if (!response.ok) {
      setStatusMessage({ tone: 'danger', text: errorMessage(response.error) });
      return;
    }

    const current = projectRef.current;
    if (current === null || current.id !== sourceProject.id) {
      setStatusMessage({
        tone: 'warning',
        text: 'Audio was extracted into the project library, but the project changed before it could be placed.'
      });
      return;
    }
    const transaction = detachVideoAudioOnTimeline(current.timeline, {
      sourceClipId: sourceSelection.clip.id,
      audioAsset: response.value.asset,
      audioClipId: createOpaqueId('detached-audio'),
      fallbackAudioTrackId: createOpaqueId('audio-track'),
      fallbackAudioTrackName: nextTrackName(current.timeline, 'audio')
    });
    const assets = current.assets.some((asset) => asset.id === response.value.asset.id)
      ? current.assets
      : [...current.assets, response.value.asset];
    if (transaction === null) {
      setProject({ ...current, assets });
      setSelectedAssetId(response.value.asset.id);
      setStatusMessage({
        tone: 'warning',
        text: 'Audio was extracted into the project library, but its synchronized timeline placement was rejected.'
      });
      return;
    }

    const nextProject = { ...current, assets, timeline: transaction.timeline };
    setProject(nextProject);
    setTimelineHistory((history) => history === null
      ? createTimelineHistory(transaction.timeline)
      : pushTimelineHistory(history, transaction.timeline));
    playback.clampToTimeline(transaction.timeline);
    setSelectedAssetId(response.value.asset.id);
    setSelectedClipId(transaction.audioClip.id);
    setSelectedClipIds([transaction.audioClip.id]);
    setHasUnsavedTimeline(true);
    setStatusMessage({
      tone: 'success',
      text: `Detached audio to ${transaction.audioTrackId}. The source video clip is muted to prevent duplicate sound.`
    });
  }, [invokeWhileBusy, playback, selectedClip]);

  const undoTimeline = useCallback(() => {
    if (timelineHistory === null) return;
    const next = undoTimelineHistory(timelineHistory);
    if (next === null) return;
    const currentProject = projectRef.current;
    const nextProject = currentProject === null ? null : { ...currentProject, timeline: next.present };
    const nextFingerprint = nextProject === null ? null : computeTimelineContentFingerprint(nextProject);
    const changed = currentProject !== null && nextFingerprint !== null
      && nextFingerprint !== computeTimelineContentFingerprint(currentProject);
    setTimelineHistory(next);
    setProject((current) => current === null ? current : { ...current, timeline: next.present });
    playback.clampToTimeline(next.present);
    setHasUnsavedTimeline(true);
    setStatusMessage({ tone: 'neutral', text: 'Undid timeline edit.' });
  }, [playback, timelineHistory]);

  const redoTimeline = useCallback(() => {
    if (timelineHistory === null) return;
    const next = redoTimelineHistory(timelineHistory);
    if (next === null) return;
    const currentProject = projectRef.current;
    const nextProject = currentProject === null ? null : { ...currentProject, timeline: next.present };
    const nextFingerprint = nextProject === null ? null : computeTimelineContentFingerprint(nextProject);
    const changed = currentProject !== null && nextFingerprint !== null
      && nextFingerprint !== computeTimelineContentFingerprint(currentProject);
    setTimelineHistory(next);
    setProject((current) => current === null ? current : { ...current, timeline: next.present });
    playback.clampToTimeline(next.present);
    setHasUnsavedTimeline(true);
    setStatusMessage({ tone: 'neutral', text: 'Redid timeline edit.' });
  }, [playback, timelineHistory]);

  const updateAssetMetadata = useCallback(async (assetId: string, metadata: { readonly durationMs: number; readonly width?: number; readonly height?: number }): Promise<boolean> => {
    if (project === null) return false;
    const response = await window.videoTool.updateAssetMetadata({ projectId: project.id, assetId, ...metadata });
    if (response.ok) {
      setProject((current) => current === null ? current : { ...current, assets: current.assets.map((asset) => asset.id === response.value.id ? response.value : asset) });
      clearMetadataProbeFailure(assetId);
      return true;
    }
    setStatusMessage({ tone: 'danger', text: errorMessage(response.error) });
    return false;
  }, [clearMetadataProbeFailure, project]);

  // Speech adds an asset only: never reload a saved timeline over the local draft.
  useEffect(() => window.videoTool.onSpeechSaved?.((projectId, asset) => {
    mergeAssetsIntoProject(projectId, [asset]);
    void refreshProjects();
  }), [mergeAssetsIntoProject, refreshProjects]);

  // Agent writes join the same history and playback session as manual/canvas edits.
  useEffect(() => {
    const openProjectId = project?.id;
    let requestRevision = 0;
    let live = true;
    const unsubscribe = window.videoTool.onProjectTimelineChanged((changedProjectId) => {
      if (openProjectId === undefined || changedProjectId !== openProjectId) {
        void refreshProjects();
        return;
      }
      const epoch = projectLoadEpochRef.current;
      const generation = projectGenerationRef.current;
      const request = ++requestRevision;
      void (async () => {
        try {
          const response = await window.videoTool.openProject({ projectId: openProjectId });
          if (!live || request !== requestRevision || projectRef.current?.id !== openProjectId || epoch !== projectLoadEpochRef.current) return;
          if (generation !== projectGenerationRef.current) {
            setStatusMessage({ tone: 'warning', text: 'The agent saved an update, but newer local edits are open. Review the saved project before replacing this draft.' });
            return;
          }
          if (!response.ok) { setStatusMessage({ tone: 'danger', text: errorMessage(response.error) }); return; }
          const snapshot = response.value;
          if (snapshot.id !== openProjectId) return;
          const base = JSON.stringify(snapshot.timeline);
          savedTimelineBase.current = { projectId: snapshot.id, timeline: base };
          storeTimelineDraft(snapshot.id, base, snapshot.timeline);
          setProject(snapshot);
          setTimelineHistory(current => current === null ? createTimelineHistory(snapshot.timeline) : pushTimelineHistory(current, snapshot.timeline));
          playback.clampToTimeline(snapshot.timeline);
          setHasUnsavedTimeline(false);
          setHasSavedTimelineOnce(true);
          setStatusMessage({ tone: 'success', text: 'Agent edits applied to the open timeline. Use Undo to restore the previous edit.' });
        } catch {
          if (live && request === requestRevision && projectRef.current?.id === openProjectId) setStatusMessage({ tone: 'danger', text: 'The saved agent edit could not be refreshed.' });
        }
      })();
    });
    return () => { live = false; unsubscribe(); };
  }, [playback.clampToTimeline, project?.id, refreshProjects, setProject]);

  const renameProject = useCallback(async (name: string): Promise<boolean> => {
    if (project === null) return false;
    const response = await window.videoTool.renameProject({ projectId: project.id, name });
    if (!response.ok) {
      setStatusMessage({ tone: 'danger', text: errorMessage(response.error) });
      return false;
    }
    // Only the label changes; the timeline and history in memory stay as they are.
    setProject((current) => current === null ? current : { ...current, name: response.value.name, updatedAt: response.value.updatedAt });
    await refreshProjects();
    setStatusMessage({ tone: 'success', text: `Renamed to ${response.value.name}.` });
    return true;
  }, [project, refreshProjects]);

  const saveTimeline = useCallback(async (): Promise<boolean> => {
    const submitted = projectRef.current;
    if (submitted === null || manualSaveRef.current !== null) return false;
    const request = {};
    const epoch = projectLoadEpochRef.current;
    const generation = projectGenerationRef.current;
    const ownsRequest = () => manualSaveRef.current === request
      && projectLoadEpochRef.current === epoch && projectRef.current?.id === submitted.id;
    const matchesSubmission = () => ownsRequest() && projectGenerationRef.current === generation;
    manualSaveRef.current = request;
    setIsSavingTimeline(true);
    setTimelineSaveError(null);
    try {
      const response = await window.videoTool.saveTimeline({ projectId: submitted.id, timeline: submitted.timeline });
      if (response.ok && ownsRequest()) {
        const base = JSON.stringify(response.value.timeline);
        savedTimelineBase.current = { projectId: submitted.id, timeline: base };
        storeTimelineDraft(submitted.id, base, matchesSubmission() ? response.value.timeline : projectRef.current!.timeline);
      }
      // A successful write of an older snapshot does not make the live editor
      // safe to navigate away from. Keep edits, undo history and playback intact.
      if (!matchesSubmission()) return false;
      if (response.ok) {
        if (computeTimelineContentFingerprint(response.value) !== computeTimelineContentFingerprint(submitted)) {
        }
        setProject(response.value);
        setHasUnsavedTimeline(false);
        setTimelineSaveError(null);
        setHasSavedTimelineOnce(true);
        setStatusMessage({ tone: 'success', text: 'Timeline saved locally.' });
        return true;
      }
      const message = errorMessage(response.error);
      setTimelineSaveError(message);
      setStatusMessage({ tone: 'danger', text: message });
      return false;
    } catch (error: unknown) {
      if (matchesSubmission()) {
        const message = error instanceof Error ? error.message : 'The timeline could not be saved.';
        setTimelineSaveError(message);
        setStatusMessage({ tone: 'danger', text: message });
      }
      return false;
    } finally {
      if (ownsRequest()) {
        manualSaveRef.current = null;
        setIsSavingTimeline(false);
      }
    }
  }, [setProject]);

  const removeAsset = useCallback(async (assetId: string): Promise<void> => {
    const source = projectRef.current;
    if (source === null || timelineUsesMediaAsset(source.timeline, assetId)) return;
    if (hasUnsavedTimeline && !await saveTimeline()) return;
    if (projectRef.current?.id !== source.id) return;
    const response = await invokeWhileBusy(
      () => window.videoTool.removeProjectAsset({ projectId: source.id, assetId }),
      'The file could not be removed from the project.'
    );
    if (response === null || projectRef.current?.id !== source.id) return;
    if (!response.ok) {
      setStatusMessage({ tone: 'danger', text: errorMessage(response.error) });
      return;
    }
    setProject(current => current?.id !== source.id ? current : {
      ...current, assets: current.assets.filter(asset => asset.id !== assetId),
      ai: response.value.ai, updatedAt: response.value.updatedAt
    });
    setSelectedAssetId(current => current === assetId ? '' : current);
    setTimelineHistory(current => current === null ? null : {
      ...current,
      past: current.past.filter(timeline => !timelineUsesMediaAsset(timeline, assetId)),
      future: current.future.filter(timeline => !timelineUsesMediaAsset(timeline, assetId))
    });
    clearMetadataProbeFailure(assetId);
    setStatusMessage({ tone: 'neutral', text: '' });
  }, [clearMetadataProbeFailure, hasUnsavedTimeline, invokeWhileBusy, saveTimeline, setProject]);

  const createEditVersion = useCallback(async (): Promise<string | null> => {
    const source = projectRef.current;
    if (source === null || (hasUnsavedTimeline && !await saveTimeline())) return null;
    const navigation = prepareProjectNavigation();
    const response = await invokeWhileBusy(() => window.videoTool.createEditVersion({ projectId: source.id }), 'The edit version could not be created.');
    if (response === null) return null;
    if (!response.ok) {
      setStatusMessage({ tone: 'danger', text: errorMessage(response.error) });
      return null;
    }
    if (navigation.isCurrent()) {
      const version = response.value;
      setLoadedProject(version);
      setSelectedAssetId(version.assets[0]?.id ?? '');
      setSelectedClipId('');
    }
    await refreshProjects();
    return projectRef.current?.id === response.value.id ? response.value.id : null;
  }, [hasUnsavedTimeline, invokeWhileBusy, prepareProjectNavigation, refreshProjects, saveTimeline, setLoadedProject]);

  const timelineSaveStatus: 'clean' | 'dirty' | 'saving' | 'saved' | 'error' = isSavingTimeline
    ? 'saving'
    : timelineSaveError !== null
      ? 'error'
      : hasUnsavedTimeline
        ? 'dirty'
        : hasSavedTimelineOnce
          ? 'saved'
          : 'clean';

  const saveAiProjectDocument = useCallback(async (ai: AiProjectDocument): Promise<boolean> => {
    if (project === null) return false;
    const response = await window.videoTool.saveAiProjectDocument({ projectId: project.id, ai });
    if (!response.ok) {
      setStatusMessage({ tone: 'danger', text: errorMessage(response.error) });
      return false;
    }
    // Saving a script must not replace unsaved in-memory timeline edits with
    // the older timeline snapshot that happened to be on disk.
    setProject((current) => current === null || current.id !== response.value.id ? current : {
      ...current,
      // Other main-process AI actions (for example, continuity-frame
      // extraction) may have added a project asset immediately before this AI
      // document save. Keep unsaved timeline edits, but accept the authoritative
      // asset library from the same project snapshot.
      assets: response.value.assets,
      ai: response.value.ai,
      updatedAt: response.value.updatedAt
    });
    await refreshProjects();
    setStatusMessage({ tone: 'success', text: 'AI project data saved locally.' });
    return true;
  }, [project, refreshProjects]);

  return {
    applyGeneratedImport: (prepared: PreparedGenerationImport): boolean => {
      if (project === null) return false;
      const applied = applyVerifiedGenerationImport(project, prepared);
      return applied !== null && replaceTimeline(() => applied.timeline, 'Verified generated shot imported. Use Undo to restore.', undefined, applied.assets) !== null;
    },
    applyEditingOperations: (operations: readonly unknown[]): boolean => {
      if (project === null) return false;
      const result = applyEditorOperations(project.timeline, operations, project.assets);
      if (!result.success) { setStatusMessage({ tone: 'warning', text: result.error }); return false; }
      return replaceTimeline(() => result.timeline, 'Workspace edits applied. Use Undo to restore.') !== null;
    },
    updateCanvasGraph: (graph: VideoCanvasGraph) => replaceTimeline((timeline) => {
      const parsed = parseVideoCanvasGraph(graph);
      return parsed === null ? null : { ...timeline, canvas: parsed };
    }, 'Canvas workflow updated.'),
    applyCanvasBlock: (blockId: string): boolean => {
      if (project === null) return false;
      const result = applyCanvasBlock(project.timeline, project.timeline.canvas ?? EMPTY_CANVAS_GRAPH, blockId);
      if (!result.success) {
        setStatusMessage({ tone: 'warning', text: result.error });
        return false;
      }
      return replaceTimeline(() => result.timeline, 'Block output applied to the timeline.') !== null;
    },
    connectVideoClips: (fromId: string, toId: string) => replaceTimeline(
      (timeline) => connectVideoClips(timeline, fromId, toId),
      'Connected clips. The video track now plays continuously in the new order.'
    ),
    addTimelineTrack, removeTimelineTrack, renameTimelineTrack, insertTimelineTrack, contentFingerprint, contentRevision, prepareProjectNavigation, createProject, createEditVersion, deleteCurrentProject, deleteSelectedClip, duplicateSelectedClip, hasUnsavedTimeline, importAssets,
    isSavingTimeline, timelineSaveError, timelineSaveStatus,
    importRecordingResult, mergeAssetsIntoProject, isBusy, metadataProbeFailuresByAssetId, metadataProbeRetryRevisionsByAssetId, moveSelectedClip, newProjectName,
    cutAtPlayhead, transitionAtPlayhead, setTransitionAtPlayhead, removeTransitionAtPlayhead,
    addTitleAtPlayhead, editTitle, deleteTitle, applyTitleStyleToAutomaticCaptions, titleAtPlayhead, applyNarrationSubtitles, applyTranscriptionSubtitles, placeSubtitleFile,
    openProject, openProjectFolder, renameProject, placeSelectedAsset, placeAssetOnTimeline, project, projects, refreshProjects, removeAsset, reportMetadataProbeFailure, retryAssetMetadataProbe, saveTimeline, saveAiProjectDocument,
    clearSelection, goToTimelineEnd, goToTimelineStart, selectAllClips, selectedAsset, selectedAssetId, selectedClip, selectedClipId, selectedClipIds,
    closeProject, setNewProjectName, setSelectedAssetId, setSelectedClipId: selectClip,
    splitSelectedClip, statusMessage, trimSelectedClip, updateAssetMetadata, updateSelectedClipEffects, detachSelectedClipAudio,
    activePlaybackClip: playback.activePlaybackClip, canRedoTimeline: (timelineHistory?.future.length ?? 0) > 0,
    canUndoTimeline: (timelineHistory?.past.length ?? 0) > 0, isPlaying: playback.isPlaying, moveClipToTrack,
    placeAssetOnTrack, playheadMs: playback.playheadMs, redoTimeline, setIsPlaying: playback.setIsPlaying,
    setPlayheadMs: playback.setPlayheadMs, splitAtPlayhead, stepPlayhead, splitClipAt, trimClipTo, undoTimeline
  };
}

export type TimelineEditorController = ReturnType<typeof useTimelineEditor>;
