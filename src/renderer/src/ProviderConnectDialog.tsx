import { useI18n } from './i18n';
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';

import type { LlmProviderInfo } from '../../shared/llmProviders';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from '../components/ui';

/**
 * Optional second sign-in method for a provider (the "Select login
 * method" step). Today only OpenAI has one: ChatGPT Pro/Plus sign-in, which
 * unlocks the Codex model family alongside the API key.
 */
export type ProviderOAuthMethod = {
  readonly label: string;
  readonly description: string;
  readonly isConnected: boolean;
  readonly isConnecting: boolean;
  readonly deviceAuthorization?: { readonly verificationUrl: string; readonly userCode: string } | undefined;
  readonly error?: string | undefined;
  readonly onSignIn: () => Promise<boolean>;
  readonly onCancel: () => Promise<void>;
};

type ProviderConnectDialogProps = {
  readonly provider: LlmProviderInfo;
  readonly onConnect: (apiKey: string, accountLabel?: string) => Promise<boolean>;
  readonly onClose: () => void;
  readonly oauthMethod?: ProviderOAuthMethod | undefined;
};

type ConnectState = 'idle' | 'saving' | 'error' | 'required';
type DialogStep = 'method' | 'api-key' | 'oauth';

/**
 * Connect dialog. Providers with a single method go straight to
 * the API-key form; providers that also support a sign-in method first show the
 * method picker. The key is write-only — it goes straight to main-process safe
 * storage and is never rendered back.
 */
export function ProviderConnectDialog({ provider, onConnect, onClose, oauthMethod }: ProviderConnectDialogProps): ReactElement {
  const { t } = useI18n();
  const [accountLabel, setAccountLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [state, setState] = useState<ConnectState>('idle');
  const [step, setStep] = useState<DialogStep>(oauthMethod === undefined ? 'api-key' : 'method');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (step === 'api-key') inputRef.current?.focus();
  }, [step]);

  useEffect(() => {
    if (step === 'oauth' && oauthMethod?.isConnected) onClose();
  }, [step, oauthMethod?.isConnected, onClose]);

  const dismiss = (): void => {
    if (state === 'saving') return;
    if (step === 'oauth' && oauthMethod?.isConnecting) void oauthMethod.onCancel();
    onClose();
  };

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (apiKey.trim().length === 0) {
      setState('required');
      return;
    }
    setState('saving');
    const saved = await onConnect(apiKey.trim(), accountLabel.trim());
    if (saved) {
      onClose();
      return;
    }
    setState('error');
  };

  const startSignIn = async (): Promise<void> => {
    if (oauthMethod === undefined) return;
    setStep('oauth');
    const connected = await oauthMethod.onSignIn();
    if (connected) {
      onClose();
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) dismiss(); }}>
      <DialogContent className="provider-connect-dialog" closeLabel={t('Close dialog')} showCloseButton={state !== 'saving'}>
        <DialogTitle>{t('Connect {provider}', { provider: provider.label })}</DialogTitle>

        {step === 'method' && oauthMethod !== undefined && (
          <>
            <DialogDescription>{t('Select a login method for {provider}.', { provider: provider.label })}</DialogDescription>
            <div className="provider-connect-dialog__methods" role="group" aria-label="Login methods">
              <Button variant="default" className="provider-connect-dialog__method" onClick={() => void startSignIn()}>
                <span className="provider-connect-dialog__method-label">{t(oauthMethod.label)}</span>
                <span className="provider-connect-dialog__method-note">{t(oauthMethod.description)}</span>
              </Button>
              <Button variant="default" className="provider-connect-dialog__method" onClick={() => setStep('api-key')}>
                <span className="provider-connect-dialog__method-label">{t("API key")}</span>
                <span className="provider-connect-dialog__method-note">
                  {t('Paste a {provider} API key for the public API.', { provider: provider.label })}
                </span>
              </Button>
            </div>
            {oauthMethod.error !== undefined && (
              <p role="alert" className="provider-connect-dialog__error">{oauthMethod.error}</p>
            )}
            <div className="provider-connect-dialog__actions">
              <Button variant="ghost" type="button" onClick={onClose}>{t("Cancel")}</Button>
            </div>
          </>
        )}

        {step === 'oauth' && oauthMethod !== undefined && (
          <>
            <DialogDescription>
              {t(oauthMethod.deviceAuthorization === undefined
                ? 'Requesting a Codex device code…'
                : 'Open this URL on any browser-capable device, sign in, and enter the one-time code.')}
            </DialogDescription>
            {oauthMethod.error && <p role="alert" className="provider-connect-dialog__error">{oauthMethod.error}</p>}
            {oauthMethod.deviceAuthorization !== undefined && (
              <div className="provider-connect-dialog__device-code">
                <Button variant="ghost" type="button" onClick={() => void window.videoTool.openChatGptDeviceAuthorizationPage()}>{t("Open authorization page")}</Button>
                <strong>{oauthMethod.deviceAuthorization.userCode}</strong>
              </div>
            )}
            <div className="provider-connect-dialog__actions">
              <Button
                variant="ghost"
                type="button"
                onClick={() => {
                  void oauthMethod.onCancel();
                  setStep('method');
                }}
              >{t("Cancel sign-in")}</Button>
            </div>
          </>
        )}

        {step === 'api-key' && (
          <>
            <DialogDescription>
              {t('Paste your {provider} API key. It is stored in main-process safe storage and never shown again.', { provider: provider.label })}
            </DialogDescription>
            <form className="provider-connect-dialog__form" onSubmit={(event) => void submit(event)}>
              <label className="field-label">{t("Account name")}<Input value={accountLabel} onChange={(event) => setAccountLabel(event.currentTarget.value)} maxLength={80} placeholder={t("Optional")} />
              </label>
              <label className="field-label" htmlFor="provider-connect-api-key">
                {t('{provider} API key', { provider: provider.label })} <Input
                  id="provider-connect-api-key"
                  ref={inputRef}
                  type="password"
                  placeholder={provider.keyPlaceholder ?? t("API key")}
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    if (state === 'required') setState('idle');
                  }}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>

              {state === 'required' && <p role="alert" className="provider-connect-dialog__error">{provider.id === 'alibaba_dashscope' ? 'API key and valid Singapore Workspace ID are required' : t("API key is required")}</p>}
              {state === 'error' && <p role="alert" className="provider-connect-dialog__error">{t("The key could not be saved. Try again.")}</p>}
              <div className="provider-connect-dialog__actions">
                {oauthMethod !== undefined && (
                  <Button variant="ghost" type="button" onClick={() => setStep('method')} disabled={state === 'saving'}>{t("Back")}</Button>
                )}
                <Button variant="ghost" type="button" onClick={onClose} disabled={state === 'saving'}>{t("Cancel")}</Button>
                <Button variant="primary" type="submit" disabled={state === 'saving'}>
                  {state === 'saving' ? t("Connecting…") : t("Connect")}
                </Button>
              </div>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
