// Account storage. Everything lives in chrome.storage.local on this machine only.
// With a master password the account list is stored as an AES-GCM envelope; the
// unlocked key sits in chrome.storage.session (memory only, extension pages only,
// wiped when the browser closes or the vault locks).
import { decryptJson, encryptJson, exportKey, importKey, openWithPassword, sealWithPassword } from './crypto.ts';
import type { Account, Settings, StoredVault, VaultStatus } from './types.ts';

export const AUTOLOCK_ALARM = 'autolock';
const DEFAULT_SETTINGS: Settings = { autoLockMinutes: 15, lockOnScreenLock: true };
const EMPTY_VAULT: StoredVault = { version: 1, encrypted: false, accounts: [] };

export class LockedError extends Error {
  constructor() {
    super('Locked — enter your master password to unlock');
    this.name = 'LockedError';
  }
}

async function readVault(): Promise<StoredVault> {
  const { vault } = await chrome.storage.local.get<{ vault?: StoredVault }>('vault');
  return vault ?? EMPTY_VAULT;
}

async function readSessionKey(): Promise<string | undefined> {
  const { vaultKey } = await chrome.storage.session.get<{ vaultKey?: string }>('vaultKey');
  return vaultKey;
}

async function sessionKey(): Promise<CryptoKey | null> {
  const raw = await readSessionKey();
  return raw ? importKey(raw) : null;
}

export async function getStatus(): Promise<VaultStatus> {
  const vault = await readVault();
  if (!vault.encrypted) return { encrypted: false, locked: false };
  return { encrypted: true, locked: !(await readSessionKey()) };
}

export async function loadAccounts(): Promise<Account[]> {
  const vault = await readVault();
  if (!vault.encrypted) return vault.accounts;
  const key = await sessionKey();
  if (!key) throw new LockedError();
  try {
    return (await decryptJson(key, vault.envelope)) as Account[];
  } catch {
    await lock();
    throw new LockedError();
  }
}

export async function saveAccounts(accounts: Account[]): Promise<void> {
  const vault = await readVault();
  if (!vault.encrypted) {
    await chrome.storage.local.set({ vault: { version: 1, encrypted: false, accounts } satisfies StoredVault });
    return;
  }
  const key = await sessionKey();
  if (!key) throw new LockedError();
  const { iv, ct } = await encryptJson(key, accounts);
  await chrome.storage.local.set({
    vault: { ...vault, envelope: { ...vault.envelope, iv, ct } } satisfies StoredVault,
  });
}

export async function unlock(password: string): Promise<void> {
  const vault = await readVault();
  if (!vault.encrypted) return;
  const { key } = await openWithPassword(password, vault.envelope);
  await chrome.storage.session.set({ vaultKey: await exportKey(key) });
  await touchAutoLock();
}

export async function lock(): Promise<void> {
  await chrome.storage.session.remove('vaultKey');
  await chrome.alarms.clear(AUTOLOCK_ALARM);
}

/** Set a new master password. `currentPassword` is required when one is already set. */
export async function setPassword(newPassword: string, currentPassword?: string): Promise<void> {
  const vault = await readVault();
  const accounts = vault.encrypted
    ? ((await openWithPassword(currentPassword ?? '', vault.envelope)).data as Account[])
    : vault.accounts;
  const { key, envelope } = await sealWithPassword(newPassword, accounts);
  await chrome.storage.local.set({ vault: { version: 1, encrypted: true, envelope } satisfies StoredVault });
  await chrome.storage.session.set({ vaultKey: await exportKey(key) });
  await touchAutoLock();
}

export async function removePassword(currentPassword: string): Promise<void> {
  const vault = await readVault();
  if (!vault.encrypted) return;
  const accounts = (await openWithPassword(currentPassword, vault.envelope)).data as Account[];
  await chrome.storage.local.set({ vault: { version: 1, encrypted: false, accounts } satisfies StoredVault });
  await lock();
}

/** Forgotten password: delete every account and start over. */
export async function wipe(): Promise<void> {
  await chrome.storage.local.remove('vault');
  await lock();
}

export async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get<{ settings?: Partial<Settings> }>('settings');
  return { ...DEFAULT_SETTINGS, ...settings };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const settings = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings });
  return settings;
}

/** (Re)start the inactivity timer. Called on unlock and on every use. */
export async function touchAutoLock(): Promise<void> {
  const status = await getStatus();
  if (!status.encrypted || status.locked) return;
  const { autoLockMinutes } = await getSettings();
  if (autoLockMinutes > 0) await chrome.alarms.create(AUTOLOCK_ALARM, { delayInMinutes: autoLockMinutes });
  else await chrome.alarms.clear(AUTOLOCK_ALARM);
}
