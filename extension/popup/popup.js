import { EncryptedBackupError, createBackup, mergeAccounts, readBackup } from '../lib/backup.js';
import { fillOtpInPage } from '../lib/fill.js';
import { hostFromUrl, normalizeAccount, siteScore } from '../lib/otpauth.js';
import { captureTabQr, decodeQr } from '../lib/qr.js';
import { totp } from '../lib/totp.js';
import * as vault from '../lib/vault.js';

// Same page runs as the toolbar popup and as a full tab (popup.html?tab=1#add|#settings).
// The tab mode exists because file pickers close the popup on some platforms.
const IS_TAB = new URLSearchParams(location.search).has('tab');
document.documentElement.classList.toggle('is-tab', IS_TAB);

const $ = (sel, root = document) => root.querySelector(sel);
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

const state = {
  accounts: [],
  status: { encrypted: false, locked: false },
  tab: null, // the page the popup was opened on (activeTab)
  host: '',
  query: '',
  view: null,
  editing: null,
  rows: [],
  importPending: null,
};
let pendingRoute = location.hash.slice(1) || null;
const codeCache = new Map();

// ───────────── helpers ─────────────
let toastTimer;
function toast(message, tone = 'ok') {
  const el = $('#toast');
  el.textContent = message;
  el.dataset.tone = tone;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), tone === 'error' ? 4000 : 2400);
}

function show(view) {
  state.view = view;
  for (const el of document.querySelectorAll('.view')) el.hidden = el.id !== `view-${view}`;
  window.scrollTo(0, 0);
  if (view === 'list') tick(); // paint codes immediately instead of waiting for the next interval
}

const scriptable = () => !IS_TAB && /^(https?|file):/.test(state.tab?.url || '');
const nameOf = (a) => a.issuer || a.label;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function formatCode(code) {
  const h = Math.floor(code.length / 2);
  return `${code.slice(0, h)} ${code.slice(h)}`;
}

async function codeFor(acc, now = Date.now()) {
  const counter = Math.floor(now / 1000 / acc.period);
  const key = `${acc.secret}|${acc.algorithm}|${acc.digits}|${acc.period}|${counter}`;
  let code = codeCache.get(key);
  if (!code) {
    ({ code } = await totp(acc, now));
    if (codeCache.size > 500) codeCache.clear();
    codeCache.set(key, code);
  }
  return code;
}

function hueOf(text) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
}

/** Two-step confirmation without window.confirm(). Returns true on the second click. */
function armButton(btn, armedLabel, ms = 4000) {
  if (btn.dataset.armed) {
    disarm(btn);
    return true;
  }
  btn.dataset.label = btn.textContent;
  btn.dataset.armed = '1';
  btn.textContent = armedLabel;
  btn.dataset.timer = String(setTimeout(() => disarm(btn), ms));
  return false;
}

function disarm(btn) {
  if (!btn.dataset.armed) return;
  clearTimeout(Number(btn.dataset.timer));
  btn.textContent = btn.dataset.label;
  delete btn.dataset.armed;
}

async function persist(accounts) {
  await vault.saveAccounts(accounts);
  state.accounts = accounts;
  renderList();
  vault.touchAutoLock();
}

function importSummary(added, duplicates, skipped) {
  const parts = [`Imported ${plural(added, 'account')}`];
  if (duplicates) parts.push(`${duplicates} already existed`);
  if (skipped) parts.push(`${skipped} skipped`);
  return parts.join(' · ');
}

async function handleError(err) {
  if (err instanceof vault.LockedError) {
    await refresh();
    return;
  }
  console.error(err);
  toast(err.message || String(err), 'error');
}

