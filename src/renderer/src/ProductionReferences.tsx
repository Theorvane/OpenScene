import { useEffect, useState, type ReactElement } from 'react';
import {
  GOOGLE_FLOW_IMAGE_ASPECTS,
  GOOGLE_FLOW_IMAGE_MODELS,
  type GoogleFlowImageAspect,
  type GoogleFlowImageModelId,
  type GoogleFlowStatus
} from '../../shared/googleFlow';
import { SHOT_REFERENCES, SHORTS_STYLE_REFERENCES, type ReferenceImageProvider } from '../../shared/productionAssets';
import { Button, Dialog, DialogContent, DialogTitle, DialogTrigger, Textarea } from '../components/ui';
import { useI18n } from './i18n';
import type { TimelineEditorController } from './editor/useTimelineEditor';

type ShotReference = (typeof SHOT_REFERENCES)[number];

export function ReferenceShotPicker({ editor, onPick }: {
  readonly editor: TimelineEditorController;
  readonly onPick: (assetId: string) => void;
}): ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pick = async (shot: ShotReference): Promise<void> => {
    const projectId = editor.project?.id;
    if (!projectId || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await window.videoTool.importShotReference({ projectId, referenceId: shot.id });
      if (!result.ok) { setError(t(result.error.message)); return; }
      editor.mergeAssetsIntoProject(projectId, [result.value]);
      onPick(result.value.id);
      setOpen(false);
    } catch {
      setError(t('The reference clip could not be added to the project.'));
    } finally {
      setBusy(false);
    }
  };
  return <Dialog open={open} onOpenChange={value => { if (!busy) { setError(''); setOpen(value); } }}>
    <DialogTrigger asChild><Button type="button" size="sm" disabled={editor.isBusy}>{t('Scene reference library')}</Button></DialogTrigger>
    <DialogContent className="production-reference-dialog" aria-describedby={undefined} onOpenAutoFocus={event => {
      const firstAction = (event.target as HTMLElement).querySelector<HTMLButtonElement>('.production-reference-dialog__clips button');
      if (firstAction) { event.preventDefault(); firstAction.focus(); }
    }}>
      <DialogTitle>{t('Scene reference library')}</DialogTitle>
      <div className="production-reference-dialog__clips">
        {SHOT_REFERENCES.map(shot => <article className="production-studio__card" key={shot.id}>
          <video src={`./shot-references/${shot.id}.mp4`} controls muted preload="metadata" aria-label={t(shot.label)} />
          <strong>{t(shot.label)}</strong>
          <Button type="button" size="sm" disabled={busy} onClick={() => void pick(shot)}>{t('Use reference')}</Button>
        </article>)}
      </div>
      {error && <p role="alert">{error}</p>}
    </DialogContent>
  </Dialog>;
}

export function ShortsReferencePicker({ onPick }: { readonly onPick: (notes: string) => void }): ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button type="button" size="sm">{t('Shorts reference library')}</Button></DialogTrigger>
    <DialogContent className="production-reference-dialog" aria-describedby={undefined} onOpenAutoFocus={event => {
      const firstAction = (event.target as HTMLElement).querySelector<HTMLButtonElement>('.production-reference-dialog__clips button');
      if (firstAction) { event.preventDefault(); firstAction.focus(); }
    }}>
      <DialogTitle>{t('Shorts reference library')}</DialogTitle>
      <div className="production-reference-dialog__clips production-reference-dialog__clips--shorts">
        {SHORTS_STYLE_REFERENCES.map(example => <article className="production-studio__card" key={example.id}>
          <video src={`./shorts-references/${example.id}.mp4`} controls muted playsInline preload="metadata" aria-label={t(example.label)} />
          <strong>{t(example.label)}</strong>
          <small>{t(example.notes)}</small>
          <Button type="button" size="sm" onClick={() => { onPick(t(example.notes)); setOpen(false); }}>{t('Use editing style')}</Button>
        </article>)}
      </div>
    </DialogContent>
  </Dialog>;
}

