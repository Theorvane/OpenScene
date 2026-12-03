import { useEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import type { ProviderQuotaWindow, ProviderUsageSnapshot } from '../../shared/providerUsage';
import { LOCAL_CHAT_MODEL_IDS, type LocalChatRuntime } from '../../shared/agentChat';
import { LLM_PROVIDERS, isProviderConnected } from '../../shared/llmProviders';
import { formatTokenCount } from '../../shared/agentChatUsage';
import { useLlmModel } from './LlmProviderContext';
import { useChatGptAuth } from './ChatGptAuthContext';
import { useAgentChat } from './AgentChatContext';
import { useI18n } from './i18n';
import { Button } from '../components/ui';

function RefreshIcon(): ReactElement {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1"/></svg>;
}

const CLI_LABELS = { codex: 'Codex CLI', 'claude-code': 'Claude Code', agy: 'Antigravity CLI', opencode: 'OpenCode CLI' } as const;
type UsageRow = { id: string; label: string; windows?: readonly ProviderQuotaWindow[]; cli?: boolean };

/** Account quota and per-request token observations are deliberately separate. */
export function ProviderUsageBar({ onManageAccounts }: { readonly onManageAccounts?: () => void } = {}): ReactElement {
  const { t } = useI18n();
  const { credentialStatus, accountRevision } = useLlmModel();
  const { isConnected } = useChatGptAuth();
  const { isBusy, localChatRuntime } = useAgentChat();
  const [snapshot, setSnapshot] = useState<ProviderUsageSnapshot | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<'detail' | 'summary'>('detail');
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const metricsTrigger = useRef<HTMLButtonElement>(null);
  const lastTrigger = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLElement>(null);
  const providers = LLM_PROVIDERS.filter(provider => isProviderConnected(provider.id, credentialStatus));
  useEffect(() => { setSnapshot(null); }, [accountRevision, isConnected]);
  useEffect(() => {
    let live = true;
    let inFlight = false;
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
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const dismissOutside = (event: PointerEvent): void => {
      if (!(event.target instanceof Node) || panel.current?.contains(event.target) || trigger.current?.contains(event.target) || metricsTrigger.current?.contains(event.target)) return;
      setOpen(false);
    };
    const dismissWithEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      lastTrigger.current?.focus();
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', dismissWithEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('keydown', dismissWithEscape);
    };
  }, [open]);
  const recent = (id: string): string => {
    const request = snapshot?.recentRequests[id];
    return request ? `${t('최근 요청')} ${formatTokenCount(request.totalTokens)} tok` : t('사용량 미제공');
  };
  const refresh = (): void => setRevision(value => value + 1);
  const toggle = (source: HTMLButtonElement): void => {
    lastTrigger.current = source;
    setOpen(value => !value);
  };
  const rows: UsageRow[] = providers.map(provider => ({ id: provider.id, label: provider.label + (provider.id === 'openai' ? ' API' : '') }));
  if (isConnected) rows.unshift({ id: 'codex', label: 'Codex', windows: snapshot?.codex?.windows ?? [] });
  for (const runtime of Object.keys(CLI_LABELS) as LocalChatRuntime[]) {
    const id = LOCAL_CHAT_MODEL_IDS[runtime];
    const windows = snapshot?.cliQuotas?.[runtime];
    if (windows?.length || snapshot?.recentRequests[id] || runtime === localChatRuntime) {
      rows.push({ id, label: CLI_LABELS[runtime], cli: true, ...(windows?.length ? { windows } : {}) });
    }
  }
  const windowLabel = (window: ProviderQuotaWindow): string => {
    if (window.label) return window.label;
    if (window.windowSeconds === undefined) return t('한도');
    const hours = window.windowSeconds / 3600;
    return hours >= 24 ? `${hours / 24}d` : `${hours}h`;
  };
  const formatPercent = (percent: number): string => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(percent) + '%';
  const popup = open && createPortal(
    <section ref={panel} id="provider-usage-panel" className="provider-usage-panel" role="dialog"
      aria-labelledby="provider-usage-title" aria-busy={busy} tabIndex={-1}>
      <header className="provider-usage-panel__header">
        <h2 id="provider-usage-title">{t('Usage')}</h2>
        <Button type="button" variant="ghost" size="icon" className="provider-usage-bar__refresh" disabled={busy}
          aria-label={t('사용량 새로고침')} onClick={refresh}><RefreshIcon /></Button>
      </header>
      <div className="provider-usage-panel__views" role="group" aria-label={t('Usage display')}>
        <Button size="sm" variant="navigation" aria-pressed={view === 'detail'} onClick={() => setView('detail')}>{t('Usage details')}</Button>
        <Button size="sm" variant="navigation" aria-pressed={view === 'summary'} onClick={() => setView('summary')}>{t('Compact usage')}</Button>
      </div>
      <div className="provider-usage-panel__accounts">
        {rows.map(row => {
          const request = snapshot?.recentRequests[row.id];
          return <div className="provider-usage-panel__account" key={row.id}>
            <strong>{row.label}</strong>
            {row.windows?.length === 0 && <span>{busy ? t('조회 중') : t('한도 확인 불가')}</span>}
            {(!row.windows || request) && <span>{recent(row.id)}</span>}
            {view === 'detail' && request && <time dateTime={new Date(request.reportedAt).toISOString()}>{new Date(request.reportedAt).toLocaleString()}</time>}
            {row.windows?.map((window, index) => <div className="provider-usage-panel__quota" key={index}>
              <span>{windowLabel(window)}</span><meter min={0} max={100} value={window.usedPercent} aria-label={`${row.label} ${windowLabel(window)} ${t('사용 비율')}`} />
              <span>{formatPercent(window.usedPercent)}</span>
              {view === 'detail' && window.resetsAt !== undefined && <time dateTime={new Date(window.resetsAt).toISOString()}>
                {t('초기화')} {new Date(window.resetsAt).toLocaleString()}
              </time>}
            </div>)}
          </div>;
        })}
        {rows.length === 0 && <p>{t('공급자 연결 필요')}</p>}
        {failed && <p role="status">{t('사용량 조회 실패')}</p>}
      </div>
      {onManageAccounts && <Button variant="ghost" className="provider-usage-panel__manage"
        onClick={() => { setOpen(false); onManageAccounts(); }}>{t('Manage provider accounts')}<span aria-hidden="true">›</span></Button>}
    </section>, document.body);
  return <footer className="provider-usage-bar" aria-label={t('공급자 사용량')} aria-busy={busy}>
    <Button ref={trigger} type="button" variant="ghost" size="sm" className="provider-usage-bar__label"
      aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? 'provider-usage-panel' : undefined} onClick={event => toggle(event.currentTarget)}>{t('Usage')}</Button>
    <button ref={metricsTrigger} type="button" className="provider-usage-bar__providers" title={t('Usage details')}
      aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? 'provider-usage-panel' : undefined} onClick={event => toggle(event.currentTarget)}>
      {rows.map(row => <span className="provider-usage-bar__provider" key={row.id}>
        <span className="provider-usage-bar__name">{row.label}</span>
        {row.windows?.length ? (row.cli ? row.windows.slice(0, 1) : row.windows).map((window, index) => {
          const label = windowLabel(window);
          const reset = window.resetsAt === undefined ? '' : new Date(window.resetsAt).toLocaleString();
          return <span className="provider-usage-bar__window" key={index} title={reset ? `${t('초기화')} ${reset}` : t('초기화 시간 미제공')}>
            <span>{label}</span><meter min={0} max={100} value={window.usedPercent} aria-label={`${row.label} ${label} ${t('사용 비율')}`} />
            <span>{formatPercent(window.usedPercent)}</span>
            {window.resetsAt !== undefined && <time dateTime={new Date(window.resetsAt).toISOString()}>{t('초기화')} {new Date(window.resetsAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>}
          </span>;
        }) : <span className="provider-usage-bar__detail">{row.windows ? (busy ? t('조회 중') : t('한도 확인 불가')) : recent(row.id)}</span>}
      </span>)}
      {rows.length === 0 && <span className="provider-usage-bar__detail">{t('공급자 연결 필요')}</span>}
      {failed && <span className="provider-usage-bar__detail">{t('사용량 조회 실패')}</span>}
    </button>
    <button type="button" className="provider-usage-bar__refresh desktop-icon-button" disabled={busy}
      aria-label={t('사용량 새로고침')} title={t('사용량 새로고침')} onClick={refresh}>
      <RefreshIcon />
    </button>
    {popup}
  </footer>;
}
