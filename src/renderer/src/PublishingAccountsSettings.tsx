import { useEffect, useState, type ReactElement } from 'react';
import { PUBLISH_PLATFORMS, type PublishAccount, type PublishPlatform } from '../../shared/publishing';
import { Button, Input } from '../components/ui';
import { useI18n } from './i18n';

export function PublishingAccountsSettings(): ReactElement {
  const { t } = useI18n();
  const [accounts, setAccounts] = useState<readonly PublishAccount[]>([]);
  const [platform, setPlatform] = useState<PublishPlatform>('youtube');
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void window.videoTool.listPublishingAccounts().then(result => {
      if (!live) return;
      if (result.ok) setAccounts(result.value);
      else setError(result.error.message);
    }).catch(() => { if (live) setError('Could not load publishing accounts.'); });
    return () => { live = false; };
  }, []);
  const connect = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await window.videoTool.connectPublishingAccount(platform === 'instagram'
        ? { platform, accessToken: secret, instagramAccountId: clientId }
        : { platform, clientId, clientSecret: secret });
      if (response.ok) {
        setAccounts(current => [...current.filter(item => item.platform !== platform), response.value]);
        setSecret('');
      } else {
        setError(response.error.message);
      }
    } catch {
      setError('Could not connect the publishing account.');
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async (id: PublishPlatform): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      const response = await window.videoTool.disconnectPublishingAccount(id);
      if (response.ok) setAccounts(current => current.filter(item => item.platform !== id));
      else setError(response.error.message);
    } catch {
      setError('Could not disconnect the publishing account.');
    } finally {
      setBusy(false);
    }
  };
  return <div className="publishing-settings production-studio__form">
    {PUBLISH_PLATFORMS.map(item => {
      const account = accounts.find(candidate => candidate.platform === item.id);
      return <div className="production-studio__card publishing-settings__account" key={item.id}>
        <div><strong>{item.label}</strong><div>{account?.label ?? t('Not connected')}</div></div>
        {account && <Button size="sm" disabled={busy} onClick={() => void disconnect(item.id)}>{t('Disconnect')}</Button>}
      </div>;
    })}
    <form className="production-studio__form" onSubmit={event => { event.preventDefault(); void connect(); }}>
      <label>{t('Platform')}<select className="os-ui-input" value={platform} disabled={busy} onChange={event => {
        setPlatform(event.target.value as PublishPlatform); setClientId(''); setSecret(''); setError('');
      }}>
        {PUBLISH_PLATFORMS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
      <p>{t(platform === 'instagram' ? 'Use Facebook Login for Business and a user access token with publishing permission for the linked Instagram professional account.'
        : platform === 'youtube' ? 'Use a Google Cloud Desktop OAuth client with YouTube Data API enabled.'
        : 'Use a TikTok Desktop developer app with Login Kit and video.upload. Register http://127.0.0.1:*/callback/ as its redirect URI.')}</p>
      {platform === 'youtube' && <p>{t('YouTube may restrict uploads from unaudited apps to private visibility.')}</p>}
      <label>{t(platform === 'instagram' ? 'Instagram account ID' : platform === 'tiktok' ? 'Client key' : 'Client ID')}
        <Input required maxLength={platform === 'instagram' ? 32 : 512} value={clientId} disabled={busy}
          onChange={event => setClientId(event.target.value)} /></label>
      <label>{t(platform === 'instagram' ? 'Facebook user access token' : 'Client secret')}
        <Input type="password" required maxLength={platform === 'instagram' ? 8192 : 512} value={secret} disabled={busy}
          autoComplete="off" onChange={event => setSecret(event.target.value)} /></label>
      <Button type="submit" variant="primary" disabled={busy}>{t(busy ? 'Waiting for account connection' : 'Connect account')}</Button>
    </form>
    {error && <p role="alert">{t(error)}</p>}
  </div>;
}
