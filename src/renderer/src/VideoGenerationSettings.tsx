import { useEffect, useState, type ReactElement } from 'react';
import { VIDEO_GENERATION_PROVIDER_IDS, VIDEO_GENERATION_PROVIDERS,
  type ConfigureVideoGeneration, type VideoGenerationConnection, type VideoGenerationProviderId } from '../../shared/videoGeneration';
import { Button, Input } from '../components/ui';
import { useI18n } from './i18n';

export function VideoGenerationSettings({ visible }: { readonly visible: boolean }): ReactElement {
  const { t } = useI18n();
  const [connections, setConnections] = useState<readonly VideoGenerationConnection[]>([]);
  const [provider, setProvider] = useState<VideoGenerationProviderId>('byteplus');
  const [apiKey, setApiKey] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!visible) {
      setApiKey('');
      return;
    }
    let active = true;
    void window.videoTool?.listVideoGenerationConnections?.().then(response => {
      if (!active) return;
      if (response.ok) setConnections(response.value);
      else setError(response.error.message);
    }).catch(() => { if (active) setError('Could not load video generation connections.'); });
    return () => { active = false; };
  }, [visible]);
  const configure = async (request: ConfigureVideoGeneration): Promise<void> => {
    setError('');
    setBusy(true);
    try {
      const response = await window.videoTool.configureVideoGeneration(request);
      if (response.ok) {
        setConnections(response.value);
        setApiKey('');
      } else setError(response.error.message);
    } catch {
      setError('Could not save the video generation connection.');
    } finally {
      setBusy(false);
    }
  };

  return <section className="publishing-settings production-studio__form">
    {VIDEO_GENERATION_PROVIDER_IDS.map(id => {
      const connection = connections.find(item => item.provider === id);
      const entry = VIDEO_GENERATION_PROVIDERS[id];
      return <div key={id} className="production-studio__card publishing-settings__account">
        <div><strong>{entry.label}</strong><div>{entry.models.map(model => model.label).join(' · ')}</div>
          <div>{connection ? t('API key saved for {label}', { label: connection.label }) : t('Not connected')}</div></div>
        {connection && <Button size="sm" disabled={busy} onClick={() => void configure({ kind: 'disconnect', provider: id })}>{t('Disconnect')}</Button>}
      </div>;
    })}
    <form className="production-studio__form" onSubmit={event => {
      event.preventDefault();
      if (apiKey.trim() && !busy) void configure({ kind: 'connect', provider, apiKey, label });
    }}>
      <label>{t('Provider')}<select className="os-ui-input" value={provider} disabled={busy} onChange={event => {
        setProvider(event.target.value as VideoGenerationProviderId);
        setApiKey(''); setLabel(''); setError('');
      }}>
        {VIDEO_GENERATION_PROVIDER_IDS.map(id => <option key={id} value={id}>{VIDEO_GENERATION_PROVIDERS[id].label}</option>)}
      </select></label>
      <label>{t('Connection label')}<Input value={label} maxLength={80} disabled={busy}
        onChange={event => setLabel(event.target.value)} /></label>
      <label>{t('API key')}<Input type="password" autoComplete="off" required maxLength={4096} value={apiKey} disabled={busy}
        onChange={event => setApiKey(event.target.value)} /></label>
      <Button type="submit" variant="primary" disabled={busy || !apiKey.trim()}>{t('Save API key')}</Button>
    </form>
    {error && <p role="alert">{t(error)}</p>}
  </section>;
}