// ───────────── boot / routing ─────────────
async function refresh() {
  state.status = await vault.getStatus();
  $('#btn-lock').hidden = !state.status.encrypted;
  if (state.status.locked) {
    show('locked');
    $('#unlock-password').focus();
    return;
  }
  state.accounts = await vault.loadAccounts();
  renderList();
  vault.touchAutoLock();
  if (pendingRoute) {
    const route = pendingRoute;
    pendingRoute = null;
    if (route === 'add') return openEditor();
    if (route === 'settings') return openSettings();
  }
  if (!state.view || state.view === 'locked') {
    show('list');
    $('#search').focus();
  }
}

async function init() {
  if (!IS_TAB) {
    try {
      [state.tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    } catch {
      state.tab = null;
    }
    state.host = hostFromUrl(state.tab?.url);
  }
  await refresh();
  setInterval(tick, 250);
  setInterval(() => state.view === 'edit' && updatePreview(), 1000);

  chrome.storage.onChanged.addListener((changes, area) => {
    // Auto-lock fired (alarm / screen lock) while this page is open.
    if (area === 'session' && changes.vaultKey && !changes.vaultKey.newValue) refresh();
  });
}

// ───────────── locked view ─────────────
$('#unlock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.submitter || $('#unlock-form button[type=submit]');
  const input = $('#unlock-password');
  $('#unlock-error').textContent = '';
  btn.disabled = true;
  try {
    await vault.unlock(input.value);
    input.value = '';
    await refresh();
  } catch (err) {
    $('#unlock-error').textContent = err.message;
    input.select();
  } finally {
    btn.disabled = false;
  }
});

$('#btn-wipe').addEventListener('click', async (e) => {
  if (!armButton(e.currentTarget, 'Click again — every account will be deleted')) return;
  await vault.wipe();
  await refresh();
  toast('All data erased');
});

// ───────────── list view ─────────────
function renderList() {
  const list = $('#accounts');
  list.replaceChildren();
  state.rows = [];
  const q = state.query.trim().toLowerCase();
  const items = state.accounts
    .map((acc) => ({ acc, score: siteScore(acc, state.host) }))
    .filter(({ acc }) => !q || [acc.issuer, acc.label, ...acc.sites].join(' ').toLowerCase().includes(q))
    .sort(
      (a, b) =>
        b.score - a.score ||
        collator.compare(nameOf(a.acc), nameOf(b.acc)) ||
        collator.compare(a.acc.label, b.acc.label),
    );

  const tpl = $('#tpl-account');
  const canFill = scriptable();
  for (const { acc, score } of items) {
    const li = tpl.content.firstElementChild.cloneNode(true);
    const name = nameOf(acc);
    li.style.setProperty('--hue', String(hueOf(name)));
    $('.avatar', li).textContent = ([...name][0] || '?').toUpperCase();
    $('.acct-issuer', li).textContent = name;
    $('.acct-label', li).textContent = acc.issuer ? acc.label : '';
    $('.tag', li).hidden = score === 0;
    $('.acct-main', li).addEventListener('click', () => copyCode(acc));
    const fillBtn = $('.btn-fill', li);
    fillBtn.hidden = !canFill;
    fillBtn.addEventListener('click', () => fillCode(acc));
    $('.btn-edit', li).addEventListener('click', () => openEditor(acc));
    list.append(li);
    state.rows.push({ acc, li, codeEl: $('.acct-code', li), ringEl: $('.ring-fg', li), secEl: $('.ring-num', li) });
  }

  const has = state.accounts.length > 0;
  $('#empty').hidden = has;
  $('#no-results').hidden = !has || items.length > 0;
  $('#list-hint').hidden = items.length === 0;
  $('#search').hidden = !has;
  tick();
}

let ticking = false;
async function tick() {
  if (ticking || state.view !== 'list' || !state.rows.length) return;
  ticking = true;
  const now = Date.now();
  try {
    for (const row of state.rows) {
      const { acc } = row;
      let text;
      try {
        text = formatCode(await codeFor(acc, now));
      } catch {
        text = 'invalid';
      }
      if (row.codeEl.textContent !== text) row.codeEl.textContent = text;
      const ms = acc.period * 1000;
      const left = ms - (now % ms);
      const secs = Math.ceil(left / 1000);
      row.secEl.textContent = String(secs);
      row.ringEl.style.strokeDashoffset = String(100 - (left / ms) * 100);
      row.li.classList.toggle('expiring', secs <= 5);
    }
  } finally {
    ticking = false;
  }
}

