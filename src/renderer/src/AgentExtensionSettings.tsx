import { useEffect, useState, type ReactElement } from 'react';
import type { AgentExtensionAction, AgentExtensionSummary } from '../../shared/agentExtensions';
import { Button, Input } from '../components/ui';
import { useI18n } from './i18n';

export function AgentExtensionSettings(): ReactElement {
  const { t } = useI18n();
  const [entries, setEntries] = useState<readonly AgentExtensionSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const update = async (action: AgentExtensionAction): Promise<boolean> => {
    setBusy(true);
    setError('');
    try {
      const response = await window.videoTool.agentExtensions(action);
      if (!response.ok) {
        setError(response.error.message);
        return false;
      }
      setEntries(response.value);
      return true;
    } catch {
      setError('Could not update agent extensions.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { void update({ kind: 'list' }); }, []);

  const renderEntry = (entry: AgentExtensionSummary): ReactElement => {
    const builtIn = entry.kind === 'skill' && entry.builtIn;
    return <div className="settings-list__row" key={entry.id}>
      <div className="settings-list__main settings-list__main--stacked">
        <span className="settings-list__name">{entry.name}</span>
        <span className="settings-list__note">{entry.kind === 'mcp' ? entry.url : entry.description ? t(entry.description) : 'SKILL.md'}</span>
      </div>
      {builtIn ? <span className="settings-list__note">{t('Built-in')}</span>
        : <Button variant="ghost" disabled={busy} onClick={() => void update({ kind: 'remove', id: entry.id })}>{t('Remove extension')}</Button>}
    </div>;
  };

  return <div className="settings-list">
    <div className="settings-list__row">
      <div className="settings-list__main settings-list__main--stacked">
        <span className="settings-list__name">{t('Skills')}</span>
        <span className="settings-list__note">{t('Import a SKILL.md file and ask the agent to use it by name.')}</span>
      </div>
      <Button disabled={busy} onClick={() => void update({ kind: 'import-skill' })}>{t('Import skill')}</Button>
    </div>
    {entries.filter(entry => entry.kind === 'skill').map(renderEntry)}
    <div className="settings-list__row">
      <div className="settings-list__main settings-list__main--stacked">
        <span className="settings-list__name">{t('MCP servers')}</span>
        <span className="settings-list__note">{t('Add a Streamable HTTP endpoint. The agent asks before contacting it.')}</span>
      </div>
    </div>
    <form className="settings-list__row settings-control-row settings-extension-form" onSubmit={event => {
      event.preventDefault();
      void update({ kind: 'add-mcp', name: name.trim(), url: url.trim() }).then(saved => {
        if (saved) { setName(''); setUrl(''); }
      });
    }}>
      <Input required maxLength={100} aria-label={t('Server name')} placeholder={t('Server name')}
        value={name} onChange={event => setName(event.target.value)} disabled={busy} />
      <Input required type="url" maxLength={2048} aria-label={t('MCP endpoint')} placeholder="https://example.com/mcp"
        value={url} onChange={event => setUrl(event.target.value)} disabled={busy} />
      <Button type="submit" disabled={busy || !name.trim() || !url.trim()}>{t('Add server')}</Button>
    </form>
    {entries.filter(entry => entry.kind === 'mcp').map(renderEntry)}
    {error && <p role="alert">{t(error)}</p>}
  </div>;
}
