import { useEffect, useState, type ReactElement } from 'react';
import type { GoogleFlowVideoResolution } from '../../shared/googleFlow';
import {
  VIDEO_GENERATION_FORMATS,
  VIDEO_GENERATION_PROVIDERS,
  type CloudVideoShot,
  type VideoGenerationConnection,
  type VideoGenerationFormat,
  type VideoGenerationModel
} from '../../shared/videoGeneration';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger, Input, Textarea } from '../components/ui';
import { useI18n } from './i18n';
import { FORMAT_LABELS } from './HyperframesTitleDialog';
import type { TimelineEditorController } from './editor/useTimelineEditor';

function durationChoices(model: VideoGenerationModel | undefined, hasEndFrame: boolean): readonly number[] {
  if (!model) return [5];
  const base = model.allowedSeconds
    ? [...model.allowedSeconds]
    : Array.from({ length: model.maxSeconds - model.minSeconds + 1 }, (_, index) => index + model.minSeconds);
  if (hasEndFrame && model.maxEndFrameSeconds !== undefined) {
    return base.filter(seconds => seconds <= model.maxEndFrameSeconds!);
  }
  return base;
}

export function CloudVideoDialog({ editor, disabled, initialPrompt, initialName, initialImage, onOpenSettings, onRender }: {
  readonly editor: TimelineEditorController;
  readonly disabled: boolean;
  readonly initialPrompt: string;
  readonly initialName: string;
  readonly initialImage: string | undefined;
  readonly onOpenSettings: () => void;
  readonly onRender: (shotName: string, prompt: string, options: CloudVideoShot) => Promise<string | null>;
}): ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [connections, setConnections] = useState<readonly VideoGenerationConnection[]>([]);
  const [connectionId, setConnectionId] = useState('');
  const [modelId, setModelId] = useState('');
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [image, setImage] = useState('');
  const [endImage, setEndImage] = useState('');
  const [format, setFormat] = useState<VideoGenerationFormat>('landscape');
  const [duration, setDuration] = useState(5);
  const [resolution, setResolution] = useState<GoogleFlowVideoResolution>('720p');
  const [maxCredits, setMaxCredits] = useState('');
  const [approved, setApproved] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const connection = connections.find(item => item.id === connectionId) ?? connections[0];
  const isGoogleFlow = connection?.provider === 'google-flow';
  const models = connection ? VIDEO_GENERATION_PROVIDERS[connection.provider].models : [];
  const model = models.find(item => item.id === modelId) ?? models[0];
  const acceptedMimeTypes = isGoogleFlow ? ['image/jpeg', 'image/png', 'image/webp'] : ['image/jpeg', 'image/png'];
  const maxImageSize = isGoogleFlow ? 10 * 1024 * 1024 : 3_750_000;
  const images = editor.project?.assets.filter(asset =>
    asset.kind === 'image' && acceptedMimeTypes.includes(asset.mimeType) && asset.byteLength <= maxImageSize) ?? [];
  const selectedImage = model?.firstFrame ? images.find(asset => asset.id === image) : undefined;
  const selectedEndImage = model?.endFrame && selectedImage ? images.find(asset => asset.id === endImage) : undefined;
  const validDurations = durationChoices(model, Boolean(selectedEndImage));
  const effectiveDuration = validDurations.includes(duration)
    ? duration
    : validDurations.reduce((closest, candidate) => Math.abs(candidate - duration) <= Math.abs(closest - duration) ? candidate : closest, validDurations[0] ?? 5);
  const effectiveResolution = model?.resolutions?.includes(resolution) ? resolution : model?.resolutions?.[model.resolutions.length - 1];
  const adaptiveFrame = !!selectedImage && connection?.provider === 'byteplus' && model?.id.includes('2-5-');
  const promptMaxLength = isGoogleFlow ? 4000 : 1000;

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    void (async () => {
      try {
        const response = await window.videoTool.listVideoGenerationConnections();
        if (!active) return;
        if (response.ok) setConnections(response.value);
        else { setConnections([]); setError(response.error.message); }
      } catch {
        if (active) { setConnections([]); setError('Could not load video generation connections.'); }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [open]);

  useEffect(() => {
    setApproved(false);
  }, [connection?.id, model?.id, name, prompt, format, effectiveDuration, effectiveResolution, maxCredits, selectedImage?.id, selectedEndImage?.id]);

  const approvalCopy = isGoogleFlow
    ? model?.id === 'veo-lite-lp'
      ? (selectedImage
        ? 'Send the prompt and selected frame images through your signed-in Google Flow session in Lower Priority mode (0 credits on Ultra; other plans may spend Flow credits).'
        : 'Send the prompt through your signed-in Google Flow session in Lower Priority mode (0 credits on Ultra; other plans may spend Flow credits).')
      : (selectedImage
        ? 'Send the prompt and selected frame images through your signed-in Google Flow session. The request may spend Flow credits.'
        : 'Send the prompt through your signed-in Google Flow session. The request may spend Flow credits.')
    : (selectedImage
      ? 'Send the prompt and first-frame image to this provider. The request may use paid credits.'
      : 'Send the prompt to this provider. The request may use paid credits.');

  return <Dialog open={open} onOpenChange={next => {
    if (submitting) return;
    if (next) {
      setName(initialName);
      setPrompt(initialPrompt.slice(0, promptMaxLength));
      setImage(initialImage ?? '');
      setEndImage('');
      setMaxCredits('');
    }
    setApproved(false); setError(''); setOpen(next);
  }}>
    <DialogTrigger asChild><Button size="sm" disabled={disabled}>{t('AI video')}</Button></DialogTrigger>
    <DialogContent className="production-reference-dialog" showCloseButton={!submitting}>
      <DialogTitle>{t('Generate AI video')}</DialogTitle>
      <DialogDescription>{t('Generate a new clip and save it as an edit under the current project.')}</DialogDescription>
      <Button size="sm" disabled={submitting} onClick={() => { setOpen(false); onOpenSettings(); }}>{t('Video generation APIs')}</Button>
      {loading && <p role="status">{t('Loading video generation connections')}</p>}
      {!loading && !connection && <p>{t('Connect Google Flow or save a video API key in Settings to generate a clip.')}</p>}
      {connection && model && <form className="production-studio__form" onSubmit={async event => {
        event.preventDefault();
        if (submitting || disabled || loading || !approved || !prompt.trim() || !name.trim()) return;
        let parsedMaxCredits: number | undefined;
        if (model.supportsMaxCredits && maxCredits.trim().length > 0) {
          const candidate = Number(maxCredits.trim());
          if (!Number.isInteger(candidate) || candidate < 1 || candidate > 10000) {
            setError('Enter a credit cap between 1 and 10000, or leave it blank.');
            return;
          }
          parsedMaxCredits = candidate;
        }
        setSubmitting(true); setError(''); setApproved(false);
        try {
          const problem = await onRender(name.trim(), prompt.trim(), {
            provider: connection.provider,
            connectionId: connection.id,
            model: model.id,
            format,
            durationSeconds: effectiveDuration,
            ...(selectedImage ? { referenceAssetId: selectedImage.id } : {}),
            ...(selectedEndImage ? { endReferenceAssetId: selectedEndImage.id } : {}),
            ...(effectiveResolution ? { resolution: effectiveResolution } : {}),
            ...(parsedMaxCredits !== undefined ? { maxCredits: parsedMaxCredits } : {}),
            approved: true
          });
          if (problem === null) setOpen(false);
          else setError(problem);
        } finally {
          setSubmitting(false);
        }
      }}>
        <fieldset className="inspector-fields production-studio__form" disabled={submitting || loading}>
          <label>{t('Provider')}<select className="os-ui-input" value={connection.id} onChange={event => {
            setConnectionId(event.target.value); setModelId('');
          }}>
            {connections.map(item => <option key={item.id} value={item.id}>
              {t(VIDEO_GENERATION_PROVIDERS[item.provider].label)}{item.label === VIDEO_GENERATION_PROVIDERS[item.provider].label ? '' : ` · ${item.label}`}
            </option>)}
          </select></label>
          <label>{t('Model')}<select className="os-ui-input" value={model.id} onChange={event => setModelId(event.target.value)}>
            {models.map(item => <option key={item.id} value={item.id}>{t(item.label)}</option>)}
          </select></label>
          <label>{t('Shot name')}<Input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
          <label>{t('Video prompt')}<Textarea required maxLength={promptMaxLength} value={prompt} onChange={event => setPrompt(event.target.value)} /></label>
          {model.firstFrame && <label>{t('First-frame image')}<select className="os-ui-input" value={selectedImage?.id ?? ''}
            onChange={event => {
              const nextImage = event.target.value;
              setImage(nextImage);
              if (!nextImage) setEndImage('');
            }}>
            <option value="">{t('None')}</option>
            {images.map(asset => <option key={asset.id} value={asset.id}>{asset.displayName}</option>)}
          </select></label>}
          {model.endFrame && selectedImage && <label>{t('End-frame image (optional)')}<select className="os-ui-input" value={selectedEndImage?.id ?? ''}
            onChange={event => setEndImage(event.target.value)}>
            <option value="">{t('None')}</option>
            {images.map(asset => <option key={asset.id} value={asset.id}>{asset.displayName}</option>)}
          </select></label>}
          <label>{t('Frame')}<select className="os-ui-input" value={adaptiveFrame ? 'adaptive' : format} disabled={adaptiveFrame} onChange={event =>
            setFormat(event.target.value as VideoGenerationFormat)}>
            {adaptiveFrame && <option value="adaptive">{t('Match first frame')}</option>}
            {VIDEO_GENERATION_FORMATS.map(id => <option key={id} value={id}>{t(FORMAT_LABELS[id])}</option>)}
          </select></label>
          <label>{t('Duration in seconds')}<select className="os-ui-input" value={effectiveDuration} onChange={event => setDuration(Number(event.target.value))}>
            {validDurations.map(seconds => <option key={seconds} value={seconds}>{seconds}</option>)}
          </select></label>
          {model.resolutions && effectiveResolution && <label>{t('Resolution')}<select className="os-ui-input" value={effectiveResolution}
            onChange={event => setResolution(event.target.value as GoogleFlowVideoResolution)}>
            {model.resolutions.map(res => <option key={res} value={res}>{res}</option>)}
          </select></label>}
          {model.supportsMaxCredits && <label>{t('Max credits cap (optional)')}<Input type="number" min={1} max={10000}
            value={maxCredits} placeholder={t('Use default')} onChange={event => setMaxCredits(event.target.value)} /></label>}
          <label className="cloud-generation__approval"><input type="checkbox" checked={approved} onChange={event => setApproved(event.target.checked)} />
            {t(approvalCopy)}</label>
          <Button type="submit" variant="primary" disabled={disabled || !approved || !prompt.trim() || !name.trim()}>{t('Generate AI video')}</Button>
        </fieldset>
      </form>}
      {error && <p role="alert">{t(error)}</p>}
    </DialogContent>
  </Dialog>;
}