async function copyCode(acc) {
  try {
    await navigator.clipboard.writeText(await codeFor(acc));
    toast(`Copied code for ${nameOf(acc)}`);
    vault.touchAutoLock();
  } catch (err) {
    toast(`Couldn't copy: ${err.message}`, 'error');
  }
}

async function fillCode(acc) {
  const code = await codeFor(acc);
  let filled = false;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: state.tab.id },
      func: fillOtpInPage,
      args: [code],
    });
    filled = Boolean(res?.result?.ok);
  } catch {
    filled = false;
  }
  vault.touchAutoLock();
  if (filled) {
    toast('Code filled');
    setTimeout(() => window.close(), 700);
    return;
  }
  try {
    await navigator.clipboard.writeText(code);
    toast('No OTP field found on this page — copied the code instead', 'error');
  } catch {
    toast('No OTP field found on this page', 'error');
  }
}

$('#search').addEventListener('input', (e) => {
  state.query = e.target.value;
  renderList();
});
$('#search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && state.rows[0]) copyCode(state.rows[0].acc);
});
$('#btn-add').addEventListener('click', () => openEditor());
$('#btn-add-empty').addEventListener('click', () => openEditor());
$('#btn-settings').addEventListener('click', () => openSettings());
$('#btn-lock').addEventListener('click', async () => {
  await vault.lock();
  await refresh();
});
for (const btn of document.querySelectorAll('.btn-back')) {
  btn.addEventListener('click', () => {
    state.editing = null;
    show('list');
    renderList();
  });
}

// ───────────── add / edit view ─────────────
const form = $('#edit-form');
const field = (name) => form.elements.namedItem(name);

function setForm(src = {}) {
  field('issuer').value = src.issuer || '';
  field('label').value = src.label || '';
  field('secret').value = src.secret || '';
  field('sites').value = (src.sites || []).join(', ');
  field('algorithm').value = src.algorithm || 'SHA1';
  field('digits').value = String(src.digits || 6);
  field('period').value = String(src.period || 30);
  $('#advanced').open = Boolean(
    (src.algorithm && src.algorithm !== 'SHA1') ||
      (src.digits && Number(src.digits) !== 6) ||
      (src.period && Number(src.period) !== 30),
  );
  updatePreview();
}

function openEditor(acc = null) {
  state.editing = acc;
  $('#edit-title').textContent = acc ? 'Edit account' : 'Add account';
  $('#import-tools').hidden = Boolean(acc);
  $('#btn-delete').hidden = !acc;
  disarm($('#btn-delete'));
  $('#edit-error').textContent = '';
  $('#paste-input').value = '';
  field('secret').type = 'password';
  $('#btn-scan-tab').hidden = !scriptable();
  $('#btn-upload').title = IS_TAB ? '' : 'Opens a new tab to choose the file';
  $('#btn-add-site').hidden = !state.host;
  setForm(acc || {});
  show('edit');
  if (acc) field('issuer').focus();
  else if (scriptable()) $('#btn-scan-tab').focus();
  else $('#paste-input').focus();
}

