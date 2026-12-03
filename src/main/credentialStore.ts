import { safeStorage } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Per-provider API key slots. The four legacy LLM slots and the media-provider
 * slots keep their names; every other catalog provider stores under its own
 * provider id (e.g. `openrouter`, `groq`).
 */
export type ProviderCredentials = Record<string, string | undefined>;

import type { ProviderAccount } from '../shared/providerAccounts';
type StoredAccounts = { activeId: string; accounts: { id: string; label: string; key: string }[] };
const accountSlot = (provider: string): string => `@accounts/${provider}`;

function readAccounts(creds: ProviderCredentials, provider: string): StoredAccounts {
  const stored = creds[accountSlot(provider)];
  if (stored !== undefined) return JSON.parse(stored) as StoredAccounts;
  const key = creds[provider];
  return key ? { activeId: 'default', accounts: [{ id: 'default', label: 'Default API key', key }] } : { activeId: '', accounts: [] };
}

export type CredentialStatusMap = Record<string, boolean>;

/** Slots that must always appear in the status map, even before anything is stored. */
const ALWAYS_REPORTED_CREDENTIAL_KEYS = [
  'agentRouterApiKey',
  'openaiApiKey',
  'anthropicApiKey',
  'geminiApiKey',
  'deepseekApiKey',
  'elevenlabsApiKey',
  'runwayApiKey',
  'klingApiKey',
  'lumaApiKey',
  'bytePlusApiKey'
] as const;

export class CredentialStore {
  private readonly filePath: string;
  private memoryCache: ProviderCredentials = {};
  private work: Promise<void> = Promise.resolve();

  constructor(directory: string) {
    this.filePath = join(directory, 'encrypted_credentials.bin');
  }

  private isEncryptionSupported(): boolean {
    return safeStorage !== undefined && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable();
  }

  async getCredentials(): Promise<ProviderCredentials> {
    try {
      const buffer = await readFile(this.filePath);
      if (!this.isEncryptionSupported()) {
        throw new Error('Electron safeStorage encryption is unavailable on this system.');
      }
      const decrypted = safeStorage.decryptString(buffer);
      this.memoryCache = JSON.parse(decrypted) as ProviderCredentials;
      return { ...this.memoryCache };
    } catch (err) {
      if (err instanceof Error && err.message.includes('safeStorage')) {
        throw err;
      }
      return { ...this.memoryCache };
    }
  }

  async getCredentialStatus(): Promise<CredentialStatusMap> {
    const creds = await this.getCredentials();
    const status: Record<string, boolean> = {};
    for (const key of ALWAYS_REPORTED_CREDENTIAL_KEYS) {
      if (key.startsWith('@accounts/')) continue;
      status[key] = false;
    }
    for (const [key, value] of Object.entries(creds)) {
      if (key.startsWith('@accounts/')) continue;
      status[key] = typeof value === 'string' && value.trim().length > 0;
    }
    return status;
  }

  async getCredentialValue(provider: keyof ProviderCredentials): Promise<string | undefined> {
    const creds = await this.getCredentials();
    return creds[provider];
  }

  setCredential(provider: keyof ProviderCredentials, apiKey: string): Promise<void> {
    // The application owns one store. Keep its read/modify/replace operations in
    // invocation order, without allowing one failed save to poison later saves.
    return this.updateCredentials((current) => {
      const slot = accountSlot(provider);
      if (current[slot] === undefined) return { ...current, [provider]: apiKey };
      const state = readAccounts(current, provider);
      const active = state.accounts.find(account => account.id === state.activeId);
      if (!apiKey.trim()) {
        state.accounts = state.accounts.filter(account => account !== active);
        state.activeId = '';
      } else if (active) {
        active.key = apiKey;
      } else {
        state.activeId = randomUUID();
        state.accounts.push({ id: state.activeId, label: 'API key', key: apiKey });
      }
      return { ...current, [provider]: apiKey, [slot]: JSON.stringify(state) };
    });
  }

  async listProviderAccounts(provider: string): Promise<ProviderAccount[]> {
    const { accounts, activeId } = readAccounts(await this.getCredentials(), provider);
    return accounts.map(({ id, label }) => ({ id, label, active: id === activeId }));
  }

  updateProviderAccounts(provider: string, action: { kind: 'add'; label: string; key: string } | { kind: 'select' | 'remove'; id: string }): Promise<void> {
    return this.updateCredentials((current) => {
      const state = readAccounts(current, provider);
      if (action.kind === 'add') {
        const id = randomUUID();
        state.accounts.push({ id, label: action.label || `API key ${state.accounts.length + 1}`, key: action.key });
        state.activeId = id;
      } else {
        if (!state.accounts.some(account => account.id === action.id)) throw new Error('Provider account not found.');
        if (action.kind === 'select') state.activeId = action.id;
        else {
          state.accounts = state.accounts.filter(account => account.id !== action.id);
          if (state.activeId === action.id) state.activeId = '';
        }
      }
      return {
        ...current,
        [accountSlot(provider)]: JSON.stringify(state),
        [provider]: state.accounts.find(account => account.id === state.activeId)?.key ?? ''
      };
    });
  }

  private updateCredentials(update: (current: ProviderCredentials) => ProviderCredentials): Promise<void> {
    const operation = this.work.then(() => this.saveCredentials(update));
    this.work = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async saveCredentials(update: (current: ProviderCredentials) => ProviderCredentials): Promise<void> {
    if (!this.isEncryptionSupported()) {
      throw new Error('Electron safeStorage encryption is unavailable on this system.');
    }

    const current = await this.getCredentials();
    const candidate = update(current);
    const outputBuffer = safeStorage.encryptString(JSON.stringify(candidate));
    const directory = join(this.filePath, '..');
    await mkdir(directory, { recursive: true });
    const temporaryPath = join(directory, `.encrypted_credentials.${randomUUID()}.tmp`);
    let temporary: FileHandle | undefined;
    let created = false;
    try {
      // Exclusive creation avoids following an existing path. Only ciphertext is
      // written; replacement also tightens permissions on older POSIX bundles.
      temporary = await open(temporaryPath, 'wx', 0o600);
      created = true;
      await temporary.writeFile(outputBuffer);
      await temporary.sync();
      await temporary.close();
      temporary = undefined;
      await rename(temporaryPath, this.filePath);
    } catch (error) {
      try {
        await temporary?.close();
      } finally {
        if (created) await rm(temporaryPath, { force: true });
      }
      throw error;
    }
    // Reads can continue to return the previous complete bundle until rename.
    // A failed encryption/write/replacement must never publish the candidate.
    this.memoryCache = candidate;
  }
}
