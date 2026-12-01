// Service worker: auto-lock + the "fill OTP for this site" keyboard shortcut.
// No state in globals — everything is read from chrome.storage per event.
import { fillOtpInPage } from './lib/fill.js';
import { hostFromUrl, siteScore } from './lib/otpauth.js';
import { totp } from './lib/totp.js';
import { AUTOLOCK_ALARM, LockedError, getSettings, loadAccounts, lock, touchAutoLock } from './lib/vault.js';

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === AUTOLOCK_ALARM) await lock();
});

chrome.idle.onStateChanged.addListener(async (state) => {
  if (state !== 'locked') return;
  const { lockOnScreenLock } = await getSettings();
  if (lockOnScreenLock) await lock();
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'fill-otp') return;
  try {
    await fillForTab(tab);
  } catch (err) {
    console.error('fill-otp failed', err);
    await flashBadge('!', '#d92d20');
  }
});

async function fillForTab(tab) {
  const host = hostFromUrl(tab?.url);
  if (!tab?.id || !host) return openPopup();

  let accounts;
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
  if (candidates.length !== 1) return openPopup(); // none or ambiguous → let the user pick

  const { code } = await totp(candidates[0]);
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: fillOtpInPage,
    args: [code],
  });
  await touchAutoLock();
  if (result?.result?.ok) await flashBadge('✓', '#067647');
  else await openPopup();
}

async function openPopup() {
  try {
    await chrome.action.openPopup();
  } catch {
    await flashBadge('?', '#b54708'); // openPopup unavailable (older Chrome / no focused window)
  }
}

async function flashBadge(text, color) {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
  await new Promise((r) => setTimeout(r, 1500));
  await chrome.action.setBadgeText({ text: '' });
}
