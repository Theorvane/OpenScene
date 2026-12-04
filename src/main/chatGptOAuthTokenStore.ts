import { safeStorage } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, unlink, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

const tokenBundleSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.number().int().nonnegative(),
  accountId: z.string().min(1)
}).strict();

const accountBundleSchema = z.object({
  activeId: z.string().nullable(),
  accounts: z.array(tokenBundleSchema.extend({ profileId: z.string().optional() }))
}).strict();

type AccountBundle = z.infer<typeof accountBundleSchema>;

type ChatGptOAuthTokenBundle = z.infer<typeof tokenBundleSchema>;

function profileKey(account: AccountBundle['accounts'][number]): string {
  if (account.profileId !== undefined) return account.profileId;
  try {
    const encodedClaims = account.accessToken.split('.')[1];
    if (encodedClaims === undefined) return account.accountId;
    const claims = JSON.parse(Buffer.from(encodedClaims, 'base64url').toString('utf8')) as {
      sub?: unknown;
      'https://api.openai.com/auth'?: { chatgpt_user_id?: unknown };
    };
    const user = claims['https://api.openai.com/auth']?.chatgpt_user_id ?? claims.sub;
    if (typeof user === 'string' && user) return JSON.stringify([account.accountId, user]);
  } catch {
    // Older tokens can lack a user claim. Their workspace ID is still usable.
  }
  return account.accountId;
}

export type SafeStorageAdapter = {
  readonly isEncryptionAvailable: () => boolean;
  readonly encryptString: (plaintext: string) => Buffer;
  readonly decryptString: (encrypted: Buffer) => string;
};

export class ChatGptOAuthTokenStoreError extends Error {
  override readonly name = 'ChatGptOAuthTokenStoreError';
}

function accountHandle(id: string): string {
  return createHash('sha256').update(id).digest('hex');
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export class ChatGptOAuthTokenStore {
  private readonly directory: string;
  private readonly filePath: string;
  private readonly encryption: SafeStorageAdapter;
  private work: Promise<void> = Promise.resolve();

  constructor(directory: string, encryption: SafeStorageAdapter = safeStorage) {
    this.directory = directory;
    this.filePath = join(directory, 'encrypted_chatgpt_oauth.bin');
    this.encryption = encryption;
  }

  async load(): Promise<ChatGptOAuthTokenBundle | null> {
    const state = await this.loadAccounts();
    const active = state.accounts.find(account => profileKey(account) === state.activeId);
    if (!active) return null;
    const { profileId: _, ...tokens } = active;
    return tokens;
  }

  async listAccounts(): Promise<{ id: string; label: string; active: boolean }[]> {
    const state = await this.loadAccounts();
    return state.accounts.map((account, index) => ({
      id: accountHandle(profileKey(account)),
      label: `ChatGPT account ${index + 1}`,
      active: profileKey(account) === state.activeId
    }));
  }

  selectAccount(id: string): Promise<void> {
    return this.enqueue(async () => {
      const state = await this.loadAccounts();
      const account = state.accounts.find(entry => accountHandle(profileKey(entry)) === id);
      if (!account) throw new ChatGptOAuthTokenStoreError('ChatGPT account not found.');
      await this.writeAccounts({ ...state, activeId: profileKey(account) });
    });
  }

  private async loadAccounts(): Promise<AccountBundle> {
    let encrypted: Buffer;
    try {
      encrypted = await readFile(this.filePath);
    } catch (error) {
      if (isMissingFile(error)) {
        return { accounts: [], activeId: null };
      }
      throw new ChatGptOAuthTokenStoreError('Could not read encrypted ChatGPT OAuth credentials.', { cause: error });
    }

    this.requireEncryption();
    try {
      const payload: unknown = JSON.parse(this.encryption.decryptString(encrypted));
      const current = accountBundleSchema.safeParse(payload);
      if (current.success) {
        const previous = current.data.accounts.find(account => account.accountId === current.data.activeId);
        return { ...current.data, activeId: previous ? profileKey(previous) : current.data.activeId };
      }
      const legacy = tokenBundleSchema.parse(payload);
      return { accounts: [legacy], activeId: profileKey(legacy) };
    } catch (error) {
      throw new ChatGptOAuthTokenStoreError('Encrypted ChatGPT OAuth credentials were invalid.', { cause: error });
    }
  }

  async save(bundle: ChatGptOAuthTokenBundle, refreshing = false): Promise<void> {
    // Capture a validated snapshot before deferring work to the mutation queue.
    const validated = tokenBundleSchema.parse(bundle);
    return this.enqueue(async () => {
      const state = await this.loadAccounts();
      const id = (refreshing ? state.activeId : null) ?? profileKey(validated);
      const index = state.accounts.findIndex(account => profileKey(account) === id);
      const account = { ...validated, profileId: id };
      if (index < 0) state.accounts.push(account);
      else state.accounts[index] = account;
      await this.writeAccounts({ accounts: state.accounts, activeId: id });
    });
  }

  private async writeAccounts(state: AccountBundle): Promise<void> {
    this.requireEncryption();
    const encrypted = this.encryption.encryptString(JSON.stringify(state));
    await mkdir(this.directory, { recursive: true });
    const temporaryPath = join(this.directory, `.encrypted_chatgpt_oauth.${randomUUID()}.tmp`);
    let temporary: FileHandle | undefined;
    let created = false;
    try {
      // Only ciphertext is written. Exclusive creation avoids following or
      // removing a pre-existing file; rename publishes one complete bundle.
      temporary = await open(temporaryPath, 'wx', 0o600);
      created = true;
      await temporary.writeFile(encrypted);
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
  }

  clear(): Promise<void> {
    return this.removeAccount();
  }

  removeAccount(id?: string): Promise<void> {
    return this.enqueue(async () => {
      const state = await this.loadAccounts();
      const target = id === undefined ? state.activeId : state.accounts.map(profileKey).find(key => accountHandle(key) === id);
      if (target === null) return;
      if (!state.accounts.some(account => profileKey(account) === target)) throw new ChatGptOAuthTokenStoreError('ChatGPT account not found.');
      const remaining = state.accounts.filter(account => profileKey(account) !== target);
      if (remaining.length > 0) {
        await this.writeAccounts({ accounts: remaining, activeId: state.activeId === target ? null : state.activeId });
        return;
      }
      try {
        await unlink(this.filePath);
      } catch (error) {
        if (!isMissingFile(error)) {
          throw new ChatGptOAuthTokenStoreError('Could not remove ChatGPT OAuth credentials.', { cause: error });
        }
      }
    });
  }

  private enqueue(action: () => Promise<void>): Promise<void> {
    // The service owns a single store. A failed mutation must not poison later
    // saves/clears, nor may an earlier save resurrect tokens after a later clear.
    const operation = this.work.then(action);
    this.work = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private requireEncryption(): void {
    if (!this.encryption.isEncryptionAvailable()) {
      throw new ChatGptOAuthTokenStoreError('Electron safeStorage encryption is unavailable on this system.');
    }
  }
}
