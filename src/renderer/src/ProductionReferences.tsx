import { useState, type ReactElement } from 'react';
import { SHOT_REFERENCES, SHORTS_STYLE_REFERENCES } from '../../shared/productionAssets';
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
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generate = async (): Promise<void> => {
    const projectId = editor.project?.id;
    if (!projectId || !prompt.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await window.videoTool.generateReferenceImage({ projectId, prompt: prompt.trim() });
      if (!result.ok) { setError(t(result.error.message)); return; }
      editor.mergeAssetsIntoProject(projectId, [result.value]);
      onCreated(result.value.id);
      setOpen(false);
      setPrompt('');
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
        <label>{t('Image prompt')}<Textarea value={prompt} maxLength={4000} disabled={busy} onChange={event => setPrompt(event.target.value)} /></label>
        <p>{t('Sends your prompt to Gemini and uses the connected API account.')}</p>
        <Button type="submit" variant="primary" disabled={busy || !prompt.trim()}>{t(busy ? 'Generating image' : 'Generate with Gemini')}</Button>
        {error && <p role="alert">{error}</p>}
      </form>
    </DialogContent>
  </Dialog>;
}
