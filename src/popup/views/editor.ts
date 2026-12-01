import { EncryptedBackupError, mergeAccounts, readBackup } from '../../lib/backup.ts';
import { errorMessage, normalizeAccount } from '../../lib/otpauth.ts';
import { captureTabQr, decodeQr } from '../../lib/qr.ts';
import { totp } from '../../lib/totp.ts';
import type { Account } from '../../lib/types.ts';
import { LockedError } from '../../lib/vault.ts';
import { $, armButton, disarm, formatCode, plural, toast } from '../dom.ts';
import { IS_TAB, nameOf, on, persist, scriptable, show, state } from '../state.ts';

let editing: Account | null = null;
let previewSeq = 0;

const form = (): HTMLFormElement => $<HTMLFormElement>('#edit-form');
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- typed form-control lookup
function field<T extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(name: string): T {
  const el = form().elements.namedItem(name);
  if (!el) throw new Error(`Missing form field: ${name}`);
  return el as T;
}
const formData = (): Record<string, string> =>
  Object.fromEntries([...new FormData(form())].map(([k, v]) => [k, typeof v === 'string' ? v : '']));

export function importSummary(added: number, duplicates: number, skipped: number): string {
  const parts = [`Imported ${plural(added, 'account')}`];
  if (duplicates) parts.push(`${String(duplicates)} already existed`);
  if (skipped) parts.push(`${String(skipped)} skipped`);
  return parts.join(' · ');
}

function setForm(src: Partial<Account> = {}): void {
  field('issuer').value = src.issuer ?? '';
  field('label').value = src.label ?? '';
  field('secret').value = src.secret ?? '';
  field('sites').value = (src.sites ?? []).join(', ');
  field<HTMLSelectElement>('algorithm').value = src.algorithm ?? 'SHA1';
  field<HTMLSelectElement>('digits').value = String(src.digits ?? 6);
  field('period').value = String(src.period ?? 30);
  $<HTMLDetailsElement>('#advanced').open =
    (src.algorithm ?? 'SHA1') !== 'SHA1' || (src.digits ?? 6) !== 6 || (src.period ?? 30) !== 30;
  void updatePreview();
}

export function openEditor(acc: Account | null = null): void {
  editing = acc;
  $('#edit-title').textContent = acc ? 'Edit account' : 'Add account';
  $('#import-tools').hidden = Boolean(acc);
  $('#btn-delete').hidden = !acc;
  disarm($('#btn-delete'));
  $('#edit-error').textContent = '';
  $<HTMLTextAreaElement>('#paste-input').value = '';
  field('secret').type = 'password';
  $('#btn-scan-tab').hidden = !scriptable();
  $('#btn-upload').title = IS_TAB ? '' : 'Opens a new tab to choose the file';
  $('#btn-add-site').hidden = !state.host;
  setForm(acc ?? {});
  show('edit');
  if (acc) field('issuer').focus();
  else if (scriptable()) $('#btn-scan-tab').focus();
  else $('#paste-input').focus();
}

async function updatePreview(): Promise<void> {
  const seq = ++previewSeq;
  const el = $('#preview');
  const data = formData();
  if (!data.secret?.trim()) {
    el.textContent = '';
    el.dataset.state = '';
    return;
  }
  try {
    const acc = normalizeAccount({ ...data, issuer: data.issuer || data.label || 'preview' });
    const { code, remaining } = await totp(acc);
    if (seq !== previewSeq) return;
    el.textContent = `Current code: ${formatCode(code)}  (${String(remaining)}s)`;
    el.dataset.state = 'ok';
  } catch (err) {
    if (seq !== previewSeq) return;
    el.textContent = errorMessage(err);
    el.dataset.state = 'error';
  }
}

/**
 * Text from a QR code / paste box → fill the form when it holds exactly one plain
 * otpauth:// link, otherwise bulk-import everything it contains.
 */