let previewSeq = 0;
async function updatePreview() {
  const seq = ++previewSeq;
  const el = $('#preview');
  const data = Object.fromEntries(new FormData(form));
  if (!String(data.secret || '').trim()) {
    el.textContent = '';
    el.dataset.state = '';
    return;
  }
  try {
    const acc = normalizeAccount({ ...data, issuer: data.issuer || data.label || 'preview' });
    const { code, remaining } = await totp(acc);
    if (seq !== previewSeq) return;
    el.textContent = `Current code: ${formatCode(code)}  (${remaining}s)`;
    el.dataset.state = 'ok';
  } catch (err) {
    if (seq !== previewSeq) return;
    el.textContent = err.message;
    el.dataset.state = 'error';
  }
}
form.addEventListener('input', updatePreview);

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#edit-error').textContent = '';
  try {
    const data = Object.fromEntries(new FormData(form));
    const editing = state.editing;
    const acc = normalizeAccount({ ...data, id: editing?.id, createdAt: editing?.createdAt });
    const dup = state.accounts.find((a) => a.secret === acc.secret && a.id !== acc.id);
    if (dup) throw new Error(`This secret is already saved as “${nameOf(dup)}”`);
    const next = editing ? state.accounts.map((a) => (a.id === acc.id ? acc : a)) : [...state.accounts, acc];
    await persist(next);
    state.editing = null;
    show('list');
    toast(editing ? 'Changes saved' : `Added ${nameOf(acc)}`);
  } catch (err) {
    if (err instanceof vault.LockedError) return handleError(err);
    $('#edit-error').textContent = err.message;
  }
});

$('#btn-delete').addEventListener('click', async (e) => {
  if (!armButton(e.currentTarget, 'Click again to delete')) return;
  const acc = state.editing;
  try {
    await persist(state.accounts.filter((a) => a.id !== acc.id));
    state.editing = null;
    show('list');
    toast(`Deleted ${nameOf(acc)}`);
  } catch (err) {
    handleError(err);
  }
});

$('#btn-toggle-secret').addEventListener('click', () => {
  const input = field('secret');
  input.type = input.type === 'password' ? 'text' : 'password';
});

$('#btn-add-site').addEventListener('click', () => {
  const input = field('sites');
  const sites = input.value.split(/[\s,]+/).filter(Boolean);
  if (!sites.includes(state.host)) sites.push(state.host);
  input.value = sites.join(', ');
});

/**
 * Text from a QR code / paste box → fill the form when it holds exactly one plain
 * otpauth:// link, otherwise bulk-import everything it contains.
 */
async function handleImport(text, { siteHint = '', source = 'text' } = {}) {
  const trimmed = text.trim();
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
          : err.message;
    toast(msg, 'error');
    return;
  }
  const { accounts, skipped } = result;
  if (!accounts.length) {
    toast(skipped[0] || 'No accounts found', 'error');
    return;
  }
  const single = accounts.length === 1 && !isJson && !/otpauth-migration:/i.test(trimmed);
  if (single) {
    const acc = accounts[0];
    setForm({ ...acc, sites: acc.sites.length ? acc.sites : siteHint ? [siteHint] : [] });
    $('#paste-input').value = '';
    toast('Details filled in — check them, then Save');
    field('issuer').focus();
    return;
  }
  const { merged, added, duplicates } = mergeAccounts(state.accounts, accounts);
  await persist(merged);
  state.editing = null;
  show('list');
  toast(importSummary(added, duplicates, skipped.length), added ? 'ok' : 'error');
}

async function importQrImage(blob) {
  try {
    const values = await decodeQr(blob);
    await handleImport(values.join('\n'), { source: 'qr' });
  } catch (err) {
    handleError(err);
  }
}

$('#btn-scan-tab').addEventListener('click', async () => {
  try {
    const values = await captureTabQr(state.tab.windowId);
    await handleImport(values.join('\n'), { siteHint: state.host, source: 'qr' });
  } catch (err) {
    handleError(err);
  }
});

$('#btn-upload').addEventListener('click', () => {
  if (IS_TAB) $('#qr-file').click();
  else chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html?tab=1#add') });
});

$('#qr-file').addEventListener('change', async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (file) await importQrImage(file);
});

