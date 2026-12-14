import { ClipFadeControls } from './editor/ClipFadeControls';
import { motionTitlePreview, MOTION_TITLE_ACCENTS, MOTION_TITLE_FRAMES } from '../../compositions/motionTitleComposition';
import { useState, type ReactElement } from 'react';
import { HYPERFRAMES_FORMATS, HYPERFRAMES_THEMES, HYPERFRAMES_DESIGNS, HYPERFRAMES_MOTIONS, type HyperframesTitle } from '../../shared/comfyShot';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger, Input } from '../components/ui';
import { useI18n } from './i18n';

export const FORMAT_LABELS = { landscape: 'Landscape', portrait: 'Portrait', square: 'Square' } as const;
const THEME_LABELS = { indigo: 'Indigo', amber: 'Amber', mono: 'Monochrome' } as const;

export function HyperframesTitleDialog({ disabled, onRender }: {
  readonly disabled: boolean;
  readonly onRender: (title: HyperframesTitle) => Promise<string | null>;
}): ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [duration, setDuration] = useState('4');
  const [format, setFormat] = useState<HyperframesTitle['format']>('landscape');
  const [theme, setTheme] = useState<HyperframesTitle['theme']>('amber');
  const [design, setDesign] = useState<NonNullable<HyperframesTitle['design']>>('editorial');
  const [chapter, setChapter] = useState('');
  const [accentColor, setAccent] = useState<string>(MOTION_TITLE_ACCENTS.amber);
  const [fadeInMs,setFadeIn]=useState(0);
  const [fadeOutMs,setFadeOut]=useState(0);
  const [motion, setMotion] = useState<NonNullable<HyperframesTitle['motion']>>('subtle');
  const request: HyperframesTitle = {title:title.trim(),subtitle:subtitle.trim(),durationSeconds:Number(duration),format,theme,design,accentColor,motion,...(fadeInMs?{fadeInMs}:{}),...(fadeOutMs?{fadeOutMs}:{}),...(chapter?{chapterNumber:Number(chapter)}:{})};
  const preview = motionTitlePreview({...request,title:title.trim()||t('Your chapter title'),durationSeconds:Number(duration)||2});
  const [frameWidth,frameHeight]=MOTION_TITLE_FRAMES[format];
  return <Dialog open={open} onOpenChange={next => { if (!submitting) { setOpen(next); if (!next) setError(''); } }}>
    <DialogTrigger asChild><Button size="sm" disabled={disabled}>HyperFrames</Button></DialogTrigger>
    <DialogContent className="motion-title-dialog" showCloseButton={!submitting}>
      <DialogTitle>{t('HyperFrames motion title')}</DialogTitle>
      <DialogDescription>{t('Create an animated title card as a new edit under this project. First use may download the local render runtime.')}</DialogDescription>
      <form className="production-studio__form" onSubmit={async event => {
        event.preventDefault();
        if (disabled || submitting || !title.trim()) return;
        setSubmitting(true);
        setError('');
        try {
          const problem = await onRender(request);
          if (problem === null) setOpen(false);
          else setError(problem);
        } finally {
          setSubmitting(false);
        }
      }}>
        <fieldset className="inspector-fields production-studio__form" disabled={submitting}>
          <iframe className="motion-title-dialog__preview" title={t('Card preview')} sandbox="" tabIndex={-1} srcDoc={preview} style={{aspectRatio:`${frameWidth} / ${frameHeight}`,width:`min(100%, ${20*frameWidth/frameHeight}rem)`}} />
          <div className="motion-title-dialog__options">
          <label>{t('Card design')}<select className="os-ui-input" value={design} onChange={event=>setDesign(event.target.value as typeof design)}>
            {HYPERFRAMES_DESIGNS.map(id=><option key={id} value={id}>{t({editorial:'Editorial',minimal:'Minimal centered',classic:'Classic'}[id])}</option>)}
          </select></label>
          <label>{t('Chapter number')}<Input name="chapterNumber" type="number" min={1} max={999} step={1} value={chapter} placeholder={t('Optional')} onChange={event=>setChapter(event.target.value)} /></label>
          </div>
          <label>{t('Video title')}<Input name="title" value={title} onChange={event => setTitle(event.target.value)} maxLength={100} required /></label>
          <label>{t('Second line')}<Input value={subtitle} onChange={event => setSubtitle(event.target.value)} maxLength={140} /></label>
          <label>{t('Duration in seconds')}<Input name="duration" type="number" min={2} max={15} step={1} required
            value={duration} onChange={event => setDuration(event.target.value)} /></label>
          <label>{t('Frame')}<select className="os-ui-input" value={format}
            onChange={event => setFormat(event.target.value as HyperframesTitle['format'])}>
            {HYPERFRAMES_FORMATS.map(id => <option key={id} value={id}>{t(FORMAT_LABELS[id])}</option>)}
          </select></label>
          <label>{t('Title theme')}<select className="os-ui-input" value={theme}
            onChange={event => { const next=event.target.value as HyperframesTitle['theme']; setTheme(next); setAccent(MOTION_TITLE_ACCENTS[next]); }}>
            {HYPERFRAMES_THEMES.map(id => <option key={id} value={id}>{t(THEME_LABELS[id])}</option>)}
          </select></label>
          <div className="motion-title-dialog__options">
          <label>{t('Accent color')}<Input type="color" value={accentColor} onChange={event=>setAccent(event.target.value)} /></label>
          <label>{t('Motion')}<select className="os-ui-input" value={motion} onChange={event=>setMotion(event.target.value as typeof motion)}>
            {HYPERFRAMES_MOTIONS.map(id=><option key={id} value={id}>{t(id==='subtle'?'Subtle entrance':'No movement')}</option>)}
          </select></label>
          </div>
          <ClipFadeControls effects={{fadeInMs,fadeOutMs}} durationMs={(Number(duration)||2)*1000} resetKey={format} disabled={submitting} onChange={next=>{if(next.fadeInMs!==undefined)setFadeIn(next.fadeInMs);if(next.fadeOutMs!==undefined)setFadeOut(next.fadeOutMs);}} />
          <small>{t('Static preview. New cards stay readable throughout the short transition; rendering requires approval.')}</small>
          {error && <p role="alert">{t(error)}</p>}
          <Button variant="primary" type="submit" disabled={!title.trim() || disabled}>{t('Render motion title')}</Button>
        </fieldset>
      </form>
    </DialogContent>
  </Dialog>;
}
