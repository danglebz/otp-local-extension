// Popup entry point: boot, unlock gate and routing.
import { hostFromUrl } from '../lib/otpauth.ts';
import * as vault from '../lib/vault.ts';
import { $ } from './dom.ts';
import { IS_TAB, handleError, setAccounts, setRefreshHandler, show, state } from './state.ts';
import { initEditor, openEditor } from './views/editor.ts';
import { initList } from './views/list.ts';
import { initLocked } from './views/locked.ts';
import { initSettings, openSettings } from './views/settings.ts';

document.documentElement.classList.toggle('is-tab', IS_TAB);

/** One-shot deep link for tab mode: popup.html?tab=1#add | #settings */
let pendingRoute: string | null = location.hash.slice(1) || null;

async function refresh(): Promise<void> {
  state.status = await vault.getStatus();
  $('#btn-lock').hidden = !state.status.encrypted;
  if (state.status.locked) {
    show('locked');
    $('#unlock-password').focus();
    return;
  }
  setAccounts(await vault.loadAccounts());
  void vault.touchAutoLock();

  const route = pendingRoute;
  pendingRoute = null;
  if (route === 'add') {
    openEditor();
    return;
  }
  if (route === 'settings') {
    await openSettings();
    return;
  }
  if (!state.view || state.view === 'locked') {
    show('list');
    $('#search').focus();
  }
}

async function init(): Promise<void> {
  setRefreshHandler(refresh);
  initLocked();
  initList();
  initEditor();
  initSettings();

  if (!IS_TAB) {
    try {
      [state.tab = null] = await chrome.tabs.query({ active: true, currentWindow: true });
    } catch {
      state.tab = null;
    }
    state.host = hostFromUrl(state.tab?.url);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    // Auto-lock fired (alarm / screen lock) while this page is open.
    if (area === 'session' && 'vaultKey' in changes && !changes.vaultKey.newValue) void refresh();
  });

  await refresh();
}

init().catch(handleError);