$('#paste-input').addEventListener('input', async (e) => {
  const text = e.target.value;
  if (!/otpauth(-migration)?:\/\//i.test(text) && !/^\s*[[{]/.test(text)) return;
  try {
    await handleImport(text);
  } catch (err) {
    handleError(err);
  }
});

document.addEventListener('paste', async (e) => {
  if (state.view !== 'edit' || state.editing) return;
  const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
  if (!file) return;
  e.preventDefault();
  await importQrImage(file);
});

const dropZone = $('#import-tools');
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('drag');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag'));
dropZone.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropZone.classList.remove('drag');
  const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
  if (file) await importQrImage(file);
});

// ───────────── settings: master password ─────────────
const pwForm = $('#pw-form');

function renderSecurity() {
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
  pwForm.reset();
  $('#pw-error').textContent = '';
}

async function renderShortcuts() {
  const list = $('#shortcuts');
  list.replaceChildren();
  const commands = await chrome.commands.getAll();
  for (const c of commands) {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = c.name === '_execute_action' ? 'Open OTP Local' : c.description;
    const kbd = document.createElement('kbd');
    kbd.textContent = c.shortcut || 'Not set';
    li.append(label, kbd);
    list.append(li);
  }
}

async function openSettings() {
  state.status = await vault.getStatus();
  renderSecurity();
  const settings = await vault.getSettings();
  $('#autolock').value = String(settings.autoLockMinutes);
  $('#lock-on-idle').checked = settings.lockOnScreenLock;
  $('#btn-open-tab').hidden = IS_TAB;
  $('#btn-import').textContent = IS_TAB ? 'Choose file…' : 'Choose file (new tab)';
  $('#backup-password').value = '';
  disarm($('#btn-export'));
  resetImport();
  await renderShortcuts();
  show('settings');
}

pwForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const { current, next, confirm } = Object.fromEntries(new FormData(pwForm));
  const errEl = $('#pw-error');
  errEl.textContent = '';
  if (next.length < 8) return void (errEl.textContent = 'Password must be at least 8 characters');
  if (next !== confirm) return void (errEl.textContent = "The new passwords don't match");
  const btn = $('#pw-submit');
  const wasEncrypted = state.status.encrypted;
  btn.disabled = true;
  btn.textContent = 'Encrypting…';
  try {
    await vault.setPassword(next, wasEncrypted ? current : undefined);
    state.status = await vault.getStatus();
    $('#btn-lock').hidden = false;
    renderSecurity();
    toast(wasEncrypted ? 'Password changed' : 'Master password set — your data is now encrypted');
  } catch (err) {
    errEl.textContent = err.message;
    btn.textContent = wasEncrypted ? 'Change password' : 'Set master password';
  } finally {
    btn.disabled = false;
  }
});

$('#pw-remove').addEventListener('click', async () => {
  const pw = pwForm.elements.namedItem('current').value;
  const errEl = $('#pw-error');
  errEl.textContent = '';
  if (!pw) return void (errEl.textContent = 'Enter your current password first');
  try {
    await vault.removePassword(pw);
    state.status = await vault.getStatus();
    $('#btn-lock').hidden = true;
    renderSecurity();
    toast('Password removed — your data is no longer encrypted', 'error');
  } catch (err) {
    errEl.textContent = err.message;
  }
});

$('#autolock').addEventListener('change', async (e) => {
  await vault.saveSettings({ autoLockMinutes: Number(e.target.value) });
  await vault.touchAutoLock();
  toast('Saved');
});

$('#lock-on-idle').addEventListener('change', async (e) => {
  await vault.saveSettings({ lockOnScreenLock: e.target.checked });
  toast('Saved');
});

// ───────────── settings: import (JSON / otpauth / backup) ─────────────
function resetImport({ keepText = false } = {}) {
  state.importPending = null;
  if (!keepText) $('#import-text').value = '';
  $('#import-password').value = '';
  $('#import-password-wrap').hidden = true;
  $('#import-preview').hidden = true;
  $('#import-error').textContent = '';
}

