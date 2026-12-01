// Settings → Import: paste or load JSON / otpauth:// text, preview, then confirm.
import { EncryptedBackupError, mergeAccounts, readBackup } from '../../lib/backup.ts';
import { errorMessage } from '../../lib/otpauth.ts';
import type { Account } from '../../lib/types.ts';
import { $, create, plural, toast } from '../dom.ts';
import { IS_TAB, nameOf, on, persist, state } from '../state.ts';
import { importSummary } from './editor.ts';

let pending: Account[] | null = null;

const textArea = (): HTMLTextAreaElement => $<HTMLTextAreaElement>('#import-text');
const passwordInput = (): HTMLInputElement => $<HTMLInputElement>('#import-password');

export function resetImport({ keepText = false } = {}): void {
  pending = null;
  if (!keepText) textArea().value = '';
  passwordInput().value = '';
  $('#import-password-wrap').hidden = true;
  $('#import-preview').hidden = true;
  $('#import-error').textContent = '';
}

async function previewImport(): Promise<void> {
  const error = $('#import-error');
  error.textContent = '';
  $('#import-preview').hidden = true;
  pending = null;
  try {
    const { accounts, skipped } = await readBackup(textArea().value, passwordInput().value || undefined);
    const existing = new Set(state.accounts.map((a) => a.secret));
    const { added, duplicates } = mergeAccounts(state.accounts, accounts);

    const seen = new Set<string>();
    $('#import-list').replaceChildren(
      ...accounts.slice(0, 200).map((a) => {
        const li = create('li', {}, create('span', { className: 'name', textContent: describe(a) }));
        if (existing.has(a.secret) || seen.has(a.secret)) {
          li.append(create('span', { className: 'tag dup', textContent: 'already saved' }));
        }
        seen.add(a.secret);
        return li;
      }),
    );
    $('#import-skipped').replaceChildren(
      ...skipped.slice(0, 50).map((s) => create('li', { textContent: `Skipped — ${s}` })),
    );

    const parts = [`Found ${plural(accounts.length, 'account')}`];
    if (duplicates) parts.push(`${String(duplicates)} already saved`);
    if (skipped.length) parts.push(`${String(skipped.length)} skipped`);
    const summary = $('#import-summary');
    summary.textContent = parts.join(' · ');
    summary.dataset.tone = added ? 'ok' : 'warn';

    const confirm = $<HTMLButtonElement>('#btn-import-confirm');
    confirm.textContent = added ? `Import ${plural(added, 'account')}` : 'Nothing new to import';
    confirm.disabled = !added;
    pending = accounts;
    $('#import-preview').hidden = false;
    confirm.focus();
  } catch (err) {
    if (err instanceof EncryptedBackupError) {
      $('#import-password-wrap').hidden = false;
      passwordInput().focus();
    }
    error.textContent = errorMessage(err);
  }
}

const describe = (a: Account): string => (a.issuer && a.label ? `${a.issuer} · ${a.label}` : nameOf(a));

export function initImporter(): void {
  on($('#btn-import-check'), 'click', () => previewImport());
  on<KeyboardEvent>(passwordInput(), 'keydown', async (e) => {
    if (e.key === 'Enter') await previewImport();
  });
  on(textArea(), 'input', () => {
    $('#import-preview').hidden = true;
    pending = null;
  });

  on($('#btn-import-confirm'), 'click', async () => {
    if (!pending) return;
    const { merged, added, duplicates } = mergeAccounts(state.accounts, pending);
    await persist(merged);
    resetImport();
    toast(importSummary(added, duplicates, 0));
  });
  on($('#btn-import-cancel'), 'click', () => {
    resetImport({ keepText: true });
  });

  const fileInput = $<HTMLInputElement>('#import-file');
  on($('#btn-import'), 'click', async () => {
    if (IS_TAB) fileInput.click();
    else await chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html?tab=1#settings') });
  });
  on(fileInput, 'change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    resetImport();
    textArea().value = await file.text();
    await previewImport();
  });
}