async function handleImport(input: string, { siteHint = '', source = 'text' } = {}): Promise<void> {
  const trimmed = input.trim();
  const isJson = /^[[{]/.test(trimmed);
  if (isJson) {
    try {
      JSON.parse(trimmed);
    } catch {
      return; // still being typed / incomplete paste
    }
  }
  let result;
  try {
    result = await readBackup(trimmed);
  } catch (err) {
    const msg =
      err instanceof EncryptedBackupError
        ? 'Encrypted backup — import it from Settings → Import'
        : source === 'qr' && !trimmed
          ? 'No OTP QR code found in the image'
          : errorMessage(err);
    toast(msg, 'error');
    return;
  }
  const { accounts, skipped } = result;
  const [first] = accounts;
  if (!first) {
    toast(skipped[0] ?? 'No accounts found', 'error');
    return;
  }
  const single = accounts.length === 1 && !isJson && !/otpauth-migration:/i.test(trimmed);
  if (single) {
    setForm({ ...first, sites: first.sites.length ? first.sites : siteHint ? [siteHint] : [] });
    $<HTMLTextAreaElement>('#paste-input').value = '';
    toast('Details filled in — check them, then Save');
    field('issuer').focus();
    return;
  }
  const { merged, added, duplicates } = mergeAccounts(state.accounts, accounts);
  await persist(merged);
  editing = null;
  show('list');
  toast(importSummary(added, duplicates, skipped.length), added ? 'ok' : 'error');
}

async function importQrImage(blob: Blob): Promise<void> {
  const values = await decodeQr(blob);
  await handleImport(values.join('\n'), { source: 'qr' });
}

export function initEditor(): void {
  on(form(), 'input', () => updatePreview());
  setInterval(() => {
    if (state.view === 'edit') void updatePreview();
  }, 1000);

  on<SubmitEvent>(form(), 'submit', async (e) => {
    e.preventDefault();
    const error = $('#edit-error');
    error.textContent = '';
    try {
      const acc = normalizeAccount({ ...formData(), id: editing?.id, createdAt: editing?.createdAt });
      const dup = state.accounts.find((a) => a.secret === acc.secret && a.id !== acc.id);
      if (dup) throw new Error(`This secret is already saved as “${nameOf(dup)}”`);
      const wasEditing = editing !== null;
      const next = wasEditing ? state.accounts.map((a) => (a.id === acc.id ? acc : a)) : [...state.accounts, acc];
      await persist(next);
      editing = null;
      show('list');
      toast(wasEditing ? 'Changes saved' : `Added ${nameOf(acc)}`);
    } catch (err) {
      if (err instanceof LockedError) throw err; // `on` routes it to the unlock screen
      error.textContent = errorMessage(err);
    }
  });

  on($('#btn-delete'), 'click', async (e) => {
    if (!armButton(e.currentTarget as HTMLElement, 'Click again to delete')) return;
    const acc = editing;
    if (!acc) return;
    await persist(state.accounts.filter((a) => a.id !== acc.id));
    editing = null;
    show('list');
    toast(`Deleted ${nameOf(acc)}`);
  });

  for (const btn of document.querySelectorAll('.btn-back')) {
    on(btn, 'click', () => {
      editing = null;
      show('list');
    });
  }

  on($('#btn-toggle-secret'), 'click', () => {
    const input = field('secret');
    input.type = input.type === 'password' ? 'text' : 'password';
  });

  on($('#btn-add-site'), 'click', () => {
    const input = field('sites');
    const sites = input.value.split(/[\s,]+/).filter(Boolean);
    if (!sites.includes(state.host)) sites.push(state.host);
    input.value = sites.join(', ');
  });

  on($('#btn-scan-tab'), 'click', async () => {
    const windowId = state.tab?.windowId;
    if (windowId === undefined) return;
    const values = await captureTabQr(windowId);
    await handleImport(values.join('\n'), { siteHint: state.host, source: 'qr' });
  });

  const qrFile = $<HTMLInputElement>('#qr-file');
  on($('#btn-upload'), 'click', async () => {
    if (IS_TAB) qrFile.click();
    else await chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html?tab=1#add') });
  });
  on(qrFile, 'change', async () => {
    const file = qrFile.files?.[0];
    qrFile.value = '';
    if (file) await importQrImage(file);
  });

  const paste = $<HTMLTextAreaElement>('#paste-input');
  on(paste, 'input', async () => {
    const value = paste.value;
    if (!/otpauth(-migration)?:\/\//i.test(value) && !/^\s*[[{]/.test(value)) return;
    await handleImport(value);
  });

  on<ClipboardEvent>(document, 'paste', async (e) => {
    if (state.view !== 'edit' || editing) return;
    const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    await importQrImage(file);
  });

  const dropZone = $('#import-tools');
  on<DragEvent>(dropZone, 'dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('drag');
  });
  on(dropZone, 'dragleave', () => {
    dropZone.classList.remove('drag');
  });
  on<DragEvent>(dropZone, 'drop', async (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag');
    const file = [...(e.dataTransfer?.files ?? [])].find((f) => f.type.startsWith('image/'));
    if (file) await importQrImage(file);
  });
}