async function previewImport() {
  const text = $('#import-text').value;
  const errEl = $('#import-error');
  errEl.textContent = '';
  $('#import-preview').hidden = true;
  state.importPending = null;
  try {
    const { accounts, skipped } = await readBackup(text, $('#import-password').value || undefined);
    const existing = new Set(state.accounts.map((a) => a.secret));
    const { added, duplicates } = mergeAccounts(state.accounts, accounts);

    const list = $('#import-list');
    list.replaceChildren();
    const seen = new Set();
    for (const a of accounts.slice(0, 200)) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = a.issuer && a.label ? `${a.issuer} · ${a.label}` : nameOf(a);
      li.append(name);
      if (existing.has(a.secret) || seen.has(a.secret)) {
        const tag = document.createElement('span');
        tag.className = 'tag dup';
        tag.textContent = 'already saved';
        li.append(tag);
      }
      seen.add(a.secret);
      list.append(li);
    }
    const skippedList = $('#import-skipped');
    skippedList.replaceChildren(
      ...skipped.slice(0, 50).map((s) => Object.assign(document.createElement('li'), { textContent: `Skipped — ${s}` })),
    );

    const parts = [`Found ${plural(accounts.length, 'account')}`];
    if (duplicates) parts.push(`${duplicates} already saved`);
    if (skipped.length) parts.push(`${skipped.length} skipped`);
    const summary = $('#import-summary');
    summary.textContent = parts.join(' · ');
    summary.dataset.tone = added ? 'ok' : 'warn';

    const confirmBtn = $('#btn-import-confirm');
    confirmBtn.textContent = added ? `Import ${plural(added, 'account')}` : 'Nothing new to import';
    confirmBtn.disabled = !added;
    state.importPending = accounts;
    $('#import-preview').hidden = false;
    confirmBtn.focus();
  } catch (err) {
    if (err instanceof EncryptedBackupError) {
      $('#import-password-wrap').hidden = false;
      $('#import-password').focus();
    }
    errEl.textContent = err.message;
  }
}

$('#btn-import-check').addEventListener('click', previewImport);
$('#import-password').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') previewImport();
});
$('#import-text').addEventListener('input', () => {
  $('#import-preview').hidden = true;
  state.importPending = null;
});

$('#btn-import-confirm').addEventListener('click', async () => {
  if (!state.importPending) return;
  try {
    const { merged, added, duplicates } = mergeAccounts(state.accounts, state.importPending);
    await persist(merged);
    resetImport();
    toast(importSummary(added, duplicates, 0));
  } catch (err) {
    handleError(err);
  }
});

$('#btn-import-cancel').addEventListener('click', () => resetImport({ keepText: true }));

$('#btn-import').addEventListener('click', () => {
  if (IS_TAB) $('#import-file').click();
  else chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html?tab=1#settings') });
});

$('#import-file').addEventListener('change', async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file) return;
  resetImport();
  $('#import-text').value = await file.text();
  await previewImport();
});

// ───────────── settings: backup / shortcuts ─────────────
$('#btn-export').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const pw = $('#backup-password').value;
  if (!state.accounts.length) return toast('No accounts to back up yet', 'error');
  if (pw && pw.length < 8) return toast('Backup password must be at least 8 characters', 'error');
  if (!pw && !armButton(btn, 'Unencrypted file — click again', 5000)) return;
  btn.disabled = true;
  try {
    const backup = await createBackup(state.accounts, pw || undefined);
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), {
      href: url,
      download: `otp-local-backup-${new Date().toISOString().slice(0, 10)}.json`,
    });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast(pw ? 'Encrypted backup downloaded' : 'Backup downloaded — keep the file somewhere safe');
  } catch (err) {
    handleError(err);
  } finally {
    btn.disabled = false;
  }
});

$('#btn-shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
$('#btn-open-tab').addEventListener('click', () =>
  chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html?tab=1#settings') }),
);

init().catch(handleError);
