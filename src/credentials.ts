import * as SecureStore from 'expo-secure-store';

const CREDENTIALS_KEY = 'pcare-helper.credentials.v1';

export type SavedCredential = {
  id: string;
  label: string;
  username: string;
  password: string;
};

export type CredentialSnapshot = {
  accounts: SavedCredential[];
  activeId: string | null;
  username: string;
  password: string;
  loaded: boolean;
  revision: number;
  error: string | null;
};

export type SaveCredentialInput = {
  id?: string;
  label?: string;
  username: string;
  password: string;
};

type StoredLibrary = {
  activeId: string | null;
  accounts: SavedCredential[];
};

type Listener = () => void;

const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

// shortcut: web preview stores credentials in sessionStorage (unencrypted, tab-scoped)
// because expo-secure-store has no web backend; replace if web ever ships to end users.
function getWebSessionStorage(): Storage | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function makeId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Credentials deliberately live outside the queue StateStore. This keeps
 * passwords out of AsyncStorage and out of the state snapshot exposed to the
 * injected PCARE automation engine.
 *
 * shortcut: all accounts live in one SecureStore key (~2 KB warning limit on
 * Android); split into an index + per-account keys if users store >15 logins.
 */
class CredentialStore {
  private snapshot: CredentialSnapshot = {
    accounts: [],
    activeId: null,
    username: '',
    password: '',
    loaded: false,
    revision: 0,
    error: null,
  };
  private listeners = new Set<Listener>();
  private readyPromise: Promise<void> | null = null;

  get ready(): Promise<void> {
    return this.load();
  }

  getSnapshot = (): CredentialSnapshot => this.snapshot;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  load(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = (async () => {
        try {
          const raw = await this.readRaw();
          const library = this.parse(raw);
          this.applyLibrary(library.accounts, library.activeId, null);
        } catch (error) {
          console.warn('[credentials] failed to load secure credentials', error);
          this.applyLibrary([], null, 'Secure credential storage is unavailable.');
        }
      })();
    }
    return this.readyPromise;
  }

  async save(input: SaveCredentialInput): Promise<SavedCredential> {
    const cleanUsername = input.username.trim();
    if (!cleanUsername || !input.password) {
      throw new Error('Enter both a username and password.');
    }
    const cleanLabel = input.label?.trim() || cleanUsername;

    const existing = this.snapshot.accounts;
    const targetIndex = input.id
      ? existing.findIndex((account) => account.id === input.id)
      : -1;
    if (input.id && targetIndex === -1) {
      throw new Error('That saved login no longer exists.');
    }

    const duplicate = existing.find(
      (account) => account.username === cleanUsername && account.id !== input.id,
    );
    if (duplicate) {
      throw new Error('This username is already saved. Edit it instead.');
    }

    const entry: SavedCredential = {
      id: targetIndex >= 0 ? existing[targetIndex].id : makeId(),
      label: cleanLabel,
      username: cleanUsername,
      password: input.password,
    };

    const accounts =
      targetIndex >= 0
        ? existing.map((account, idx) => (idx === targetIndex ? entry : account))
        : [...existing, entry];

    await this.persist(accounts, entry.id);
    this.applyLibrary(accounts, entry.id, null);
    return entry;
  }

  async select(id: string): Promise<void> {
    if (!this.snapshot.accounts.some((account) => account.id === id)) return;
    if (this.snapshot.activeId === id) return;
    await this.persist(this.snapshot.accounts, id);
    this.applyLibrary(this.snapshot.accounts, id, null);
  }

  async remove(id: string): Promise<void> {
    const accounts = this.snapshot.accounts.filter((account) => account.id !== id);
    if (accounts.length === this.snapshot.accounts.length) return;
    const activeId =
      this.snapshot.activeId === id
        ? (accounts[0]?.id ?? null)
        : this.snapshot.activeId;
    await this.persist(accounts, activeId);
    this.applyLibrary(accounts, activeId, null);
  }

  async clear(): Promise<void> {
    await this.writeRaw(null);
    this.applyLibrary([], null, null);
  }

  private async readRaw(): Promise<string | null> {
    if (await SecureStore.isAvailableAsync()) {
      return SecureStore.getItemAsync(CREDENTIALS_KEY);
    }
    const webStorage = getWebSessionStorage();
    if (!webStorage) throw new Error('Secure storage is unavailable');
    return webStorage.getItem(CREDENTIALS_KEY);
  }

  private async writeRaw(value: string | null): Promise<void> {
    if (await SecureStore.isAvailableAsync()) {
      if (value === null) await SecureStore.deleteItemAsync(CREDENTIALS_KEY);
      else await SecureStore.setItemAsync(CREDENTIALS_KEY, value, SECURE_OPTIONS);
      return;
    }
    const webStorage = getWebSessionStorage();
    if (!webStorage) throw new Error('Secure storage is unavailable');
    if (value === null) webStorage.removeItem(CREDENTIALS_KEY);
    else webStorage.setItem(CREDENTIALS_KEY, value);
  }

  private async persist(
    accounts: SavedCredential[],
    activeId: string | null,
  ): Promise<void> {
    if (accounts.length === 0) {
      await this.writeRaw(null);
      return;
    }
    const payload: StoredLibrary = { activeId, accounts };
    await this.writeRaw(JSON.stringify(payload));
  }

  private parse(raw: string | null): StoredLibrary {
    if (!raw) return { activeId: null, accounts: [] };
    try {
      const value = JSON.parse(raw) as Record<string, unknown>;

      // Library format: { activeId, accounts: [...] }
      if (Array.isArray(value.accounts)) {
        const seen = new Set<string>();
        const accounts: SavedCredential[] = [];
        for (const item of value.accounts) {
          if (!item || typeof item !== 'object') continue;
          const record = item as Record<string, unknown>;
          if (
            typeof record.id !== 'string' ||
            !record.id.trim() ||
            seen.has(record.id) ||
            typeof record.username !== 'string' ||
            typeof record.password !== 'string'
          ) {
            continue;
          }
          const username = record.username.trim();
          if (!username || !record.password) continue;
          const label =
            typeof record.label === 'string' && record.label.trim()
              ? record.label.trim()
              : username;
          seen.add(record.id);
          accounts.push({ id: record.id, label, username, password: record.password });
        }
        const rawActive = typeof value.activeId === 'string' ? value.activeId : null;
        const activeId =
          rawActive && accounts.some((account) => account.id === rawActive)
            ? rawActive
            : (accounts[0]?.id ?? null);
        return { activeId, accounts };
      }

      // Legacy single-account format: { username, password }
      if (typeof value.username === 'string' && typeof value.password === 'string') {
        const username = value.username.trim();
        if (username && value.password) {
          return {
            activeId: 'legacy',
            accounts: [
              { id: 'legacy', label: username, username, password: value.password },
            ],
          };
        }
      }
      return { activeId: null, accounts: [] };
    } catch {
      return { activeId: null, accounts: [] };
    }
  }

  private applyLibrary(
    accounts: SavedCredential[],
    activeId: string | null,
    error: string | null,
  ): void {
    const active = accounts.find((account) => account.id === activeId) ?? null;
    this.snapshot = {
      accounts,
      activeId: active?.id ?? null,
      username: active?.username ?? '',
      password: active?.password ?? '',
      loaded: true,
      revision: this.snapshot.revision + 1,
      error,
    };
    this.listeners.forEach((listener) => listener());
  }
}

export const credentialStore = new CredentialStore();
