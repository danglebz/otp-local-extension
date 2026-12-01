// Account storage. Everything lives in chrome.storage.local on this machine only.
// With a master password the account list is stored as an AES-GCM envelope; the
// unlocked key sits in chrome.storage.session (memory only, extension pages only,
// wiped when the browser closes or the vault locks).
import { decryptJson, encryptJson, exportKey, importKey, openWithPassword, sealWithPassword } from './crypto.js';

const AUTOLOCK_ALARM = 'autolock';
const DEFAULT_SETTINGS = { autoLockMinutes: 15, lockOnScreenLock: true };

export class LockedError extends Error {
  constructor() {
    super('Locked — enter your master password to unlock');
    this.name = 'LockedError';
  }
}

async function readVault() {
  const { vault } = await chrome.storage.local.get('vault');
  return vault || { version: 1, encrypted: false, accounts: [] };
}

async function sessionKey() {
  const { vaultKey } = await chrome.storage.session.get('vaultKey');
  return vaultKey ? importKey(vaultKey) : null;
}

export async function getStatus() {
  const vault = await readVault();
  if (!vault.encrypted) return { encrypted: false, locked: false };
  const { vaultKey } = await chrome.storage.session.get('vaultKey');
  return { encrypted: true, locked: !vaultKey };
}

export async function loadAccounts() {
  const vault = await readVault();
  if (!vault.encrypted) return vault.accounts || [];
  const key = await sessionKey();
  if (!key) throw new LockedError();
  try {
    return await decryptJson(key, vault.envelope);
  } catch {
    await lock();
    throw new LockedError();
  }
}

export async function saveAccounts(accounts) {
  const vault = await readVault();
  if (!vault.encrypted) {
    await chrome.storage.local.set({ vault: { version: 1, encrypted: false, accounts } });
    return;
  }
  const key = await sessionKey();
  if (!key) throw new LockedError();
  const { iv, ct } = await encryptJson(key, accounts);
  await chrome.storage.local.set({ vault: { ...vault, envelope: { ...vault.envelope, iv, ct } } });
}

export async function unlock(password) {
  const vault = await readVault();
  if (!vault.encrypted) return;
  const { key } = await openWithPassword(password, vault.envelope);
  await chrome.storage.session.set({ vaultKey: await exportKey(key) });
  await touchAutoLock();
}

export async function lock() {
  await chrome.storage.session.remove('vaultKey');
  await chrome.alarms?.clear(AUTOLOCK_ALARM);
}

/** Set a new master password. `currentPassword` is required when one is already set. */
export async function setPassword(newPassword, currentPassword) {
  const vault = await readVault();
  let accounts = vault.accounts || [];
  if (vault.encrypted) {
    ({ data: accounts } = await openWithPassword(currentPassword ?? '', vault.envelope));
  }
  const { key, envelope } = await sealWithPassword(newPassword, accounts);
  await chrome.storage.local.set({ vault: { version: 1, encrypted: true, envelope } });
  await chrome.storage.session.set({ vaultKey: await exportKey(key) });
  await touchAutoLock();
}

export async function removePassword(currentPassword) {
  const vault = await readVault();
  if (!vault.encrypted) return;
  const { data: accounts } = await openWithPassword(currentPassword ?? '', vault.envelope);
  await chrome.storage.local.set({ vault: { version: 1, encrypted: false, accounts } });
  await lock();
}

/** Forgotten password: delete every account and start over. */
export async function wipe() {
  await chrome.storage.local.remove('vault');
  await lock();
}

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...settings };
}

export async function saveSettings(patch) {
  const settings = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings });
  return settings;
}

/** (Re)start the inactivity timer. Called on unlock and on every use. */
export async function touchAutoLock() {
  if (!chrome.alarms) return;
  const status = await getStatus();
  if (!status.encrypted || status.locked) return;
  const { autoLockMinutes } = await getSettings();
  if (autoLockMinutes > 0) await chrome.alarms.create(AUTOLOCK_ALARM, { delayInMinutes: autoLockMinutes });
  else await chrome.alarms.clear(AUTOLOCK_ALARM);
}

export { AUTOLOCK_ALARM };
