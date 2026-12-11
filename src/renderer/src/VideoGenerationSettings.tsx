import { useEffect, useState, type ReactElement } from 'react';
import {
  GOOGLE_FLOW_BROWSER_VISIBILITIES,
  type GoogleFlowBrowserVisibility,
  type GoogleFlowStatus
} from '../../shared/googleFlow';
import {
  VIDEO_GENERATION_API_PROVIDER_IDS,
  VIDEO_GENERATION_PROVIDERS,
  type ConfigureVideoGeneration,
  type VideoGenerationApiProviderId,
  type VideoGenerationConnection
} from '../../shared/videoGeneration';
import { Button, Input } from '../components/ui';
import { useI18n } from './i18n';

export function VideoGenerationSettings({ visible }: { readonly visible: boolean }): ReactElement {
  const { t } = useI18n();
  const [connections, setConnections] = useState<readonly VideoGenerationConnection[]>([]);
  const [provider, setProvider] = useState<VideoGenerationApiProviderId>('byteplus');
  const [apiKey, setApiKey] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [flowStatus, setFlowStatus] = useState<GoogleFlowStatus | null>(null);
  const [flowBusy, setFlowBusy] = useState<'loading' | 'installing' | 'login' | 'saving' | null>(null);
  const [flowError, setFlowError] = useState('');
  const [flowNotice, setFlowNotice] = useState('');
  const [flowVisibility, setFlowVisibility] = useState<GoogleFlowBrowserVisibility>('auto');
  const [flowProjectId, setFlowProjectId] = useState('');
  const [flowMaxCredits, setFlowMaxCredits] = useState('');

  const syncFlowFields = (status: GoogleFlowStatus): void => {
    setFlowStatus(status);
    setFlowVisibility(status.settings.browserVisibility);
    setFlowProjectId(status.settings.projectId ?? '');
    setFlowMaxCredits(status.settings.maxCredits !== undefined ? String(status.settings.maxCredits) : '');
  };

  const refreshConnections = async (): Promise<void> => {
    const response = await window.videoTool?.listVideoGenerationConnections?.();
    if (response?.ok) setConnections(response.value);
    else if (response) setError(response.error.message);
  };

  const refreshFlow = async (): Promise<void> => {
    if (!window.videoTool?.getGoogleFlowStatus) return;
    setFlowBusy('loading');
    setFlowError('');
    try {
      const response = await window.videoTool.getGoogleFlowStatus();
      if (response.ok) syncFlowFields(response.value);
      else setFlowError(response.error.message);
    } catch {
      setFlowError('Could not check Google Flow status.');
    } finally {
      setFlowBusy(null);
    }
  };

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

    if (window.videoTool?.getGoogleFlowStatus) {
      setFlowBusy('loading');
      setFlowError('');
      void window.videoTool.getGoogleFlowStatus().then(response => {
        if (!active) return;
        if (response.ok) syncFlowFields(response.value);
        else setFlowError(response.error.message);
      }).catch(() => {
        if (active) setFlowError('Could not check Google Flow status.');
      }).finally(() => {
        if (active) setFlowBusy(null);
      });
    }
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

  const installFlow = async (): Promise<void> => {
    if (!window.videoTool?.installGoogleFlow || flowBusy) return;
    setFlowBusy('installing');
    setFlowError('');
    setFlowNotice('');
    try {
      const response = await window.videoTool.installGoogleFlow();
      if (response.ok) {
        syncFlowFields(response.value);
        setFlowNotice('gflow-cli and Playwright Chromium are installed. Sign in with Chrome next.');
      } else {
        setFlowError(response.error.message);
      }
    } catch {
      setFlowError('Could not install gflow-cli.');
    } finally {
      setFlowBusy(null);
    }
  };

  const loginFlow = async (): Promise<void> => {
    if (!window.videoTool?.loginGoogleFlow || flowBusy) return;
    setFlowBusy('login');
    setFlowError('');
    setFlowNotice('');
    try {
      const response = await window.videoTool.loginGoogleFlow();
      if (response.ok) {
        syncFlowFields(response.value);
        setFlowNotice(response.value.authenticated ? 'Signed in to Google Flow.' : (response.value.message ?? 'Sign in to Google Flow in Chrome.'));
        await refreshConnections();
      } else {
        setFlowError(response.error.message);
      }
    } catch {
      setFlowError('Google Flow sign-in did not complete.');
    } finally {
      setFlowBusy(null);
    }
  };

  const saveFlowSettings = async (): Promise<void> => {
    if (!window.videoTool?.updateGoogleFlowSettings || flowBusy) return;
    const rawCap = flowMaxCredits.trim();
    let maxCredits: number | null = null;
    if (rawCap.length > 0) {
      const numeric = Number(rawCap);
      if (!Number.isInteger(numeric) || numeric < 1 || numeric > 10000) {
        setFlowError('Enter a credit cap between 1 and 10000, or leave it blank.');
        return;
      }
      maxCredits = numeric;
    }
    setFlowBusy('saving');
    setFlowError('');
    setFlowNotice('');
    try {
      const response = await window.videoTool.updateGoogleFlowSettings({
        browserVisibility: flowVisibility,
        projectId: flowProjectId.trim() || null,
        maxCredits
      });
      if (response.ok) {
        syncFlowFields(response.value);
        setFlowNotice('Google Flow settings saved.');
      } else {
        setFlowError(response.error.message);
      }
    } catch {
      setFlowError('Could not save Google Flow settings.');
    } finally {
      setFlowBusy(null);
    }
  };

  return <section className="publishing-settings production-studio__form">
    <div className="production-studio__card production-studio__form">
      <div className="publishing-settings__account">
        <div>
          <strong>{t('Google Flow (Ultra / Flow credits)')}</strong>
          <div>{t('Veo 3.1 Lite · Lower Priority (0 credits on Ultra) · Omni 1.2 Flash · Nano Banana (0 credits)')}</div>
          <div role="status">
            {flowBusy === 'loading'
              ? t('Checking Google Flow status...')
              : flowBusy === 'installing'
                ? t('Installing gflow-cli and Chromium...')
                : flowBusy === 'login'
                  ? t('Waiting for Google Chrome sign-in...')
                  : !flowStatus
                    ? t('Google Flow status unavailable.')
                    : !flowStatus.installed
                      ? t(flowStatus.message ?? 'gflow-cli is not installed.')
                      : flowStatus.authenticated
                        ? (flowStatus.credits !== undefined && flowStatus.credits !== null
                          ? t('Connected ({account}) · {credits} Flow credits', {
                            account: flowStatus.userEmail || flowStatus.settings.profile,
                            credits: flowStatus.credits
                          })
                          : t('Connected ({account})', { account: flowStatus.userEmail || flowStatus.settings.profile }))
                        : t(flowStatus.message ?? 'Sign in with Chrome to use your Google Flow credits.')}
          </div>
          {flowStatus?.creditsError && <div role="status">{t(flowStatus.creditsError)}</div>}
        </div>
        <div className="production-studio__cards">
          {flowStatus && !flowStatus.installed && flowStatus.uvAvailable && (
            <Button size="sm" variant="primary" disabled={flowBusy !== null} onClick={() => void installFlow()}>
              {t('Install gflow-cli')}
            </Button>
          )}
          {flowStatus?.installed && (
            <Button size="sm" variant={flowStatus.authenticated ? 'default' : 'primary'} disabled={flowBusy !== null} onClick={() => void loginFlow()}>
              {t(flowStatus.authenticated ? 'Sign in again' : 'Sign in with Chrome')}
            </Button>
          )}
          <Button size="sm" disabled={flowBusy !== null} onClick={() => void refreshFlow()}>
            {t('Refresh status')}
          </Button>
        </div>
      </div>

      {flowStatus?.installed && (
        <form className="production-studio__form" onSubmit={event => {
          event.preventDefault();
          void saveFlowSettings();
        }}>
          <label>{t('Browser mode')}
            <select className="os-ui-input" value={flowVisibility} disabled={flowBusy !== null}
              onChange={event => setFlowVisibility(event.target.value as GoogleFlowBrowserVisibility)}>
              {GOOGLE_FLOW_BROWSER_VISIBILITIES.map(mode => (
                <option key={mode} value={mode}>
                  {t(mode === 'auto' ? 'Auto (headless when supported)' : 'Always show Chrome window')}
                </option>
              ))}
            </select>
          </label>
          <label>{t('Default credit cap (optional)')}
            <Input type="number" min={1} max={10000} value={flowMaxCredits} disabled={flowBusy !== null}
              placeholder={t('No limit')} onChange={event => setFlowMaxCredits(event.target.value)} />
          </label>
          <label>{t('Default Flow project URL or ID (optional)')}
            <Input value={flowProjectId} maxLength={512} disabled={flowBusy !== null}
              placeholder="https://flow.google.com/project/..." onChange={event => setFlowProjectId(event.target.value)} />
          </label>
          <Button type="submit" size="sm" disabled={flowBusy !== null}>{t('Save Flow settings')}</Button>
        </form>
      )}
      <p>{t('Unofficial local automation via gflow-cli using your signed-in Chrome session. Videos spend Flow credits; Nano Banana images use 0 Flow credits.')}</p>
      {flowNotice && <p role="status">{t(flowNotice)}</p>}
      {flowError && <p role="alert">{t(flowError)}</p>}
    </div>

    {VIDEO_GENERATION_API_PROVIDER_IDS.map(id => {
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
        setProvider(event.target.value as VideoGenerationApiProviderId);
        setApiKey(''); setLabel(''); setError('');
      }}>
        {VIDEO_GENERATION_API_PROVIDER_IDS.map(id => <option key={id} value={id}>{VIDEO_GENERATION_PROVIDERS[id].label}</option>)}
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
