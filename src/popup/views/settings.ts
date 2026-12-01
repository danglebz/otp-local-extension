import { createBackup } from '../../lib/backup.ts';
import { errorMessage } from '../../lib/otpauth.ts';
import * as vault from '../../lib/vault.ts';
import { $, armButton, create, disarm, toast } from '../dom.ts';
import { IS_TAB, on, show, state } from '../state.ts';
import { initImporter, resetImport } from './importer.ts';

const pwForm = (): HTMLFormElement => $<HTMLFormElement>('#pw-form');
const pwField = (name: 'current' | 'next' | 'confirm'): HTMLInputElement => {
  const el = pwForm().elements.namedItem(name);
  if (!(el instanceof HTMLInputElement)) throw new Error(`Missing field: ${name}`);
  return el;
};

function renderSecurity(): void {
  const enc = state.status.encrypted;
  const status = $('#pw-status');
  status.textContent = enc
    ? 'On — every secret is encrypted (AES-256-GCM) before it is saved'
    : 'Off — secrets are stored unencrypted in this Chrome profile';
  status.dataset.tone = enc ? 'ok' : 'warn';
  $('#pw-current-wrap').hidden = !enc;
  $('#pw-submit').textContent = enc ? 'Change password' : 'Set master password';
  $('#pw-remove').hidden = !enc;
  $('#lock-options').hidden = !enc;
  $('#btn-lock').hidden = !enc;
  pwForm().reset();
  $('#pw-error').textContent = '';
}

async function renderShortcuts(): Promise<void> {
  const commands = await chrome.commands.getAll();
  $('#shortcuts').replaceChildren(
    ...commands.map((c) =>
      create(
        'li',
        {},
        create('span', { textContent: c.name === '_execute_action' ? 'Open OTP Local' : (c.description ?? '') }),
        create('kbd', { textContent: c.shortcut || 'Not set' }),
      ),
    ),
  );
}

export async function openSettings(): Promise<void> {
  state.status = await vault.getStatus();
  renderSecurity();
  const settings = await vault.getSettings();
  $<HTMLSelectElement>('#autolock').value = String(settings.autoLockMinutes);
  $<HTMLInputElement>('#lock-on-idle').checked = settings.lockOnScreenLock;
  $('#btn-open-tab').hidden = IS_TAB;
  $('#btn-import').textContent = IS_TAB ? 'Choose file…' : 'Choose file (new tab)';
  $<HTMLInputElement>('#backup-password').value = '';
  disarm($('#btn-export'));
  resetImport();
  await renderShortcuts();
  show('settings');
}

function download(filename: string, contents: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

export function initSettings(): void {
  initImporter();

  on<SubmitEvent>(pwForm(), 'submit', async (e) => {
    e.preventDefault();
    const error = $('#pw-error');
    error.textContent = '';
    const next = pwField('next').value;
    if (next.length < 8) {
      error.textContent = 'Password must be at least 8 characters';
      return;
    }
    if (next !== pwField('confirm').value) {
      error.textContent = "The new passwords don't match";
      return;
    }
    const btn = $<HTMLButtonElement>('#pw-submit');
    const wasEncrypted = state.status.encrypted;
    btn.disabled = true;
    btn.textContent = 'Encrypting…';
    try {
      await vault.setPassword(next, wasEncrypted ? pwField('current').value : undefined);
      state.status = await vault.getStatus();
      renderSecurity();
      toast(wasEncrypted ? 'Password changed' : 'Master password set — your data is now encrypted');
    } catch (err) {
      error.textContent = errorMessage(err);
      btn.textContent = wasEncrypted ? 'Change password' : 'Set master password';
    } finally {
      btn.disabled = false;
    }
  });

  on($('#pw-remove'), 'click', async () => {
    const error = $('#pw-error');
    error.textContent = '';
    const current = pwField('current').value;
    if (!current) {
      error.textContent = 'Enter your current password first';
      return;
    }
    try {
      await vault.removePassword(current);
      state.status = await vault.getStatus();
      renderSecurity();
      toast('Password removed — your data is no longer encrypted', 'error');
    } catch (err) {
      error.textContent = errorMessage(err);
    }
  });

  const autolock = $<HTMLSelectElement>('#autolock');
  on(autolock, 'change', async () => {
    await vault.saveSettings({ autoLockMinutes: Number(autolock.value) });
    await vault.touchAutoLock();
    toast('Saved');
  });
  const lockOnIdle = $<HTMLInputElement>('#lock-on-idle');
  on(lockOnIdle, 'change', async () => {
    await vault.saveSettings({ lockOnScreenLock: lockOnIdle.checked });
    toast('Saved');
  });

  on($('#btn-export'), 'click', async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const password = $<HTMLInputElement>('#backup-password').value;
    if (!state.accounts.length) {
      toast('No accounts to back up yet', 'error');
      return;
    }
    if (password && password.length < 8) {
      toast('Backup password must be at least 8 characters', 'error');
      return;
    }
    if (!password && !armButton(btn, 'Unencrypted file — click again', 5000)) return;
    btn.disabled = true;
    try {
      const backup = await createBackup(state.accounts, password || undefined);
      download(`otp-local-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(backup, null, 2));
      toast(password ? 'Encrypted backup downloaded' : 'Backup downloaded — keep the file somewhere safe');
    } finally {
      btn.disabled = false;
    }
  });

  on($('#btn-shortcuts'), 'click', async () => {
    await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  });
  on($('#btn-open-tab'), 'click', async () => {
    await chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html?tab=1#settings') });
  });
}
