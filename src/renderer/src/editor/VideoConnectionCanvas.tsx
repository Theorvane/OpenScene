import { GenerateSpeechDialog } from '../GenerateSpeechDialog';
import { useCanvasNavigation } from './useCanvasNavigation';
import { useI18n } from '../i18n';
import { Button, Input } from '../../components/ui';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { MediaAsset, PersistedTimelineClip, TimelineDocument } from '../../../shared/timelineTypes';
import { clipDurationMs } from '../../../shared/timelineClipGeometry';
import { getParallelPlaybackConnections, subtitlePlaybackGroups } from '../../../shared/videoCanvas';
import { applyCanvasBlock, evaluateCanvasBlock } from '../../../shared/videoCanvasBlocks';
import { NodeWorkflowImpactPanel } from '../../components/workspace';
import { readDraggedAssetId, SUBTITLE_FILE_DRAG_TYPE, TIMELINE_MEDIA_DRAG_TYPE } from './mediaAssetDrag';
import { useProjectSubtitleFiles } from './useProjectSubtitleFiles';
import { describeCanvasApplyImpact } from './canvasApplyImpact';
import { CANVAS_BLOCK_CATALOG, canvasDefaultInputCount, canvasVariableInputs } from '../../../shared/canvasBlockCatalog';
import { CanvasBlockSettings } from './CanvasBlockSettings';
import { canvasBlockHeight, layoutCanvas, type CanvasLayoutMode } from '../../../shared/canvasLayout';
import {
  CANVAS_BLOCK_KINDS, CANVAS_BLOCK_LABELS, CANVAS_BLOCK_LIMIT, CANVAS_INPUT_LIMIT,
  EMPTY_CANVAS_GRAPH, canvasInputType, canvasOutputType, canvasPortMatches, canvasSourceTimeline, connectCanvasInput,
  type CanvasBlock, type CanvasBlockKind, type CanvasPosition
} from '../../../shared/videoCanvasGraph';
import { formatDuration } from '../format';
import { useAssetPlaybackUrl } from './TimelineCanvas';
import { useClipThumbnails } from './clipThumbnails';
import type { TimelineEditorController } from './useTimelineEditor';

type Position = { x: number; y: number };
type Positions = Record<string, Position>;

function readPositions(key: string): Positions {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, Position] => {
      const value = entry[1] as Position | null;
      return value !== null && typeof value === 'object' && Number.isFinite(value.x) && Number.isFinite(value.y) &&
        value.x >= 0 && value.y >= 0 && value.x <= 20000 && value.y <= 20000;
    }));
  } catch { return {}; }
}

function ClipPicture({ projectId, asset, clip }: { projectId: string; asset: MediaAsset; clip: PersistedTimelineClip }) {
  const url = useAssetPlaybackUrl(projectId, asset.id);
  const frames = useClipThumbnails({ assetId: asset.id, url, clip, widthPx: 64 });
  return frames[0] ? <img src={frames[0]} alt={asset.displayName} draggable={false} /> :
    <span className="video-node__placeholder">{asset.kind === 'image' && url ? <img src={url} alt={asset.displayName} /> : 'Preview loading'}</span>;
}

function AudioPicture({ projectId, asset }: { projectId: string; asset: MediaAsset }) {
  const url = useAssetPlaybackUrl(projectId, asset.id);
  return <div className="video-node__audio">
    <span>Audio source</span>
    {url !== null && <audio src={url} controls preload="metadata" aria-label={`Listen to ${asset.displayName}`} />}
  </div>;
}

