import { useEffect, useRef, useState } from 'react';
import { SPEECH_PROVIDERS, type SpeechConfigure, type SpeechConnection, type SpeechProvider } from '../../shared/speechGeneration';
import { Button, Input } from '../components/ui';
import { useI18n } from './i18n';
export function SpeechGenerationSettings({visible}: {readonly visible:boolean}) {
  const {t}=useI18n();
  const [connections,setConnections]=useState<readonly SpeechConnection[]>([]);
  const [provider,setProvider]=useState<SpeechProvider>('openai_tts');
  const [key,setKey]=useState(''); const [busy,setBusy]=useState(false); const [error,setError]=useState('');
  const revision=useRef(0);
  useEffect(()=>{const id=++revision.current;setKey('');setBusy(false);
    if(visible) void window.videoTool.speechConnections().then(result=>{if(id===revision.current){if(result.ok)setConnections(result.value);else setError(result.error.message);}}).catch(()=>{if(id===revision.current)setError('Could not load speech API connections.');});
    return()=>{revision.current++;};
  },[visible]);
  async function configure(input:SpeechConfigure) {
    if(busy)return;const id=revision.current;setBusy(true);setError('');setKey('');
    try {const result=await window.videoTool.speechConfigure(input);if(id===revision.current){if(result.ok)setConnections(result.value);else setError(result.error.message);}}
    catch{if(id===revision.current)setError('Could not save the speech API connection.');}
    finally{if(id===revision.current)setBusy(false);}
  }
  return <section className="production-studio__form">
    <p>{t('Speech APIs use separate paid API keys. ChatGPT login is not an API subscription. Keys stay in the desktop credential store; only approved scripts are sent to the chosen provider.')}</p>
    {(Object.keys(SPEECH_PROVIDERS) as SpeechProvider[]).map(id=><div className="production-studio__card" key={id}>
      <strong>{SPEECH_PROVIDERS[id].label}</strong><span>{SPEECH_PROVIDERS[id].model}</span>
      <span>{t(connections.some(c=>c.provider===id)?'Connected':'Not connected')}</span>
      {connections.some(c=>c.provider===id)&&<Button disabled={busy} onClick={()=>void configure({kind:'disconnect',provider:id})}>{t('Disconnect')}</Button>}
    </div>)}
    <form className="production-studio__form" onSubmit={event=>{event.preventDefault();if(key.trim())void configure({kind:'connect',provider,apiKey:key});}}>
      <label>{t('Provider')}<select className="os-ui-input" value={provider} disabled={busy} onChange={event=>{setProvider(event.target.value as SpeechProvider);setKey('');setError('');}}>{(Object.keys(SPEECH_PROVIDERS) as SpeechProvider[]).map(id=><option key={id} value={id}>{SPEECH_PROVIDERS[id].label}</option>)}</select></label>
      <label>{t('API key')}<Input type="password" autoComplete="off" required maxLength={4096} value={key} disabled={busy} onChange={event=>setKey(event.target.value)}/></label>
      <Button variant="primary" type="submit" disabled={busy||!key.trim()}>{t('Save API key')}</Button>
    </form>{error&&<p role="alert">{t(error)}</p>}
  </section>;
}
