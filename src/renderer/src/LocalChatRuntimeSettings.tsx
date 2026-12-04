import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { AGY_CHAT_UNAVAILABLE, OPENCODE_CHAT_UNAVAILABLE } from '../../shared/agentChat';
import type { LocalChatRuntime, LocalChatRuntimeAction, LocalChatRuntimeStatus } from '../../shared/agentChat';
import { Button } from '../components/ui';
import { useI18n } from './i18n';

export const PROVIDER_LOCAL_RUNTIMES: Readonly<Partial<Record<string, { id: LocalChatRuntime; name: string }>>> = {
  openai: { id: 'codex', name: 'Codex CLI' },
  anthropic: { id: 'claude-code', name: 'Claude Code' },
  google_gemini: { id: 'agy', name: 'Antigravity CLI' }
};

const STATUS_LABELS: Record<LocalChatRuntimeStatus, string> = {
  'not-installed': 'CLI not installed', 'sign-in-required': 'Sign-in required', connected: 'Connected', unknown: 'Check CLI connection'
};

export function LocalChatRuntimeSettings({ runtime, name, visible }: {
  readonly runtime: LocalChatRuntime;
  readonly name: string;
  readonly visible: boolean;
}): ReactElement {
  const { t } = useI18n();
  const [status, setStatus] = useState<LocalChatRuntimeStatus | null>(null);
  const [busy, setBusy] = useState<LocalChatRuntimeAction | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const pending = useRef(false);

  const request = useCallback(async (action: LocalChatRuntimeAction) => {
    if (pending.current || typeof window.videoTool?.localChatRuntime !== 'function') return;
    pending.current = true;
    setBusy(action);
    if (action !== 'status') setMessage(null);
    try {
      const result = await window.videoTool.localChatRuntime(runtime, action);
      if (!result.ok) {
        setMessage({ text: result.error.message, error: true });
      } else if (action === 'connect') {
        setMessage({ text: 'Complete sign-in in the terminal or browser, then return here.', error: false });
      } else {
        setStatus(result.value);
        if (result.value === 'connected') setMessage(null);
      }
    } catch {
      setMessage({ text: 'Could not check or update the local CLI.', error: true });
    } finally {
      pending.current = false;
      setBusy(null);
    }
  }, [runtime]);

  useEffect(() => {
    if (!visible || (runtime === 'opencode' || runtime === 'agy')) return;
    const refresh = (): void => { void request('status'); };
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [request, visible, runtime]);

  return <div className="settings-list__row">
    <div className="settings-list__main settings-list__main--stacked">
      <span className="settings-list__name">{name}</span>
      <span className="settings-list__note" role="status">{(runtime === 'opencode' || runtime === 'agy') ? t(runtime === 'agy' ? AGY_CHAT_UNAVAILABLE : OPENCODE_CHAT_UNAVAILABLE) : t(busy === 'install' ? 'Installing CLI…' : busy === 'status' || status === null ? 'Checking CLI…' : STATUS_LABELS[status])}</span>
      {message && <span className="settings-list__note" role={message.error ? 'alert' : 'status'}>{t(message.text)}</span>}
    </div>
    <div className="settings-list__actions">
      <Button size="sm" variant="ghost" disabled={busy !== null || (runtime === 'opencode' || runtime === 'agy')} onClick={() => void request('status')}>{t('Refresh CLI status')}</Button>
      {status === 'not-installed' ? <Button size="sm" disabled={busy !== null || (runtime === 'opencode' || runtime === 'agy')} onClick={() => void request('install')}>{t('Install CLI')}</Button>
        : status !== null && <Button size="sm" disabled={busy !== null || (runtime === 'opencode' || runtime === 'agy')} onClick={() => void request('connect')}>{t(status === 'connected' ? 'Sign in again' : 'Connect CLI')}</Button>}
    </div>
  </div>;
}
