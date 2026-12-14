import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { MediaAsset } from '../../shared/timelineTypes';
import { HYPERFRAMES_FORMATS, PRODUCTION_SEQUENCE_LIMIT, type ProductionScene, type ProductionSequence } from '../../shared/comfyShot';
import { Button, Dialog, DialogContent, DialogTitle, DialogTrigger, Input } from '../components/ui';
import { FORMAT_LABELS } from './HyperframesTitleDialog';
import { useI18n } from './i18n';
import type { TimelineEditorController } from './editor/useTimelineEditor';

type SceneRow = { readonly id: number; readonly scene: ProductionScene };
const SCENE_LABELS = { media: 'Video clip', title: 'Motion title', website: 'Website' } as const;
const BLANK_SCENES: Record<ProductionScene['kind'], ProductionScene> = {
  media: { kind: 'media', assetId: '' },
  title: { kind: 'title', title: '', subtitle: '', durationSeconds: 4 },
  website: { kind: 'website', url: '', durationSeconds: 6 }
};

export function ProductionSequenceDialog({ editor, disabled, onRender }: {
  readonly editor: TimelineEditorController;
  readonly disabled: boolean;
  readonly onRender: (name: string, sequence: ProductionSequence) => Promise<string | null>;
}): ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [format, setFormat] = useState<ProductionSequence['format']>('landscape');
  const [rows, setRows] = useState<readonly SceneRow[]>([]);
  const nextId = useRef(0);
  const project = editor.project;
  const projectId = project?.id;
  const rootId = project?.editVersion?.rootProjectId ?? projectId;
  const edits = editor.projects.filter(item => item.id !== projectId && (item.id === rootId || item.editVersion?.rootProjectId === rootId));
  const [relatedVideos, setRelatedVideos] = useState<Readonly<Record<string, readonly MediaAsset[]>>>({});
  const [loadingSource, setLoadingSource] = useState('');
  const importSource = useRef<number | null>(null);
  useEffect(() => { if (!open) { importSource.current = null; setRelatedVideos({}); setLoadingSource(''); } }, [open]);
  useEffect(() => {
    if (!open) return;
    let current = true;
    const sourceIds = [...new Set(rows.flatMap(({ scene }) => scene.kind === 'media' && scene.sourceProjectId && !relatedVideos[scene.sourceProjectId] ? [scene.sourceProjectId] : []))];
    if (sourceIds.length === 0) return;
    setLoadingSource(sourceIds[0]!);
    void Promise.all(sourceIds.map(async source => {
      try {
        const result = await window.videoTool.openProject({ projectId: source });
        return [source, result.ok ? result.value.assets.filter(asset => asset.kind === 'video') : null] as const;
      } catch { return [source, null] as const; }
    })).then(sources => {
      if (!current) return;
      setRelatedVideos(cache => ({ ...cache, ...Object.fromEntries(sources.map(([id, media]) => [id, media ?? []])) }));
      if (sources.some(([, media]) => media === null)) setError('Could not load videos from this edit.');
      setLoadingSource('');
    });
    return () => { current = false; };
  }, [open, relatedVideos, rows]);

  const addScenes = (scenes: readonly ProductionScene[]): void => {
    const additions = scenes.map(scene => ({ id: nextId.current++, scene }));
    setRows(current => [...current, ...additions].slice(0, PRODUCTION_SEQUENCE_LIMIT));
  };
  const replaceScene = (id: number, scene: ProductionScene): void => {
    setRows(current => current.map(row => row.id === id ? { id, scene } : row));
  };
  const move = (index: number, delta: number): void => {
    setRows(current => {
      const next = [...current];
      const target = index + delta;
      if (!next[index] || !next[target]) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };
  return <Dialog open={open} onOpenChange={next => { if (!submitting) setOpen(next); }}>
    <DialogTrigger asChild><Button size="sm" disabled={disabled}>{t('Sequence')}</Button></DialogTrigger>
    <DialogContent className="production-sequence-dialog" aria-describedby={undefined} showCloseButton={!submitting}>
      <DialogTitle>{t('Video sequence')}</DialogTitle>
      <form className="production-studio__form production-sequence" onSubmit={async event => {
        event.preventDefault();
        if (disabled || editor.isBusy || loadingSource || submitting || rows.length === 0 || !name.trim()) return;
        setError('');
        setSubmitting(true);
        try {
          const problem = await onRender(name.trim(), { format, scenes: rows.map(row => row.scene) });
          if (problem === null) setOpen(false);
          else setError(problem);
        } finally {
          setSubmitting(false);
        }
      }}>
        <fieldset disabled={submitting} className="inspector-fields production-studio__form">
          <label>{t('Video title')}<Input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
          <label>{t('Frame for generated scenes')}<select className="os-ui-input" value={format}
            onChange={event => setFormat(event.target.value as ProductionSequence['format'])}>
            {HYPERFRAMES_FORMATS.map(id => <option key={id} value={id}>{t(FORMAT_LABELS[id])}</option>)}
          </select></label>
          <div className="production-studio__cards">
            {(Object.keys(BLANK_SCENES) as (keyof typeof BLANK_SCENES)[]).map(kind =>
              <Button key={kind} size="sm" type="button" disabled={rows.length >= PRODUCTION_SEQUENCE_LIMIT}
                onClick={() => addScenes([BLANK_SCENES[kind]])}>{t('Add {kind}', { kind: t(SCENE_LABELS[kind]) })}</Button>
            )}
            {rows.length === 0 && <Button size="sm" type="button" onClick={() =>
              addScenes([BLANK_SCENES.title, BLANK_SCENES.media, BLANK_SCENES.title])}>{t('Film outline')}</Button>}
          </div>
          {rows.map(({ id, scene }, index) => <fieldset key={id} className="production-studio__card production-shot-notes__character">
            <legend>{index + 1}. {t(SCENE_LABELS[scene.kind])}</legend>
            {scene.kind === 'media' ? <>
              {edits.length > 0 && <label>{t('Video source')}<select className="os-ui-input" value={scene.sourceProjectId ?? ''} disabled={!!loadingSource}
                onChange={event => {
                  const source = event.target.value;
                  setError('');
                  replaceScene(id, { kind: 'media', assetId: '', ...(source ? { sourceProjectId: source } : {}) });
                }}>
                <option value="">{t('Current project')}</option>
                {edits.map(edit => <option key={edit.id} value={edit.id}>{edit.name}</option>)}
              </select></label>}
              <label>{t('Project video')}<select className="os-ui-input" value={scene.assetId} required disabled={!!loadingSource}
                onChange={event => replaceScene(id, { ...scene, assetId: event.target.value })}>
                <option value="">{t('Choose imported media')}</option>
                {(scene.sourceProjectId ? relatedVideos[scene.sourceProjectId] ?? [] : project?.assets.filter(asset => asset.kind === 'video') ?? []).map(video => <option key={video.id} value={video.id}>{video.displayName}</option>)}
              </select></label>
              {!scene.sourceProjectId && <Button size="sm" type="button" disabled={editor.isBusy || !!loadingSource} onClick={() => {
                importSource.current = id;
                void editor.importAssets(['video']).then(assets => {
                  const video = assets?.[0];
                  if (importSource.current === id && video) replaceScene(id, { kind: 'media', assetId: video.id });
                });
              }}>{t('Import video')}</Button>}
            </> : <div className="production-studio__form">
              {scene.kind === 'title' ? <>
                <label>{t('Motion title')}<Input required maxLength={100} value={scene.title}
                  onChange={event => replaceScene(id, { ...scene, title: event.target.value })} /></label>
                <label>{t('Second line')}<Input maxLength={140} value={scene.subtitle}
                  onChange={event => replaceScene(id, { ...scene, subtitle: event.target.value })} /></label>
              </> : <label>{t('Website URL')}<Input required type="url" placeholder="https://example.com" maxLength={2048} value={scene.url}
                onChange={event => replaceScene(id, { ...scene, url: event.target.value })} /></label>}
              <label>{t('Duration in seconds')}<Input required type="number" min={2} max={15} step={1} value={Number.isNaN(scene.durationSeconds) ? '' : scene.durationSeconds}
                onChange={event => replaceScene(id, { ...scene, durationSeconds: event.target.valueAsNumber })} /></label>
            </div>}
            <div className="production-studio__cards">
              <Button size="sm" type="button" disabled={index === 0} onClick={() => move(index, -1)}>{t('Move up')}</Button>
              <Button size="sm" type="button" disabled={index === rows.length - 1} onClick={() => move(index, 1)}>{t('Move down')}</Button>
              <Button size="sm" type="button" onClick={() => setRows(current => current.filter(row => row.id !== id))}>{t('Remove scene')}</Button>
            </div>
          </fieldset>)}
          {error && <p role="alert">{t(error)}</p>}
          <Button type="submit" variant="primary" disabled={disabled || editor.isBusy || !!loadingSource || !name.trim() || rows.length === 0}>{t('Create sequence')}</Button>
        </fieldset>
      </form>
    </DialogContent>
  </Dialog>;
}
