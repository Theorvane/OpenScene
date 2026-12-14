import { useEffect, useRef, useState } from 'react';
import { SPEECH_PROVIDERS, type SpeechConnection, type SpeechJob, type SpeechVoice, type SpeechInput } from '../../shared/speechGeneration';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger, Textarea } from '../components/ui';
import type { TimelineEditorController } from './editor/useTimelineEditor';
import { useI18n } from './i18n';
type Props={readonly editor:TimelineEditorController;readonly onCreated?:(assetId:string)=>void};
export function GenerateSpeechDialog({editor,onCreated}:Props) {
  const {t}=useI18n();const [open,setOpen]=useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button size="sm" disabled={editor.isBusy||!editor.project}>{t('Generate voice')}</Button></DialogTrigger>
    {open&&editor.project&&<DialogContent className="speech-dialog" key={editor.project.id}>
      <DialogTitle>{t('Generate voice')}</DialogTitle>
      <DialogDescription>{t('Create AI narration, listen, then save it to this project. Adding it to the timeline is optional.')}</DialogDescription>
      <SpeechForm editor={editor} {...(onCreated?{onCreated}:{})}/>
    </DialogContent>}
  </Dialog>;
}
function SpeechForm({editor,onCreated}:Props) {
  const {t}=useI18n();const projectId=editor.project!.id;
  const alive=useRef(true);const currentJob=useRef<SpeechJob|null>(null);const operation=useRef(false);
  const [connections,setConnections]=useState<readonly SpeechConnection[]>([]);const [connectionId,setConnection]=useState('');
  const connection=connections.find(c=>c.id===connectionId);
  const [voices,setVoices]=useState<readonly SpeechVoice[]>([]);const [voiceId,setVoice]=useState('');
  const [script,setScript]=useState('');const [delivery,setDelivery]=useState<SpeechInput['delivery']>('neutral');const [speed,setSpeed]=useState(1);
  const [approved,setApproved]=useState(false);const [busy,setBusy]=useState(false);const [loading,setLoading]=useState(true);
  const [job,setJob]=useState<SpeechJob|null>(null);const [error,setError]=useState('');const [savedId,setSavedId]=useState('');const [generatedFrom,setGeneratedFrom]=useState('');
  useEffect(()=>{alive.current=true;
    void window.videoTool.speechConnections().then(result=>{if(!alive.current)return;if(result.ok){setConnections(result.value);setConnection(result.value[0]?.id??'');}else setError(result.error.message);}).catch(()=>{if(alive.current)setError('Could not load speech API connections.');}).finally(()=>{if(alive.current)setLoading(false);});
    return()=>{alive.current=false;if(currentJob.current)void window.videoTool.speechCancel({projectId,jobId:currentJob.current.jobId}).catch(()=>{});};
  },[projectId]);
  const provider=connection?.provider;
  useEffect(()=>{setApproved(false);setVoices([]);setVoice('');if(!provider||!connectionId)return;
    let active=true;setLoading(true);
    void window.videoTool.speechVoices({provider,connectionId}).then(result=>{if(!active)return;if(result.ok){setVoices(result.value);setVoice(result.value[0]?.id??'');}else setError(result.error.message);}).catch(()=>{if(active)setError('Could not load voices. Check the speech API key and connection.');}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[provider,connectionId]);
  useEffect(()=>{setApproved(false);},[provider,connectionId,script,voiceId,delivery,speed]);
  async function generate(){
    if(operation.current||!connection||!voiceId||!script.trim()||!approved)return;
    operation.current=true;setBusy(true);setError('');setSavedId('');setApproved(false);
    try{
      if(currentJob.current)await window.videoTool.speechCancel({projectId,jobId:currentJob.current.jobId});
      if(!alive.current)return;
      currentJob.current=null;setJob(null);
      const result=await window.videoTool.speechStart({projectId,provider:connection.provider,connectionId,voiceId,script,delivery,speed,approved:true});
      if(!result.ok)throw new Error(result.error.message);
      if(!alive.current){await window.videoTool.speechCancel({projectId,jobId:result.value.jobId});return;}
      currentJob.current=result.value;setJob(result.value);setGeneratedFrom(`${SPEECH_PROVIDERS[connection.provider].label} · ${voices.find(v=>v.id===voiceId)?.name??voiceId} · ${speed}×\n${script}`);
    }catch(e){if(alive.current)setError(e instanceof Error?e.message:'Voice generation failed.');}
    finally{operation.current=false;if(alive.current)setBusy(false);}
  }
  useEffect(()=>{
    if(job?.status!=='generating')return;
    let active=true;let timer:ReturnType<typeof setTimeout>;
    async function poll(){try{
      const result=await window.videoTool.speechGet({projectId,jobId:job!.jobId});
      if(!active)return;if(!result.ok){currentJob.current=null;setJob(null);setError(result.error.message);return;}
      currentJob.current=result.value;setJob(result.value);
      if(result.value.status==='generating')timer=setTimeout(()=>void poll(),500);
    }catch{if(active){currentJob.current=null;setJob(null);setError('Could not check voice generation. Cancel before retrying.');}}}
    timer=setTimeout(()=>void poll(),500);return()=>{active=false;clearTimeout(timer);};
  },[job?.jobId,job?.status,projectId]);
  async function cancel(){const existing=currentJob.current;if(!existing||operation.current)return;operation.current=true;setBusy(true);
    try{const result=await window.videoTool.speechCancel({projectId,jobId:existing.jobId});if(alive.current){if(result.ok){currentJob.current=result.value;setJob(result.value);}else setError(result.error.message);}}
    catch{if(alive.current)setError('Could not cancel voice generation.');}finally{operation.current=false;if(alive.current)setBusy(false);}}
  async function save(){if(!job||operation.current||savedId)return;operation.current=true;setBusy(true);setError('');
    try{const result=await window.videoTool.speechImport({projectId,jobId:job.jobId});if(!result.ok)throw new Error(result.error.message);
      editor.mergeAssetsIntoProject(result.value.projectId,[result.value.asset]);
      if(alive.current){setSavedId(result.value.asset.id);onCreated?.(result.value.asset.id);}}
    catch(e){if(alive.current)setError(e instanceof Error?e.message:'Could not save the generated voice.');}
    finally{operation.current=false;if(alive.current)setBusy(false);}}
  const generating=job?.status==='generating';const locked=busy||generating;const assetReady=editor.project?.assets.some(a=>a.id===savedId);
  return <div className="production-studio__form">
    {!loading&&!connections.length&&<p>{t('Connect OpenAI or ElevenLabs in Settings → Voice generation APIs, then reopen this dialog.')}</p>}
    <label>{t('Provider')}<select className="os-ui-input" value={connectionId} disabled={locked||loading} onChange={e=>setConnection(e.target.value)}>{connections.map(c=><option key={c.id} value={c.id}>{SPEECH_PROVIDERS[c.provider].label} · {c.label}</option>)}</select></label>
    <label>{t('Voice')}<select className="os-ui-input" value={voiceId} disabled={locked||loading} onChange={e=>setVoice(e.target.value)}>{voices.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
    <label>{t('Script')}<Textarea value={script} maxLength={4000} rows={5} disabled={locked} onChange={e=>setScript(e.target.value)}/><small>{script.length}/4000</small></label>
    <label>{t('Delivery')}<select className="os-ui-input" value={delivery} disabled={locked} onChange={e=>setDelivery(e.target.value as SpeechInput['delivery'])}>{(['neutral','calm','energetic'] as const).map(v=><option key={v} value={v}>{t(v)}</option>)}</select></label>
    <label>{t('Speaking speed')}<select className="os-ui-input" value={speed} disabled={locked} onChange={e=>setSpeed(Number(e.target.value))}>{[.8,.9,1,1.1,1.2].map(v=><option key={v} value={v}>{v}×</option>)}</select></label>
    <label className="speech-dialog__consent"><input type="checkbox" checked={approved} disabled={locked} onChange={e=>setApproved(e.target.checked)}/>{t('Send this script to the selected paid API and generate once. Provider charges may apply even if cancelled.')}</label>
    <Button variant="primary" disabled={locked||loading||!connection||!voiceId||!script.trim()||!approved} onClick={()=>void generate()}>{t('Generate voice')}</Button>
    {generating&&<p role="status">{t('Generating voice…')}</p>}
    {generating&&<Button disabled={busy} onClick={()=>void cancel()}>{t('Cancel')}</Button>}
    {job?.error&&<p role="alert">{t(job.error)}</p>}
    {job?.previewUrl&&job.status!=='cancelled'&&<section className="production-studio__form"><strong>{t('AI-generated voice — listen before using')}</strong><audio controls preload="metadata" src={job.previewUrl} aria-label={t('Voice preview')}/>
      <details><summary>{t('Source script and voice')}</summary><p className="speech-dialog__script">{generatedFrom}</p></details>
      {job.transcript&&<details><summary>{t('Generated transcript')}</summary><p>{job.transcript}</p></details>}
      <Button disabled={busy||!!savedId} onClick={()=>void save()}>{t(savedId?'Voice saved':'Save voice to project')}</Button>
      {savedId&&<Button disabled={!assetReady||editor.isBusy} onClick={()=>editor.placeAssetOnTimeline(savedId)}>{t('Add voice to timeline')}</Button>}
    </section>}
    {error&&<p role="alert">{t(error)}</p>}
  </div>;
}
