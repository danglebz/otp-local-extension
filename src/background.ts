// Service worker: auto-lock + the "fill OTP for this site" keyboard shortcut.
// Service workers are ephemeral — no state in module variables; read chrome.storage per event.
import { fillOtpInPage } from './lib/fill.ts';
import { hostFromUrl, siteScore } from './lib/otpauth.ts';
import { totp } from './lib/totp.ts';
import type { Account } from './lib/types.ts';
import { AUTOLOCK_ALARM, LockedError, getSettings, loadAccounts, lock, touchAutoLock } from './lib/vault.ts';

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTOLOCK_ALARM) void lock();
});

chrome.idle.onStateChanged.addListener((state) => {
  if (state !== 'locked') return;
  void (async () => {
    const { lockOnScreenLock } = await getSettings();
    if (lockOnScreenLock) await lock();
  })();
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'fill-otp') return;
  fillForTab(tab).catch(async (err: unknown) => {
    console.error('fill-otp failed', err);
    await flashBadge('!', '#d92d20');
  });
});

async function fillForTab(tab: chrome.tabs.Tab | undefined): Promise<void> {
  const host = hostFromUrl(tab?.url);
  if (tab?.id === undefined || !host) return openPopup();

  let accounts: Account[];
  try {
    accounts = await loadAccounts();
  } catch (err) {
    if (err instanceof LockedError) return openPopup();
    throw err;
  }

  // Prefer accounts explicitly linked to this site; fall back to an issuer-name match.
  const linked = accounts.filter((a) => siteScore(a, host) === 2);
  const guessed = accounts.filter((a) => siteScore(a, host) === 1);
  const candidates = linked.length ? linked : guessed;
  const [only] = candidates;
  if (candidates.length !== 1 || !only) return openPopup(); // none or ambiguous → let the user pick

  const { code } = await totp(only);
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: fillOtpInPage,
    args: [code],
  });
  await touchAutoLock();
  if (result?.result?.ok) await flashBadge('✓', '#067647');
  else await openPopup();
}

async function openPopup(): Promise<void> {
  try {
    await chrome.action.openPopup();
  } catch {
    await flashBadge('?', '#b54708'); // openPopup unavailable (older Chrome / no focused window)
  }
}

async function flashBadge(textValue: string, color: string): Promise<void> {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text: textValue });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await chrome.action.setBadgeText({ text: '' });
}
