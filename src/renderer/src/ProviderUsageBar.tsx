import { useEffect, useState, type ReactElement } from 'react';
import type { ProviderUsageSnapshot } from '../../shared/providerUsage';
import { LLM_PROVIDERS, isProviderConnected } from '../../shared/llmProviders';
import { formatTokenCount } from '../../shared/agentChatUsage';
import { useLlmModel } from './LlmProviderContext';
import { useChatGptAuth } from './ChatGptAuthContext';
import { useAgentChat } from './AgentChatContext';
import { useI18n } from './i18n';

/** Account quota and per-request token observations are deliberately separate. */
export function ProviderUsageBar(): ReactElement {
  const { t } = useI18n();
  const { credentialStatus, accountRevision } = useLlmModel();
  const { isConnected } = useChatGptAuth();
  const { isBusy } = useAgentChat();
  const [snapshot, setSnapshot] = useState<ProviderUsageSnapshot | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const providers = LLM_PROVIDERS.filter(provider => isProviderConnected(provider.id, credentialStatus));
  useEffect(() => {
    let live = true;
    let inFlight = false;
    setSnapshot(null);
    const read = async (): Promise<void> => {
      if (inFlight || document.visibilityState === 'hidden') return;
      inFlight = true; setBusy(true);
      try {
        const result = await window.videoTool.getProviderUsage();
        if (live) { setSnapshot(result.ok ? result.value : null); setFailed(!result.ok); }
      } catch { if (live) { setSnapshot(null); setFailed(true); } }
      finally { inFlight = false; if (live) setBusy(false); }
    };
    void read();
    const timer = window.setInterval(() => { void read(); }, 60_000);
    const onVisibility = (): void => { if (document.visibilityState === 'visible') void read(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { live = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [accountRevision, isConnected, isBusy, revision]);
  const recent = (id: string): string => {
    const request = snapshot?.recentRequests[id];
    return request ? `${t('최근 요청')} ${formatTokenCount(request.totalTokens)} tok` : t('사용량 미제공');
  };
  return <footer className="provider-usage-bar" aria-label={t('공급자 사용량')} aria-busy={busy}>
    <span className="provider-usage-bar__label">{t('사용')}</span>
    <div className="provider-usage-bar__providers">
      {isConnected && <div className="provider-usage-bar__provider" title={t('Codex 계정 한도 · 사용 비율')}>
        <span className="provider-usage-bar__name">Codex</span>
        {snapshot?.codex?.state === 'available' ? snapshot.codex.windows.map((window, index) => {
          const hours = window.windowSeconds === undefined ? null : window.windowSeconds / 3600;
          const label = hours === null ? t('한도') : hours >= 24 ? `${hours / 24}d` : `${hours}h`;
          const reset = window.resetsAt === undefined ? '' : new Date(window.resetsAt).toLocaleString();
          return <span className="provider-usage-bar__window" key={index} title={reset ? `${t('초기화')} ${reset}` : t('초기화 시간 미제공')}>
            <span>{label}</span><meter min={0} max={100} value={window.usedPercent} aria-label={`Codex ${label} ${t('사용 비율')}`} />
            <span>{Math.round(window.usedPercent)}%</span>
            {window.resetsAt !== undefined && <time dateTime={new Date(window.resetsAt).toISOString()}>{t('초기화')} {new Date(window.resetsAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>}
          </span>;
        }) : <span className="provider-usage-bar__detail">{busy ? t('조회 중') : t('한도 확인 불가')}</span>}
      </div>}
      {providers.map(provider => <div className="provider-usage-bar__provider" key={provider.id}
        title={t('이 앱에서 관측한 최근 완료 요청입니다. 계정 총사용량이나 구독 한도가 아닙니다.')}>
        <span className="provider-usage-bar__name">{provider.label}{provider.id === 'openai' ? ' API' : ''}</span>
        <span className="provider-usage-bar__detail">{recent(provider.id)}</span>
      </div>)}
      {!isConnected && providers.length === 0 && <span className="provider-usage-bar__detail">{t('공급자 연결 필요')}</span>}
      {failed && <span className="provider-usage-bar__detail">{t('사용량 조회 실패')}</span>}
    </div>
    <button type="button" className="provider-usage-bar__refresh desktop-icon-button" disabled={busy}
      aria-label={t('사용량 새로고침')} title={t('사용량 새로고침')} onClick={() => setRevision(value => value + 1)}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1"/></svg>
    </button>
  </footer>;
}
