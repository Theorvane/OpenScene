import { GenerateSpeechDialog } from './GenerateSpeechDialog';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactElement } from 'react';
import { parseShotNotes, type ShotNotes } from '../../shared/productionAssets';
import type { ComfyShotJob, ComfyShotStart, HyperframesTitle } from '../../shared/comfyShot';
import { Button, Dialog, DialogContent, DialogTitle, DialogTrigger, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, Textarea } from '../components/ui';
import { useAgentChat } from './AgentChatContext';
import { VideoResultActions, type OpenVideoResult } from './VideoResultActions';
import { CloudVideoDialog } from './CloudVideoDialog';
import { ProductionSequenceDialog } from './ProductionSequenceDialog';
import { HyperframesTitleDialog } from './HyperframesTitleDialog';
import { GenerateReferenceImage, ReferenceShotPicker } from './ProductionReferences';
import { useCanvasNavigation } from './editor/useCanvasNavigation';
import { useI18n } from './i18n';
import type { TimelineEditorController } from './editor/useTimelineEditor';

const INPUTS = [
  { id: 'images', label: 'Reference images', kind: 'image', category: 'Image' },
  { id: 'scene', label: 'Scene', kind: 'video', category: 'Video' },
  { id: 'audio', label: 'Narration audio', kind: 'audio', category: 'Audio' }
] as const;
type Port = (typeof INPUTS)[number]['id'];
type NodeId = Port | 'output';
type Point = { readonly x: number; readonly y: number };
type ShotGraph = {
  readonly order: readonly Port[];
  readonly links: readonly Port[];
  readonly images: readonly string[];
  readonly scene: string;
  readonly audio: string;
  readonly name: string;
  readonly notes?: ShotNotes;
  readonly positions?: Partial<Record<NodeId, Point>>;
};

const NODE_IDS = [...INPUTS.map(port => port.id), 'output'] as const;
const SCENE_TOOLS = [{ id: 'cozyclay', label: 'CozyClay', launch: () => window.videoTool.comfyOpenCozyClay() }] as const;
const EMPTY_NOTES: ShotNotes = { description: '', characters: [] };
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 1.8;

function defaultPosition(id: NodeId, order: readonly Port[]): Point {
  return id === 'output' ? { x: 318, y: 28 } : { x: 24, y: 24 + order.indexOf(id) * 244 };
}

const DEFAULT_GRAPH: ShotGraph = { order: ['scene'], links: ['scene'], images: [], scene: '', audio: '', name: '' };

function readShotGraph(key: string): ShotGraph {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<ShotGraph> | null;
    if (!stored) return DEFAULT_GRAPH;
    const ports = (value: unknown): Port[] => Array.isArray(value)
      ? [...new Set(value.filter((item): item is Port => INPUTS.some(port => port.id === item)))] : [];
    const order = ports(stored.order);
    const positions: Partial<Record<NodeId, Point>> = {};
    for (const id of NODE_IDS) {
      const point = stored.positions?.[id];
      if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
        positions[id] = { x: Math.min(4000, Math.max(12, point.x)), y: Math.min(4000, Math.max(12, point.y)) };
      }
    }
    const notes = parseShotNotes(stored.notes);
    return {
      ...(notes ? { notes } : {}), positions, order, links: ports(stored.links).filter(port => order.includes(port)),
      images: Array.isArray(stored.images) ? stored.images.filter(id => typeof id === 'string').slice(0, 4) : [],
      scene: typeof stored.scene === 'string' ? stored.scene : '',
      audio: typeof stored.audio === 'string' ? stored.audio : '',
      name: typeof stored.name === 'string' ? stored.name.slice(0, 100) : ''
    };
  } catch {
    return DEFAULT_GRAPH;
  }
}