export function GenerateReferenceImage({ editor, onCreated }: {
  readonly editor: TimelineEditorController;
  readonly onCreated: (id: string) => void;
}): ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<ReferenceImageProvider>('google-flow');
  const [flowModel, setFlowModel] = useState<GoogleFlowImageModelId>('nano2');
  const [aspectRatio, setAspectRatio] = useState<GoogleFlowImageAspect>('16:9');
  const [referenceAssetId, setReferenceAssetId] = useState('');
  const [flowStatus, setFlowStatus] = useState<GoogleFlowStatus | null>(null);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const projectImages = editor.project?.assets.filter(asset =>
    asset.kind === 'image' && ['image/jpeg', 'image/png', 'image/webp'].includes(asset.mimeType) && asset.byteLength <= 10 * 1024 * 1024) ?? [];
  const flowReady = Boolean(flowStatus?.installed && flowStatus.authenticated);

  useEffect(() => {
    if (!open || !window.videoTool?.getGoogleFlowStatus) return;
    let active = true;
    void window.videoTool.getGoogleFlowStatus().then(response => {
      if (!active) return;
      if (response.ok) {
        setFlowStatus(response.value);
        if (!response.value.installed || !response.value.authenticated) {
          setProvider('gemini');
        }
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [open]);

  const generate = async (): Promise<void> => {
    const projectId = editor.project?.id;
    if (!projectId || !prompt.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await window.videoTool.generateReferenceImage(provider === 'google-flow'
        ? {
          projectId,
          prompt: prompt.trim(),
          provider: 'google-flow',
          model: flowModel,
          aspectRatio,
          ...(referenceAssetId ? { referenceAssetIds: [referenceAssetId] } : {})
        }
        : { projectId, prompt: prompt.trim(), provider: 'gemini' });
      if (!result.ok) { setError(t(result.error.message)); return; }
      editor.mergeAssetsIntoProject(projectId, [result.value]);
      onCreated(result.value.id);
      setOpen(false);
      setPrompt('');
      setReferenceAssetId('');
    } catch {
      setError(t('The reference image could not be generated or saved.'));
    } finally {
      setBusy(false);
    }
  };
  return <Dialog open={open} onOpenChange={value => { if (!busy) { setError(''); setOpen(value); } }}>
    <DialogTrigger asChild><Button type="button" size="sm" disabled={editor.isBusy}>{t('Generate image')}</Button></DialogTrigger>
    <DialogContent className="production-reference-dialog" aria-describedby={undefined} showCloseButton={!busy}>
      <DialogTitle>{t('Generate reference image')}</DialogTitle>
      <form className="production-studio__form" onSubmit={event => { event.preventDefault(); void generate(); }}>
        <label>{t('Provider')}
          <select className="os-ui-input" value={provider} disabled={busy} onChange={event => {
            setProvider(event.target.value as ReferenceImageProvider);
            setError('');
          }}>
            <option value="google-flow">{t('Google Flow (0 Flow credits · Nano Banana)')}</option>
            <option value="gemini">{t('Gemini API')}</option>
          </select>
        </label>
        {provider === 'google-flow' && <>
          <label>{t('Model')}
            <select className="os-ui-input" value={flowModel} disabled={busy}
              onChange={event => setFlowModel(event.target.value as GoogleFlowImageModelId)}>
              {GOOGLE_FLOW_IMAGE_MODELS.map(item => <option key={item.id} value={item.id}>{t(item.label)}</option>)}
            </select>
          </label>
          <label>{t('Aspect ratio')}
            <select className="os-ui-input" value={aspectRatio} disabled={busy}
              onChange={event => setAspectRatio(event.target.value as GoogleFlowImageAspect)}>
              {GOOGLE_FLOW_IMAGE_ASPECTS.map(ratio => <option key={ratio} value={ratio}>{ratio}</option>)}
            </select>
          </label>
          {projectImages.length > 0 && <label>{t('Reference image (optional)')}
            <select className="os-ui-input" value={referenceAssetId} disabled={busy} onChange={event => setReferenceAssetId(event.target.value)}>
              <option value="">{t('None')}</option>
              {projectImages.map(asset => <option key={asset.id} value={asset.id}>{asset.displayName}</option>)}
            </select>
          </label>}
        </>}
        <label>{t('Image prompt')}<Textarea value={prompt} maxLength={4000} disabled={busy} onChange={event => setPrompt(event.target.value)} /></label>
        <p>{t(provider === 'google-flow'
          ? (flowReady
            ? 'Generates via your signed-in Google Flow session using 0 Flow credits (daily image quota).'
            : 'Connect Google Flow in Settings → Video generation APIs first, or switch to Gemini API.')
          : 'Sends your prompt to Gemini and uses the connected API account.')}</p>
        <Button type="submit" variant="primary" disabled={busy || !prompt.trim() || (provider === 'google-flow' && flowStatus !== null && !flowReady)}>
          {t(busy ? 'Generating image' : provider === 'google-flow' ? 'Generate with Google Flow (0 credits)' : 'Generate with Gemini')}
        </Button>
        {error && <p role="alert">{error}</p>}
      </form>
    </DialogContent>
  </Dialog>;
}