export function VideoConnectionCanvas({ editor, locked, onPreview, active = true, showHistoryControls = true, sharedAssetLibrary = false }: {
  editor: TimelineEditorController;
  locked: boolean;
  onPreview: () => void;
  active?: boolean;
  showHistoryControls?: boolean;
  sharedAssetLibrary?: boolean;
}) {
  const { t } = useI18n();
  const project = editor.project!;
  const storageKey = `openvideo-canvas-layout-${project.id}`;
  const [positions, setPositions] = useState<Positions>(() => readPositions(storageKey));
  const [zoom, setZoom] = useState(1);
  const [showNavigationHelp, setShowNavigationHelp] = useState(false);
  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  const [libraryTab, setLibraryTab] = useState<'blocks' | 'sources'>('blocks');
  const [selectedSources, setSelectedSources] = useState<readonly string[]>([]);
  const [selectedBlocks, setSelectedBlocks] = useState<readonly string[]>([]);
  const [layoutMode, setLayoutMode] = useState<CanvasLayoutMode>('flow');
  const [showWorkflowInputs, setShowWorkflowInputs] = useState(false);
  const [finalId, setFinalId] = useState('');
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingApply, setPendingApply] = useState<{ readonly blockId: string; readonly before: TimelineDocument; readonly after: TimelineDocument } | null>(null);
  const [draggingBlockId, setDraggingBlockId] = useState<string | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const graph = project.timeline.canvas ?? EMPTY_CANVAS_GRAPH;
  const workflowAvailable = graph.blocks.length > 0 || graph.sourceTimeline !== undefined;
  const viewingWorkflow = showWorkflowInputs && workflowAvailable;
  const visibleBlocks = viewingWorkflow ? graph.blocks : EMPTY_CANVAS_GRAPH.blocks;
  const tracks = viewingWorkflow ? canvasSourceTimeline(project.timeline, graph).tracks : project.timeline.tracks;
  const playbackConnections = useMemo(() => getParallelPlaybackConnections(tracks), [tracks]);
  const titleGroups = useMemo(() => subtitlePlaybackGroups(project.timeline.titles ?? [], tracks), [project.timeline.titles, tracks]);
  const { files: subtitleFiles } = useProjectSubtitleFiles(project.id);
  const roots = graph.blocks.filter(block => !graph.connections.some(edge => edge.fromId === block.id));
  const finalBlock = roots.find(block => block.id === finalId) ?? roots.at(-1);
  const finalResult = finalBlock ? evaluateCanvasBlock(project.timeline, graph, finalBlock.id) : null;
  const requestApply = (blockId: string): void => {
    const result = applyCanvasBlock(project.timeline, graph, blockId);
    if (!result.success) { setNotice(result.error); return; }
    setPendingApply({ blockId, before: project.timeline, after: result.timeline });
  };
  const pendingIsCurrent = pendingApply !== null && pendingApply.before === project.timeline;
  const blockHeight = canvasBlockHeight;
  useEffect(() => {
    if (!active) {
      setShowWorkflowInputs(false);
      setFromId(null);
      setToId(null);
      setPendingApply(null);
    }
  }, [active]);
  useEffect(() => {
    // Keep source cards in place when applying a block moves clips between tracks.
    setPositions(current => {
      const missing = tracks.flatMap((track, row) => [...track.clips]
        .sort((a, b) => a.timelineStartMs - b.timelineStartMs)
        .map((clip, column) => ({ clip, x: 48 + column * 290, y: 48 + row * 260 })))
        .filter(item => current[item.clip.id] === undefined);
      if (missing.length === 0) return current;
      const next = { ...current };
      for (const item of missing) {
        let y = item.y;
        while (y < 19700 && visibleBlocks.some(block =>
          item.x < block.position.x + 300 && item.x + 260 > block.position.x &&
          y < block.position.y + 180 + block.inputCount * 42 && y + 230 > block.position.y)) y += 260;
        next[item.clip.id] = { x: item.x, y };
      }
      try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep layout in memory. */ }
      return next;
    });
  }, [tracks, visibleBlocks, storageKey]);
  const nodes = tracks.flatMap((track, row) => [...track.clips]
    .sort((left, right) => left.timelineStartMs - right.timelineStartMs)
    .map((clip, column) => ({
      clip, track, asset: project.assets.find((asset) => asset.id === clip.assetId),
      position: (draggingBlockId === clip.id ? positions[clip.id] : graph.sourcePositions?.[clip.id]) ?? positions[clip.id] ?? { x: 48 + column * 290, y: 48 + row * 260 }
    })));
  const source = nodes.find((node) => node.clip.id === fromId);
  const target = nodes.find((node) => node.clip.id === toId);
  const nodePositions = new Map(nodes.map(node => [node.clip.id, node.position]));
  const blockPosition = (block: CanvasBlock): CanvasPosition =>
    draggingBlockId === block.id ? positions[block.id] ?? block.position : block.position;
  const playbackBlockX = Math.max(48, 48 + Math.min(4, titleGroups.length) * 280,
    ...nodes.map(node => node.position.x + 320), ...visibleBlocks.map(block => blockPosition(block).x + 360));
  type PlaybackInput = { id: string; kind: 'Video' | 'Audio' | 'Subtitles' | 'Title overlays' };
  const inputsByVideo = new Map<string, PlaybackInput[]>();
  const addPlaybackInput = (videoId: string, input: PlaybackInput) => {
    const inputs = inputsByVideo.get(videoId) ?? [{ id: videoId, kind: 'Video' }];
    inputs.push(input);
    inputsByVideo.set(videoId, inputs);
  };
  for (const { videoClipId, audioClipId } of playbackConnections) {
    addPlaybackInput(videoClipId, { id: audioClipId, kind: 'Audio' });
  }
  for (const group of titleGroups) {
    for (const videoId of group.videoClipIds) addPlaybackInput(videoId, { id: 'text-' + group.id, kind: group.kind === 'titles' ? 'Title overlays' : 'Subtitles' });
  }
  let playbackBlockY = 48;
  const playbackBlocks = [...inputsByVideo].map(([videoClipId, inputs]) => {
    const block = { videoClipId, inputs, x: playbackBlockX, y: playbackBlockY };
    playbackBlockY += 34 + inputs.length * 28 + 38;
    return block;
  });
  const playbackRight = playbackBlocks.length > 0 ? playbackBlockX + 252 : 0;
  const width = Math.max(1200, playbackBlockX, playbackRight);
  const mediaBottom = Math.max(48, ...nodes.map(node => node.position.y + 270), ...visibleBlocks.map(block => blockPosition(block).y + blockHeight(block) + 24));
  const mediaHeight = Math.max(mediaBottom, playbackBlockY);
  const titleNodes = titleGroups.map((group, index) => ({
    ...group,
    nodeId: 'text-' + group.id,
    name: group.kind === 'file' ? subtitleFiles.find(file => file.id.slice(0, 36) === group.id)?.name ?? t('Imported subtitles') :
      t(group.kind === 'captions' ? 'Automatic subtitles' : 'Title overlays'),
    x: 48 + (index % 4) * 280,
    y: mediaBottom + Math.floor(index / 4) * 132
  }));
  const titleNodesById = new Map(titleNodes.map(node => [node.nodeId, node]));
  const height = Math.max(500, mediaHeight, ...titleNodes.map(node => node.y + 132));

  const moveNode = (event: PointerEvent<HTMLElement>, id: string, initial: Position) => {
    if (event.button !== 0 || locked) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraggingBlockId(id);
    const origin = { x: event.clientX, y: event.clientY };
    const element = event.currentTarget;
    let finalPosition = initial;
    const move = (next: globalThis.PointerEvent) => {
      const position = {
        x: Math.round(Math.min(20000, Math.max(0, initial.x + (next.clientX - origin.x) / zoom))),
        y: Math.round(Math.min(20000, Math.max(0, initial.y + (next.clientY - origin.y) / zoom)))
      };
      finalPosition = position;
      setPositions((current) => {
        const updated = { ...current, [id]: position };
        try { localStorage.setItem(storageKey, JSON.stringify(updated)); } catch { /* Layout remains usable in memory. */ }
        return updated;
      });
    };
    const stop = () => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', stop);
      element.removeEventListener('pointercancel', stop);
      setDraggingBlockId(null);
      if (graph.blocks.some(block => block.id === id) && (finalPosition.x !== initial.x || finalPosition.y !== initial.y)) {
        editor.updateCanvasGraph({
          ...graph, blocks: graph.blocks.map(block => block.id === id ? { ...block, position: finalPosition } : block)
        });
      } else if (finalPosition.x !== initial.x || finalPosition.y !== initial.y) {
        editor.updateCanvasGraph({ ...graph, sourcePositions: { ...graph.sourcePositions, [id]: finalPosition } });
      }
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', stop);
    element.addEventListener('pointercancel', stop);
  };

  const chooseTarget = (id: string) => {
    const next = nodes.find((node) => node.clip.id === id);
    if (source === undefined || next === undefined || source.clip.id === id || source.track.id !== next.track.id) {
      setNotice('Choose a different clip on the same video track.');
      return;
    }
    setNotice('');
    setToId(id);
  };

  const addBlock = (blockKind: CanvasBlockKind) => {
    const position = { x: 48 + graph.blocks.length * 300, y: Math.min(20000, Math.max(48, ...nodes.map(node => node.position.y + 270))) };
    const block: CanvasBlock = { id: 'block-' + crypto.randomUUID(), kind: blockKind, inputCount: canvasDefaultInputCount(blockKind), position };
    const operations: unknown[] = [{ action: 'canvas.add', id: block.id, kind: block.kind, x: position.x, y: position.y }];
    const autoConnect = fromId !== null && canvasPortMatches(canvasOutputType(project.timeline, graph, fromId), canvasInputType(block, 0));
    if (autoConnect) operations.push({ action: 'canvas.connect', fromId, toId: block.id, input: 0 });
    if (editor.applyEditingOperations(operations)) {
      setShowWorkflowInputs(true);
      if (autoConnect) setFromId(block.id);
      setFinalId(block.id);
      setNotice('Select a source output, then an input on the block.');
      requestAnimationFrame(() => viewport.current?.scrollTo({ left: position.x * zoom, top: position.y * zoom, behavior: 'smooth' }));
    }
  };
  const fitView = () => {
    if (viewport.current === null) return;
    const right = Math.max(400, playbackRight, ...nodes.map(node => node.position.x + 280), ...visibleBlocks.map(block => block.position.x + 320), ...titleNodes.map(node => node.x + 260));
    const bottom = Math.max(300, mediaHeight, ...titleNodes.map(node => node.y + 110));
    navigation.resetView(Math.max(.2, Math.min(1.2, (viewport.current.clientWidth - 40) / right, (viewport.current.clientHeight - 40) / bottom)));
  };
  const navigation = useCanvasNavigation({ viewport, zoom, setZoom, active, fit: fitView });
  const arrange = (mode: CanvasLayoutMode = 'flow', selected = false) => {
    try {
      const ids = [...selectedSources, ...selectedBlocks].filter(id => nodes.some(node => node.clip.id === id) || graph.blocks.some(block => block.id === id));
      const current = { ...graph, sourcePositions: { ...graph.sourcePositions, ...Object.fromEntries(nodes.map(node => [node.clip.id, node.position])) } };
      const arranged = viewingWorkflow ? layoutCanvas(project.timeline, current, mode, selected ? ids : undefined) :
        layoutCanvas(project.timeline, { ...EMPTY_CANVAS_GRAPH, sourcePositions: current.sourcePositions }, mode,
          selected ? ids.filter(id => nodes.some(node => node.clip.id === id)) : undefined);
      editor.updateCanvasGraph({ ...graph, ...arranged, blocks: viewingWorkflow ? arranged.blocks : graph.blocks,
        connections: graph.connections });
      setNotice('Node arrangement saved. Connections and media are unchanged. Use Undo to restore the layout.');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Unable to arrange nodes.'); }
  };
  const connectBlock = (block: CanvasBlock, input: number) => {
    if (fromId === null) { setNotice('Select a source or block output first.'); return; }
    const result = connectCanvasInput(project.timeline, graph, { fromId, toId: block.id, input });
    if (!result.success) { setNotice(result.error); return; }
    editor.updateCanvasGraph(result.graph);
    setFromId(null); setToId(null);
    setNotice('Input connected. Complete the remaining inputs, then apply the block.');
  };
  const inputLabel = (block: CanvasBlock, index: number) =>
    ({ video: 'Video', audio: 'Audio', 'video-audio': 'Video + audio', media: 'Media', visual: 'Picture' })[canvasInputType(block, index)] + (block.inputCount === 1 || block.kind === 'video-audio' ? '' : ' ' + (index + 1));
  const sourceName = (id: string) => {
    const block = graph.blocks.find(candidate => candidate.id === id);
    return nodes.find(node => node.clip.id === id)?.asset?.displayName ??
      (block === undefined ? 'Missing source' : CANVAS_BLOCK_LABELS[block.kind]);
  };

  return <NodeWorkflowImpactPanel workflowTitle="프로젝트 워크플로"
    impactSummary={pendingIsCurrent ? describeCanvasApplyImpact(pendingApply.before, pendingApply.after, sourceName(pendingApply.blockId)) : null}
    onCancelApply={() => setPendingApply(null)}
    {...(pendingIsCurrent && !locked ? { onConfirmApply: () => {
      if (pendingApply.before !== editor.project?.timeline) return;
      if (editor.applyCanvasBlock(pendingApply.blockId)) {
        setShowWorkflowInputs(false);
        setFromId(null); setToId(null); setNotice('워크플로를 적용했습니다. 실행 취소로 직전 타임라인을 복원할 수 있습니다.');
      } else setNotice('적용하지 못했습니다. 편집기 상태를 확인하세요.');
      setPendingApply(null);
    } } : {})}
  ><section className="video-canvas canvas-workbench" aria-label="Video connection canvas">
    <aside className="canvas-library" aria-label={t("Workflow library")}>
      {!sharedAssetLibrary && <div className="canvas-library__tabs" role="group" aria-label="Workflow library categories">
        <Button size="sm" variant="navigation" type="button" aria-pressed={libraryTab === 'blocks'} onClick={() => { setLibraryTab('blocks'); setSearch(''); }}>{t("Blocks")}</Button>
        <Button size="sm" variant="navigation" type="button" aria-pressed={libraryTab === 'sources'} onClick={() => { setLibraryTab('sources'); setSearch(''); }}>{t("Sources")}</Button>
      </div>}
      <Input aria-label={t("Search workflow library")} placeholder={libraryTab === 'blocks' ? t("Search blocks…") : t("Search media…")} value={search} onChange={event => setSearch(event.target.value)} />
      {libraryTab === 'blocks' ? <div className="canvas-library__items">
        <p className="canvas-library__eyebrow">{t("FUNCTION BLOCKS")}</p>
        {CANVAS_BLOCK_KINDS.filter(kind => `${CANVAS_BLOCK_LABELS[kind]} ${CANVAS_BLOCK_CATALOG[kind].description}`.toLowerCase().includes(search.toLowerCase())).map(kind =>
          <Button size="sm" variant="default" className="canvas-library__item" type="button" key={kind} aria-label={`Add ${CANVAS_BLOCK_LABELS[kind]}`}
            disabled={locked || graph.blocks.length >= CANVAS_BLOCK_LIMIT} onClick={() => addBlock(kind)}>
            <span className={`canvas-library__badge canvas-library__badge--${CANVAS_BLOCK_CATALOG[kind].category.toLowerCase()}`}>{t(CANVAS_BLOCK_CATALOG[kind].category)}</span>
            <strong>{t(CANVAS_BLOCK_LABELS[kind])} <span aria-hidden="true">＋</span></strong>
            <small>{CANVAS_BLOCK_CATALOG[kind].description}</small>
          </Button>)}
      </div> : <div className="canvas-library__items">
        <Button size="sm" variant="default" type="button" disabled={locked} onClick={() => { void editor.importAssets(undefined, { placeFirstVideo: true }); }}>+ Import media</Button>
        <GenerateSpeechDialog editor={editor} />
        {project.assets.filter(asset => asset.displayName.toLowerCase().includes(search.toLowerCase())).map(asset =>
          <Button size="sm" variant="default" className="canvas-library__item" type="button" key={asset.id} disabled={locked} aria-label={`Add source ${asset.displayName}`} onClick={() => editor.placeAssetOnTimeline(asset.id)}>
            <span className="canvas-library__badge">{asset.kind}</span><strong>{asset.displayName}</strong>
            <small>Add a source clip · {asset.metadata ? formatDuration(asset.metadata.durationMs) : 'Reading metadata'}</small>
          </Button>)}
        {project.assets.length === 0 && <p>Import a video or audio file to start.</p>}
      </div>}
    </aside>
    <div className="canvas-stage">
    <div className="video-canvas__toolbar">
      <strong>{t(viewingWorkflow ? 'Workflow' : 'Current timeline')}</strong>
      {workflowAvailable && <div role="group" aria-label={t('Canvas view')}>
        <Button size="sm" variant="navigation" aria-pressed={!viewingWorkflow} onClick={() => {
          setShowWorkflowInputs(false); setFromId(null); setToId(null);
        }}>{t('Current timeline')}</Button>
        <Button size="sm" variant="navigation" aria-pressed={viewingWorkflow} onClick={() => {
          setShowWorkflowInputs(true); setFromId(null); setToId(null);
        }}>{t('Workflow inputs')}</Button>
      </div>}
      {viewingWorkflow && <>
      <select aria-label="Final workflow output" value={finalBlock?.id ?? ''} onChange={event => setFinalId(event.currentTarget.value)}>
        {!finalBlock && <option value="">{t("Choose an output")}</option>}
        {roots.map(block => <option key={block.id} value={block.id}>{CANVAS_BLOCK_LABELS[block.kind]}</option>)}
      </select>
      <Button size="sm" variant="primary" type="button" disabled={locked || !finalBlock || !finalResult?.success} onClick={() => {
        if (finalBlock) requestApply(finalBlock.id);
      }}>{t("적용 영향 확인")}</Button>
      </>}
      <Button size="sm" variant="default" type="button" onClick={onPreview}>{t("Review timeline")}</Button>
      {showHistoryControls && <><Button size="sm" variant="default" type="button" disabled={locked || !editor.canUndoTimeline} onClick={() => {
        editor.undoTimeline(); setFromId(null); setToId(null); setNotice('Canvas edit undone.');
      }}>{t("Undo")}</Button>
      <Button size="sm" variant="default" type="button" disabled={locked || !editor.canRedoTimeline} onClick={() => {
        editor.redoTimeline(); setFromId(null); setToId(null); setNotice('Canvas edit restored.');
      }}>{t("Redo")}</Button></>}
      <Button size="sm" variant="default" type="button" disabled={locked} onClick={() => arrange()}>{t("Auto arrange")}</Button>
      <Button size="sm" variant="default" type="button" title="F" onClick={fitView}>{t("Fit")}</Button>
      <Button size="sm" variant="default" type="button" aria-label={t("Zoom out canvas")} title="−" onClick={() => navigation.zoomTo(zoom / 1.2)}>−</Button>
      <Button size="sm" variant="default" type="button" aria-label={t("Reset canvas zoom to 100%")} title="0" onClick={() => navigation.zoomTo(1)}>{Math.round(zoom * 100)}%</Button>
      <Button size="sm" variant="default" type="button" aria-label={t("Zoom in canvas")} title="+" onClick={() => navigation.zoomTo(zoom * 1.2)}>+</Button>
      <Button size="sm" variant="navigation" type="button" aria-expanded={showNavigationHelp} aria-controls={`canvas-navigation-help-${project.id}`} onClick={() => setShowNavigationHelp(value => !value)}>{t('Keyboard shortcuts')}</Button>
      {viewingWorkflow && <Button size="sm" variant="default" type="button" disabled={locked} title="Use the current timeline as fresh source ranges. This can be undone." onClick={() => { if (editor.applyEditingOperations([{ action: 'canvas.refreshSources' }])) setNotice('Inputs refreshed from the current timeline.'); }}>{t("Refresh inputs")}</Button>}
    </div>
    {showNavigationHelp && <div className="canvas-navigation-help" id={`canvas-navigation-help-${project.id}`}>
      <p>{t('Focus the canvas to use navigation shortcuts. Text fields and controls keep their own keys.')}</p>
      <ul>
        <li>{t('Pinch or Ctrl/Cmd + scroll / vertical drag: zoom · Space + drag or middle-button drag: pan')}</li>
        <li>{t('+ / −: zoom · 0: 100% · F: fit · Arrow keys: pan · Shift: faster pan')}</li>
        <li>{t('Timeline defaults: Space play/pause · S split · Ctrl/Cmd + Z undo · Ctrl/Cmd + S save. Customize editor shortcuts in Settings.')}</li>
      </ul>
    </div>}
    <div className="canvas-layout-tools" role="group" aria-label="Node arrangement tools">
      <span>{selectedSources.length + selectedBlocks.length} nodes selected · empty selection uses all nodes</span>
      <select aria-label="Node arrangement" value={layoutMode} onChange={event => setLayoutMode(event.currentTarget.value as CanvasLayoutMode)}>
        <option value="flow">{t("Input → output")}</option><option value="grid">{t("Grid")}</option><option value="align-left">{t("Align left")}</option><option value="align-top">{t("Align top")}</option>
        <option value="distribute-horizontal">{t("Space horizontally")}</option><option value="distribute-vertical">{t("Space vertically")}</option>
      </select>
      <Button size="sm" variant="default" type="button" disabled={locked} onClick={() => arrange(layoutMode, true)}>{t("Arrange nodes")}</Button>
      <Button size="sm" variant="default" type="button" onClick={() => { setSelectedSources([]); setSelectedBlocks([]); }}>{t("Clear node selection")}</Button>
    </div>
    <div ref={viewport} className="video-canvas__scroll" tabIndex={0} role="region" aria-label={t("Scrollable canvas")} aria-description={t("Pinch or Ctrl/Cmd and scroll to zoom. Ctrl/Cmd and drag up to zoom in, down to zoom out. Space and drag or middle-button drag to pan. Plus and minus zoom, zero resets, F fits, arrow keys pan.")} onDragOver={event => {
      if (!locked && (event.dataTransfer.types.includes(TIMELINE_MEDIA_DRAG_TYPE) || event.dataTransfer.types.includes(SUBTITLE_FILE_DRAG_TYPE))) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }
    }} onDrop={event => {
      if (locked) return;
      const subtitleId = event.dataTransfer.getData(SUBTITLE_FILE_DRAG_TYPE);
      if (subtitleId && subtitleFiles.some(file => file.id === subtitleId)) {
        event.preventDefault();
        void editor.placeSubtitleFile(subtitleId);
        return;
      }
      const assetId = readDraggedAssetId(event.dataTransfer);
      if (assetId === undefined) return;
      event.preventDefault();
      if (editor.placeAssetOnTimeline(assetId)) setNotice('Source added to the workflow.');
    }}>
      <div style={{ width: width * zoom, height: height * zoom }}>
        <div className="video-canvas__plane" style={{ width, height, transform: `scale(${zoom})` }}>
          <svg className="video-canvas__wires" width={width} height={height} aria-hidden="true">
            {playbackBlocks.flatMap(block => block.inputs.map(({ id, kind }, index) => {
              const subtitle = titleNodesById.get(id);
              const source = subtitle ?? nodePositions.get(id);
              if (!source) return null;
              const startX = source.x + 240;
              const startY = source.y + (subtitle ? 48 : 105);
              const endY = block.y + 48 + index * 28;
              return <path className={`video-canvas__playback-wire${subtitle ? ' video-canvas__playback-wire--subtitle' : kind === 'Audio' ? ' video-canvas__playback-wire--parallel' : ''}`}
                key={`${block.videoClipId}/${kind}/${id}`} data-playback-input={subtitle ? 'subtitle' : kind.toLowerCase()}
                d={`M ${startX} ${startY} C ${startX + 60} ${startY}, ${block.x - 60} ${endY}, ${block.x} ${endY}`} />;
            }))}
            {nodes.map((node, index) => {
              const next = nodes[index + 1];
              if (next === undefined || next.track.id !== node.track.id) return null;
              const startX = node.position.x + 240;
              const endX = next.position.x;
              return <path className="video-canvas__playback-wire" key={node.clip.id} d={`M ${startX} ${node.position.y + 105} C ${startX + 70} ${node.position.y + 105}, ${endX - 70} ${next.position.y + 105}, ${endX} ${next.position.y + 105}`} />;
            })}
            {viewingWorkflow && graph.connections.map(edge => {
              const sourceNode = nodes.find(node => node.clip.id === edge.fromId);
              const sourceBlock = graph.blocks.find(block => block.id === edge.fromId);
              const targetBlock = graph.blocks.find(block => block.id === edge.toId);
              if ((sourceNode === undefined && sourceBlock === undefined) || targetBlock === undefined) return null;
              const from = sourceNode?.position ?? blockPosition(sourceBlock!);
              const to = blockPosition(targetBlock);
              const startX = from.x + (sourceNode ? 240 : 280);
              const startY = from.y + (sourceNode ? 205 : 58);
              const endY = to.y + 100 + edge.input * 42;
              return <path className={`video-canvas__connection video-canvas__connection--${canvasInputType(targetBlock, edge.input)}`}
                key={edge.toId + '/' + edge.input}
                d={`M ${startX} ${startY} C ${startX + 70} ${startY}, ${to.x - 70} ${endY}, ${to.x} ${endY}`} />;
            })}
          </svg>
          {playbackBlocks.map(block => <article className="video-node video-playback-node" key={block.videoClipId}
            style={{ left: block.x, top: block.y }} aria-label={t('Timeline playback')}>
            <header><strong>{t(block.inputs.some(input => input.kind === 'Subtitles' || input.kind === 'Title overlays') ? 'Video composition' : 'Video + audio')}</strong><small>{t('Timeline playback')}</small></header>
            {block.inputs.map(({ id, kind }) => {
              const name = titleNodesById.get(id)?.name ?? sourceName(id);
              return <div key={`${kind}/${id}`} className="video-playback-node__input">
                <span>{t(kind)}</span><strong title={name}>{name}</strong>
              </div>;
            })}
          </article>)}
          {nodes.map(({ clip, asset, track, position }) => <article key={clip.id}
            className={`video-node${editor.selectedClipId === clip.id ? ' video-node--selected' : ''}${fromId === clip.id ? ' video-node--connecting' : ''}`}
            style={{ left: position.x, top: position.y }} aria-label={asset?.displayName ?? 'Missing media'}>
            <header onPointerDown={(event) => moveNode(event, clip.id, position)}>
              <span>{track.name} · {formatDuration(clipDurationMs(clip))}</span>
              <label onPointerDown={event => event.stopPropagation()}><input type="checkbox" aria-label={`Use source ${clip.id}`} checked={selectedSources.includes(clip.id)} disabled={locked}
                onChange={event => { const checked = event.currentTarget.checked; setSelectedSources(current => checked ? [...current, clip.id] : current.filter(id => id !== clip.id)); }} /> Use</label>
            </header>
            {track.kind === 'audio' && asset ? <AudioPicture projectId={project.id} asset={asset} /> : <button className="video-node__picture" type="button" onClick={() => {
              editor.setSelectedClipId(clip.id);
              editor.setSelectedAssetId(clip.assetId);
              editor.setPlayheadMs(clip.timelineStartMs);
              onPreview();
            }} aria-label={`Preview ${asset?.displayName ?? 'clip'}`}>
              {asset && <ClipPicture projectId={project.id} asset={asset} clip={clip} />}
            </button>}
            <strong>{asset?.displayName ?? 'Missing media'}</strong>
            <small>{formatDuration(clip.sourceStartMs)} – {formatDuration(clip.sourceEndMs)}</small>
            <div className="video-node__ports">
              <Button size="sm" variant="default" type="button" disabled={locked || source === undefined || track.kind !== 'video'} onClick={() => chooseTarget(clip.id)}>● Input</Button>
              <Button size="sm" variant="navigation" type="button" disabled={locked} aria-pressed={fromId === clip.id} onClick={() => { setFromId(clip.id); setToId(null); setNotice('Choose a matching block input, or the next video clip’s input.'); }}>Output ●</Button>
            </div>
          </article>)}
          {visibleBlocks.map(block => {
            const result = evaluateCanvasBlock(project.timeline, graph, block.id);
            return <article key={block.id} data-block-id={block.id} aria-label={CANVAS_BLOCK_LABELS[block.kind]}
              className={`video-node video-function-node${fromId === block.id ? ' video-node--connecting' : ''}`}
              style={{ left: blockPosition(block).x, top: blockPosition(block).y }}>
              <header onPointerDown={event => moveNode(event, block.id, blockPosition(block))}>
                <strong>{CANVAS_BLOCK_LABELS[block.kind]}</strong>
                <Button size="sm" variant="default" type="button" aria-label={`Remove ${CANVAS_BLOCK_LABELS[block.kind]} block`} disabled={locked}
                  onPointerDown={event => event.stopPropagation()} onClick={() => {
                    editor.updateCanvasGraph({ ...graph,
                      blocks: graph.blocks.filter(candidate => candidate.id !== block.id),
                      connections: graph.connections.filter(edge => edge.fromId !== block.id && edge.toId !== block.id)
                    });
                    if (fromId === block.id) setFromId(null);
                  }}>×</Button>
              </header>
              <div className="video-function-node__output">
                <label><input type="checkbox" aria-label={`Select node ${block.id}`} checked={selectedBlocks.includes(block.id)} disabled={locked}
                  onChange={event => { const checked = event.currentTarget.checked; setSelectedBlocks(current => checked ? [...current, block.id] : current.filter(id => id !== block.id)); }} /> Select</label>
                <span>{canvasOutputType(project.timeline, graph, block.id)}</span>
                <Button size="sm" variant="navigation" type="button" disabled={locked} aria-label={`Output from ${CANVAS_BLOCK_LABELS[block.kind]}`}
                  aria-pressed={fromId === block.id} onClick={() => { setFromId(block.id); setToId(null); setNotice('Select a matching input on another block.'); }}>Output ●</Button>
              </div>
              <div className="video-function-node__inputs">
                {Array.from({ length: block.inputCount }, (_, input) => {
                  const edge = graph.connections.find(candidate => candidate.toId === block.id && candidate.input === input);
                  return <div key={input} className={`video-function-node__input video-function-node__input--${canvasInputType(block, input)}`}>
                    <Button size="sm" variant="default" type="button" disabled={locked} aria-label={`Connect ${CANVAS_BLOCK_LABELS[block.kind]} ${inputLabel(block, input)}`}
                      onClick={() => connectBlock(block, input)}>● {inputLabel(block, input)}</Button>
                    <select aria-label={`${block.id} input ${input + 1} source`} value={edge?.fromId ?? ''} disabled={locked} onChange={event => {
                      const action = event.currentTarget.value ? { action: 'canvas.connect', fromId: event.currentTarget.value, toId: block.id, input }
                        : { action: 'canvas.disconnect', id: block.id, input };
                      if (editor.applyEditingOperations([action])) setNotice('Input updated.');
                    }}>
                      <option value="">Choose {inputLabel(block, input)}</option>
                      {[...nodes.map(node => node.clip.id), ...graph.blocks.map(item => item.id)].filter(id => connectCanvasInput(project.timeline, graph, { fromId: id, toId: block.id, input }).success).map(id => <option key={id} value={id}>{sourceName(id)}</option>)}
                    </select>
                    {edge && <Button size="sm" variant="default" type="button" disabled={locked} aria-label={`Disconnect ${CANVAS_BLOCK_LABELS[block.kind]} input ${input + 1}`}
                      onClick={() => editor.updateCanvasGraph({ ...graph, connections: graph.connections.filter(candidate => candidate !== edge) })}>×</Button>}
                  </div>;
                })}
              </div>
              {canvasVariableInputs(block.kind) && <Button size="sm" variant="default" className="video-function-node__add-input" type="button"
                disabled={locked || block.inputCount >= CANVAS_INPUT_LIMIT} onClick={() => editor.updateCanvasGraph({
                  ...graph, blocks: graph.blocks.map(candidate => candidate.id === block.id ? { ...candidate, inputCount: candidate.inputCount + 1 } : candidate)
                })}>+ Input</Button>}
              <CanvasBlockSettings block={block} disabled={locked} onChange={settings => {
                if (editor.applyEditingOperations([{ action: 'canvas.configure', id: block.id, settings }])) setNotice('Block settings updated. Apply workflow to update the timeline.');
              }} />
              <div className="video-function-node__result">
                <span>{result.success ? formatDuration(result.output.durationMs) : result.error}</span>
                <Button size="sm" variant="default" type="button" disabled={locked || !result.success} onClick={() => {
                  requestApply(block.id);
                }}>{t("적용 영향 확인")}</Button>
              </div>
            </article>;
          })}
          {titleNodes.map(({ nodeId, kind, name, count, startMs, endMs, x, y }) => (
            <article key={nodeId} className="video-node video-node--title" style={{ left: x, top: y }} aria-label={name}>
              <header>{t(kind === 'titles' ? 'Title overlays' : 'Subtitles')}</header>
              <strong title={name}>{name}</strong>
              <small>{t('{count} entries', { count })} · {formatDuration(startMs)}–{formatDuration(endMs)}</small>
              <Button size="sm" variant="ghost" onClick={() => editor.setPlayheadMs(startMs)}>
                {t('Go to start')}
              </Button>
            </article>
          ))}
          {nodes.length === 0 && graph.blocks.length === 0 && titleNodes.length === 0 && <div className="video-canvas__empty"><h2>{t("Connect your footage")}</h2><p>{t("Add source clips and function blocks to build a workflow.")}</p></div>}
        </div>
      </div>
    </div>
    <div className="video-canvas__status" role="status">
      {source && target ? <>
        <span>{t("Connect")} {source.asset?.displayName} → {target.asset?.displayName}. Close gaps and reorder this video track.</span>
        <Button size="sm" variant="default" type="button" disabled={locked} onClick={() => {
          if (editor.connectVideoClips(source.clip.id, target.clip.id) !== null) { setFromId(null); setToId(null); setNotice('Connection applied. Save to keep this sequence.'); }
        }}>{t("Apply connection")}</Button>
      </> : <span>{notice || 'Add function blocks, then connect source outputs to matching inputs. Apply a block to edit the timeline.'}</span>}
      {fromId !== null && <Button size="sm" variant="default" type="button" onClick={() => { setFromId(null); setToId(null); setNotice(''); }}>{t("Cancel")}</Button>}
    </div>
    </div>
  </section></NodeWorkflowImpactPanel>;
}