function SceneNodeTools(): ReactElement {
  const { t } = useI18n();
  const [tool, setTool] = useState<(typeof SCENE_TOOLS)[number] | null>(null);
  const [url, setUrl] = useState('');
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);

  const launch = async (selected: (typeof SCENE_TOOLS)[number]): Promise<void> => {
    setTool(selected);
    setUrl('');
    setError('');
    setOpening(true);
    try {
      const response = await selected.launch();
      if (response.ok) setUrl(response.value.url);
      else setError(response.error.message);
    } catch {
      setError('Could not open the scene tool.');
    } finally {
      setOpening(false);
    }
  };

  return <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} size="sm" disabled={opening}>{t('Scene tools')}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={event => { if (tool) event.preventDefault(); }}>
        {SCENE_TOOLS.map(item => <DropdownMenuItem key={item.id} onSelect={() => void launch(item)}>{item.label}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
    <Dialog open={tool !== null} onOpenChange={open => { if (!open) setTool(null); }}>
      {tool && <DialogContent className="scene-node-dialog" aria-describedby={undefined} showCloseButton={!opening}
        onEscapeKeyDown={event => { if (opening) event.preventDefault(); }}
        onInteractOutside={event => { if (opening) event.preventDefault(); }}
        onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
        <DialogTitle>{tool.label}</DialogTitle>
        {opening && <p role="status">{t('Starting {tool}', { tool: tool.label })}</p>}
        {error && <>
          <p role="alert">{t(error)}</p>
          <Button size="sm" onClick={() => void launch(tool)}>{t('\ub2e4\uc2dc \uc2dc\ub3c4')}</Button>
        </>}
        {url && <iframe className="scene-node-dialog__frame" title={tool.label} src={url}
          sandbox="allow-scripts allow-same-origin allow-downloads" />}
      </DialogContent>}
    </Dialog>
  </>;
}

export function ShotStudio({ editor, onOpenGenerationSettings, onOpenResult }: {
  readonly editor: TimelineEditorController; readonly onOpenGenerationSettings: () => void; readonly onOpenResult: OpenVideoResult;
}): ReactElement {
  const { t } = useI18n();
  const { isBusy: chatBusy, pendingApproval } = useAgentChat();
  const project = editor.project!;
  const graphKey = `openscene.shot-graph:${project.id}`;
  const [graph, setGraph] = useState(() => {
    const restored = readShotGraph(graphKey);
    const notes = restored.notes ?? project.editVersion?.shotNotes;
    return notes ? { ...restored, notes } : restored;
  });
  const { order, links, images, scene, audio, name } = graph;
  const notes = graph.notes ?? EMPTY_NOTES;
  const [notesDraft, setNotesDraft] = useState<ShotNotes | null>(null);
  const availableImages = project.assets.filter(asset => asset.kind === 'image');
  const availableImageIds = new Set(availableImages.map(asset => asset.id));
  const sceneAvailable = project.assets.some(asset => asset.kind === 'video' && asset.id === scene);
  const [dragPort, setDragPort] = useState<Port | null>(null);
  const [pendingPort, setPendingPort] = useState<Port | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: NodeId; pointerId: number; start: Point; origin: Point } | null>(null);
  const [moving, setMoving] = useState<{ id: NodeId; point: Point } | null>(null);
  const [wires, setWires] = useState<readonly { id: Port; path: string }[]>([]);
  const [manualZoom, setManualZoom] = useState<number | null>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [nodeSizes, setNodeSizes] = useState<Partial<Record<NodeId, { width: number; height: number }>>>({});
  const visiblePorts = order.flatMap(id => INPUTS.filter(port => port.id === id));
  const setLinks = (update: (current: readonly Port[]) => readonly Port[]): void =>
    setGraph(current => ({ ...current, links: update(current.links) }));
  const position = (id: NodeId): Point => moving?.id === id ? moving.point : graph.positions?.[id] ?? defaultPosition(id, order);
  const activeNodes = [...order, 'output' as const];
  const nodeWidth = (id: NodeId): number => nodeSizes[id]?.width ?? (id === 'output' ? 280 : 240);
  const nodeHeight = (id: NodeId): number => nodeSizes[id]?.height ?? (id === 'output' ? 340 : 254);
  const width = Math.max(622, ...activeNodes.map(id => position(id).x + nodeWidth(id) + 24));
  const height = Math.max(390, ...activeNodes.map(id => position(id).y + nodeHeight(id) + 24));
  const automaticZoom = Math.max(ZOOM_MIN, Math.min(1,
    viewportWidth ? (viewportWidth - 12) / Math.max(622, ...activeNodes.map(id => (graph.positions?.[id] ?? defaultPosition(id, order)).x + nodeWidth(id) + 24)) : 1));
  const zoom = manualZoom ?? automaticZoom;
  const fitView = (): void => {
    const element = viewport.current;
    if (!element) return;
    navigation.resetView(Math.max(ZOOM_MIN, Math.min(1, (element.clientWidth - 12) / width, (element.clientHeight - 12) / height)));
  };
  const navigation = useCanvasNavigation({ viewport, zoom, setZoom: setManualZoom, active: true, fit: fitView, zoomRange: [ZOOM_MIN, ZOOM_MAX] });
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = (): void => setViewportWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const addNode = (id: Port): void => setGraph(current => {
    if (current.order.includes(id)) return current;
    const nextY = Math.max(24, ...current.order.map(other => (current.positions?.[other] ?? defaultPosition(other, current.order)).y + 244));
    return { ...current, order: [...current.order, id], positions: { ...current.positions, [id]: { x: 24, y: Math.min(4000, nextY) } } };
  });
  const startMove = (event: PointerEvent<HTMLElement>, id: NodeId): void => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setManualZoom(zoom);
    drag.current = { id, pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin: position(id) };
  };
  const move = (event: PointerEvent<HTMLElement>): void => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    setMoving({ id: active.id, point: {
      x: Math.min(4000, Math.max(12, active.origin.x + (event.clientX - active.start.x) / zoom)),
      y: Math.min(4000, Math.max(12, active.origin.y + (event.clientY - active.start.y) / zoom))
    } });
  };
  const endMove = (event: PointerEvent<HTMLElement>): void => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    if (moving && event.type === 'pointerup') setGraph(current => ({
      ...current, positions: { ...current.positions, [moving.id]: moving.point }
    }));
    setMoving(null);
  };
  useLayoutEffect(() => {
    const canvas = plane.current;
    if (!canvas) return;
    const updateWires = (): void => {
      // offset dimensions are unscaled border boxes; transformed rects would count zoom twice.
      const sizes: Partial<Record<NodeId, { width: number; height: number }>> = {};
      for (const id of NODE_IDS) {
        const node = canvas.querySelector<HTMLElement>(`[data-shot-node="${id}"]`);
        if (node && node.offsetWidth > 0 && node.offsetHeight > 0) sizes[id] = { width: node.offsetWidth, height: node.offsetHeight };
      }
      setNodeSizes(previous => NODE_IDS.every(id => previous[id]?.width === sizes[id]?.width && previous[id]?.height === sizes[id]?.height) ? previous : sizes);
      const origin = canvas.getBoundingClientRect();
      const center = (port: Element): Point => {
        const box = port.getBoundingClientRect();
        return { x: (box.left + box.width / 2 - origin.left) / zoom, y: (box.top + box.height / 2 - origin.top) / zoom };
      };
      setWires(links.flatMap(id => {
        const from = canvas.querySelector(`[data-source-port="${id}"]`);
        const to = canvas.querySelector(`[data-target-port="${id}"]`);
        if (!from || !to) return [];
        const a = center(from), b = center(to);
        const fromCard = from.closest('.video-node')?.getBoundingClientRect();
        const toCard = to.closest('.video-node')?.getBoundingClientRect();
        if (!fromCard || !toCard) return [];
        const ax = (fromCard.right - origin.left) / zoom;
        const bx = (toCard.left - origin.left) / zoom;
        const bend = Math.max(35, Math.abs(ax - bx) * 0.45);
        return [{ id, path: `M${ax},${a.y} C${ax + bend},${a.y} ${bx - bend},${b.y} ${bx},${b.y}` }];
      }));
    };
    updateWires();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWires);
    observer.observe(canvas);
    canvas.querySelectorAll('.shot-graph__node').forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, [graph, moving, links, zoom]);
  const removeNode = (port: Port): void => {
    setPendingPort(current => current === port ? null : current);
    setGraph(current => ({
      ...current, order: current.order.filter(id => id !== port), links: current.links.filter(id => id !== port)
    }));
  };
  useEffect(() => {
    try { localStorage.setItem(graphKey, JSON.stringify(graph)); } catch { /* Keep the canvas usable when storage is unavailable. */ }
  }, [graphKey, graph]);
  const [busy, setBusy] = useState(false);
  const [jobs, setJobs] = useState<readonly ComfyShotJob[]>([]);
  const [error, setError] = useState('');
  const running = jobs.find(job => job.status === 'queued' || job.status === 'running');
  const latest = jobs[0];
  const visibleJob = running ?? (!busy && (latest?.status === 'failed' || (latest?.status === 'canceled' && latest.productionKind === 'cloud')) ? latest : undefined);
  const refreshProjects = editor.refreshProjects;
  const seenResults = useRef(new Set<string>());
  useEffect(() => {
    const published = jobs.filter(job => job.resultProjectId && !seenResults.current.has(job.jobId));
    if (published.length === 0) return;
    for (const job of published) seenResults.current.add(job.jobId);
    void refreshProjects();
  }, [jobs, refreshProjects]);
  const connect = (port: Port): void => {
    setLinks(current => current.includes(port) ? current : [...current, port]);
    setPendingPort(null);
    setDragPort(null);
  };
  const disconnect = (port: Port): void => setLinks(current => current.filter(item => item !== port));

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async (): Promise<void> => {
      try {
        const response = await window.videoTool.comfyList({ projectId: project.id });
        if (active && response.ok) setJobs(response.value);
      } catch {
        // The next read can recover the job list.
      } finally {
        if (active) timer = setTimeout(() => void poll(), 1200);
      }
    };
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [project.id]);

  const generate = async (): Promise<void> => {
    if (!links.includes('scene') || !sceneAvailable || busy || running) return;
    const selectedImages = links.includes('images') ? [...new Set([
      ...notes.characters.flatMap(character => character.imageAssetId ? [character.imageAssetId] : []),
      ...images
    ])].filter(id => availableImageIds.has(id)) : [];
    if (!links.includes('images') && notes.characters.some(character => character.imageAssetId && availableImageIds.has(character.imageAssetId))) {
      setError(t('Connect the reference images node to use character images.'));
      return;
    }
    if (selectedImages.length > 4) {
      setError(t('Connect up to four unique reference images per shot.'));
      return;
    }
    const problem = await startShot({
      projectId: project.id, shotName: name.trim() || t('Generated shot'),
      prompt: notes.description, narration: '', structureAssetId: scene,
      ...(selectedImages.length ? { imageAssetIds: selectedImages } : {}),
      shotNotes: notes,
      ...(links.includes('audio') && project.assets.some(asset => asset.kind === 'audio' && asset.id === audio) ? { narrationAssetId: audio } : {})
    });
    if (problem) setError(problem);
  };

  const startShot = async (request: ComfyShotStart): Promise<string | null> => {
    setBusy(true);
    setError('');
    try {
      if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return 'Could not save the timeline.';
      const response = await window.videoTool.comfyStart(request);
      if (!response.ok) return response.error.message;
      setJobs(items => [{ projectId: project.id, jobId: response.value.jobId, status: 'queued', stage: 'queued', ...(request.sequence ? { productionKind: 'sequence' } : request.cloudVideo ? { productionKind: 'cloud' } : {}) },
        ...items.filter(item => item.jobId !== response.value.jobId)]);
      return null;
    } catch (cause) {
      return String(cause);
    } finally {
      setBusy(false);
    }
  };
  const generateWithHyperframes = (title: HyperframesTitle): Promise<string | null> =>
    startShot({ projectId: project.id, shotName: title.title, prompt: '', narration: '', hyperframesTitle: title });

  return <div className="production-studio__form shot-studio">
    <div className="video-canvas canvas-workbench shot-graph__workbench">
      <aside className="canvas-library" aria-label={t('Workflow library')}>
        <strong>{t('Workflow library')}</strong>
        <div className="canvas-library__items">
          {INPUTS.map(port => <Button key={port.id} className="canvas-library__item" size="sm" disabled={order.includes(port.id)}
            onClick={() => addNode(port.id)}>
            <span className={`canvas-library__badge canvas-library__badge--${port.category.toLowerCase()}`}>{t(port.category)}</span>
            <strong>{t(port.label)} <span aria-hidden="true">{order.includes(port.id) ? '\u2713' : '+'}</span></strong>
          </Button>)}
        </div>
      </aside>
      <div className="canvas-stage">
        <div className="video-canvas__toolbar" role="group" aria-label={t('Shot workflow')}>
          <strong>{t('Shot workflow')}</strong>
          <ProductionSequenceDialog editor={editor} disabled={busy || !!running || editor.isBusy}
            onRender={(shotName, sequence) => startShot({ projectId: project.id, shotName, prompt: '', narration: '', sequence })} />
          <Button size="sm" onClick={() => setGraph(current => ({ ...current, positions: {} }))}>{t('Auto arrange')}</Button>
          <Button size="sm" onClick={fitView}>{t('Fit')}</Button>
          <Button size="sm" aria-label={t('Zoom out')} disabled={zoom <= ZOOM_MIN}
            onClick={() => navigation.zoomTo(zoom / 1.2)}>{String.fromCharCode(8722)}</Button>
          <Button size="sm" aria-label={t('Reset zoom')} onClick={() => { navigation.resetView(automaticZoom); setManualZoom(null); }}>{Math.round(zoom * 100)}%</Button>
          <Button size="sm" aria-label={t('Zoom in')} disabled={zoom >= ZOOM_MAX}
            onClick={() => navigation.zoomTo(zoom * 1.2)}>+</Button>
        </div>
        <div ref={viewport} className="video-canvas__scroll shot-graph" tabIndex={0} role="region" aria-label={t('Shot canvas')} aria-description={t("Pinch or Ctrl/Cmd and scroll to zoom. Ctrl/Cmd and drag up to zoom in, down to zoom out. Space and drag or middle-button drag to pan. Plus and minus zoom, zero resets, F fits, arrow keys pan.")}
          onKeyDown={event => { if (event.key === 'Escape') setPendingPort(null); }}>
          <div className="shot-graph__extent" style={{ width: width * zoom, height: height * zoom }}>
            <div ref={plane} className="video-canvas__plane shot-graph__plane" style={{ width, height, transform: `scale(${zoom})` }}>
              <svg className="video-canvas__wires shot-graph__wires" aria-hidden="true">
                {wires.map(wire => <path key={wire.id} d={wire.path} />)}
              </svg>
              {visiblePorts.map(port => <article key={port.id} data-shot-node={port.id} aria-label={t(port.label)} className={`shot-graph__node video-node${pendingPort === port.id ? ' video-node--selected' : ''}`}
                style={{ left: position(port.id).x, top: position(port.id).y }}>
                <header onPointerDown={event => startMove(event, port.id)} onPointerMove={move} onPointerUp={endMove} onPointerCancel={endMove}>
                  <h2>{t(port.label)}</h2>
                  <Button size="sm" variant="ghost" aria-label={t('Remove node')} onClick={() => removeNode(port.id)}>
                    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m3 3 6 6M9 3 3 9" stroke="currentColor" /></svg>
                  </Button>
                </header>
                <div className="shot-graph__node-body production-studio__form">
                <select className="os-ui-input" aria-label={t(port.label)} multiple={port.id === 'images'} size={port.id === 'images' ? 3 : undefined}
                  value={port.id === 'images' ? images : port.id === 'scene' ? scene : audio}
                  onChange={event => {
                    const value = event.currentTarget.value;
                    const selection = Array.from(event.currentTarget.selectedOptions, option => option.value).slice(0, 4);
                    setGraph(current => ({
                      ...current,
                      ...(port.id === 'images' ? { images: selection } : port.id === 'scene' ? { scene: value } : { audio: value })
                    }));
                  }}>
                  {port.id !== 'images' && <option value="">{t('None')}</option>}
                  {project.assets.filter(asset => asset.kind === port.kind).map(asset => <option value={asset.id} key={asset.id}>{asset.displayName}</option>)}
                </select>
                {port.id === 'audio' && <GenerateSpeechDialog editor={editor} onCreated={id => setGraph(current => ({ ...current, audio: id }))} />}
                {port.id === 'scene' && <div className="production-studio__cards">
                  <ReferenceShotPicker editor={editor} onPick={id => setGraph(current => ({ ...current, scene: id }))} />
                  <SceneNodeTools />
                </div>}
                {port.id === 'images' && <GenerateReferenceImage editor={editor} onCreated={id => setGraph(current => ({
                  ...current, images: [...current.images.filter(value => value !== id).slice(0, 3), id]
                }))} />}
                </div>
                <div className="video-node__ports shot-graph__ports">
                  <Button size="sm" disabled={editor.isBusy} onClick={() => {
                    void editor.importAssets([port.kind]).then(imported => {
                      const asset = imported?.[0];
                      if (port.id === 'scene' && asset?.kind === 'video') setGraph(current => ({ ...current, scene: asset.id }));
                    });
                  }}>{t(port.id === 'scene' ? 'Import scene video' : 'Import media')}</Button>
                  <Button size="sm" variant="navigation" draggable data-source-port={port.id} aria-pressed={pendingPort === port.id}
                    aria-label={t('Output from {node}', { node: t(port.label) })}
                    onDragStart={event => { event.dataTransfer.setData('text/plain', port.id); setDragPort(port.id); }}
                    onDragEnd={() => setDragPort(null)} onClick={() => setPendingPort(current => current === port.id ? null : port.id)}>
                    {t('Output')} <span aria-hidden="true">&rarr;</span>
                  </Button>
                </div>
              </article>)}
            <article data-shot-node="output" className="shot-graph__node video-node video-function-node shot-graph__output" aria-label={t('Generated shot')}
              style={{ left: position('output').x, top: position('output').y }}>
              <header onPointerDown={event => startMove(event, 'output')} onPointerMove={move} onPointerUp={endMove} onPointerCancel={endMove}>
                <strong>{t('Generated shot')}</strong>
              </header>
              <div className="video-function-node__inputs">
                {INPUTS.map(port => <div key={port.id} className="video-function-node__input"
                  onDragOver={event => { if (dragPort === port.id) event.preventDefault(); }}
                  onDrop={event => { if (dragPort === port.id) { event.preventDefault(); connect(port.id); } }}>
                  <Button size="sm" data-target-port={port.id} variant="navigation"
                    aria-disabled={pendingPort !== port.id} onClick={() => { if (pendingPort === port.id) connect(port.id); }}>
                    <span className="shot-graph__port-dot" data-connected={links.includes(port.id)} aria-hidden="true" />
                    {t(port.label)}
                  </Button>
                  <span title={links.includes(port.id) ? t('Connected') : undefined}>
                    {links.includes(port.id) ? t('Connected') : ''}
                  </span>
                  {links.includes(port.id) && <Button size="sm" variant="ghost" aria-label={t('Disconnect {node}', { node: t(port.label) })}
                    onClick={() => disconnect(port.id)}><span aria-hidden="true">&times;</span></Button>}
                </div>)}
              </div>
              <div className="shot-graph__node-body production-studio__form">
              <label>{t('Shot name')}<Input value={name} maxLength={100} onChange={event => { const name = event.target.value; setGraph(current => ({ ...current, name })); }} /></label>
              <Dialog open={notesDraft !== null} onOpenChange={open => setNotesDraft(open ? notes : null)}>
                <DialogTrigger asChild><Button size="sm">{t('Shot description and cast')}</Button></DialogTrigger>
                {notesDraft && <DialogContent className="production-reference-dialog" aria-describedby={undefined}>
                  <DialogTitle>{t('Shot description and cast')}</DialogTitle>
                  <p className="production-shot-notes__hint">{t('Link the reference images node to include cast images in the shot.')}</p>
                  <form className="production-studio__form production-shot-notes" onSubmit={event => {
                    event.preventDefault();
                    const parsed = parseShotNotes(notesDraft);
                    if (parsed) { setGraph(current => ({ ...current, notes: parsed })); setNotesDraft(null); }
                  }}>
                    <label>{t('Shot description')}<Textarea value={notesDraft.description} maxLength={4000}
                      onChange={event => { const description = event.target.value; setNotesDraft({ ...notesDraft, description }); }} /></label>
                    {notesDraft.characters.map((character, index) => {
                      const update = (values: Partial<ShotNotes['characters'][number]>): void => setNotesDraft({
                        ...notesDraft, characters: notesDraft.characters.map((item, at) => at === index ? { ...item, ...values } : item)
                      });
                      return <fieldset key={index} className="production-studio__card production-shot-notes__character">
                        <legend>{t('Character')} {index + 1}</legend>
                        <label>{t('Character name')}<Input value={character.name} required maxLength={80} pattern={'.*\\S.*'} onChange={event => update({ name: event.target.value })} /></label>
                        <label>{t('Role and appearance')}<Input value={character.description} maxLength={600} onChange={event => update({ description: event.target.value })} /></label>
                        <label>{t('Reference image')}<select className="os-ui-input" value={character.imageAssetId ?? ''} onChange={event => update({ imageAssetId: event.target.value || undefined })}>
                          <option value="">{t('None')}</option>
                          {availableImages.map(image => <option key={image.id} value={image.id}>{image.displayName}</option>)}
                        </select></label>
                        <Button type="button" size="sm" onClick={() => setNotesDraft({ ...notesDraft, characters: notesDraft.characters.filter((_, at) => at !== index) })}>{t('Remove character')}</Button>
                      </fieldset>;
                    })}
                    <div className="production-studio__cards">
                      <Button type="button" size="sm" disabled={notesDraft.characters.length >= 8} onClick={() => setNotesDraft({
                        ...notesDraft, characters: [...notesDraft.characters, { name: '', description: '' }]
                      })}>{t('Add character')}</Button>
                      <Button type="submit" size="sm" variant="primary">{t('Save')}</Button>
                    </div>
                  </form>
                </DialogContent>}
              </Dialog>
              <Button variant="primary" disabled={!sceneAvailable || !links.includes('scene') || busy || !!running || editor.isBusy}
                onClick={() => void generate()}>{t('Generate shot')}</Button>
              <CloudVideoDialog editor={editor} disabled={busy || !!running || editor.isBusy}
                initialPrompt={notes.description} initialName={name} initialImage={links.includes('images') ? images[0] : undefined}
                onOpenSettings={onOpenGenerationSettings}
                onRender={(shotName, prompt, cloudVideo) => startShot({ projectId: project.id, shotName, prompt, narration: '', cloudVideo })} />
              <HyperframesTitleDialog disabled={busy || !!running || editor.isBusy} onRender={generateWithHyperframes} />
              </div>
            </article>
            </div>
          </div>
        </div>
        {pendingPort && <div className="video-canvas__status" role="status">{t('Choose the matching input on the shot node.')}</div>}
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="production-studio__results" aria-live="polite">
      {latest?.resultProjectId && editor.projects.some(item => item.id === latest.resultProjectId) && <article className="production-studio__card">
        <strong>{t('Generated video ready')}</strong>
        <VideoResultActions projectId={latest.resultProjectId} onOpen={onOpenResult} disabled={editor.isBusy || chatBusy || !!pendingApproval} />
      </article>}
      {visibleJob && [visibleJob].map(job => <article key={job.jobId} className="production-studio__card">
        <strong>{job.productionKind === 'sequence' && (job.status === 'running' || job.status === 'queued')
          ? t(job.stage === 'importing' ? 'Saving sequence' : 'Preparing sequence')
          : job.productionKind === 'cloud' && job === running
            ? t(job.stage === 'importing' ? 'Saving generated video' : 'Waiting for video provider')
            : t(job.status === 'running' ? `Shot: ${job.stage}` : job.status)}</strong>
        {job === running && job.stage === 'workflow' && job.progressPercent !== undefined &&
          <progress max={100} value={job.progressPercent} aria-label={t('Render progress')} />}
        {job.error && <p role="alert">{job.sceneNumber !== undefined ? `${t('Scene {number}', { number: job.sceneNumber })} · ` : ''}{t(job.error)}</p>}
        {job.providerTaskId && (job.status === 'failed' || job.status === 'canceled') &&
          <p>{t('Provider task {id}', { id: job.providerTaskId })}</p>}
        {job.status === 'canceled' && job.productionKind === 'cloud' &&
          <p>{t('Stopped waiting locally. The provider may still finish and charge for the request.')}</p>}
        {job === running && <Button size="sm" onClick={() => {
          void window.videoTool.comfyCancel({ projectId: project.id, jobId: job.jobId }).then(response => {
            if (!response.ok) setError(response.error.message);
          }).catch(cause => setError(String(cause)));
        }}>{t(job.productionKind === 'cloud' ? 'Stop waiting' : 'Cancel')}</Button>}
      </article>)}
    </div>
  </div>;
}
