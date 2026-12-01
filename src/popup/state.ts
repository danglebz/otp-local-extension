// Shared popup state, view routing and cross-module hooks.
import { errorMessage } from '../lib/otpauth.ts';
import { totp } from '../lib/totp.ts';
import type { Account, VaultStatus } from '../lib/types.ts';
import * as vault from '../lib/vault.ts';
import { toast } from './dom.ts';

export type View = 'locked' | 'list' | 'edit' | 'settings';

/**
 * The same page runs as the toolbar popup and as a full tab (popup.html?tab=1#add|#settings).
 * Tab mode exists because file pickers close the popup on some platforms.
 */
export const IS_TAB = new URLSearchParams(location.search).has('tab');

export const state: {
  accounts: Account[];
  status: VaultStatus;
  /** The page the popup was opened on (granted by activeTab). */
  tab: chrome.tabs.Tab | null;
  host: string;
  view: View | null;
} = {
  accounts: [],
  status: { encrypted: false, locked: false },
  tab: null,
  host: '',
  view: null,
};

export const nameOf = (a: Pick<Account, 'issuer' | 'label'>): string => a.issuer || a.label;
export const scriptable = (): boolean => !IS_TAB && /^(https?|file):/.test(state.tab?.url ?? '');

// ── views ──
const showHooks = new Map<View, () => void>();
export function onShow(view: View, hook: () => void): void {
  showHooks.set(view, hook);
}
export function show(view: View): void {
  state.view = view;
  for (const el of document.querySelectorAll<HTMLElement>('.view')) el.hidden = el.id !== `view-${view}`;
  window.scrollTo(0, 0);
  showHooks.get(view)?.();
}

// ── accounts ──
const accountListeners: (() => void)[] = [];
export function onAccountsChanged(listener: () => void): void {
  accountListeners.push(listener);
}
export function setAccounts(accounts: Account[]): void {
  state.accounts = accounts;
  for (const listener of accountListeners) listener();
}
export async function persist(accounts: Account[]): Promise<void> {
  await vault.saveAccounts(accounts);
  setAccounts(accounts);
  void vault.touchAutoLock();
}

// ── refresh / errors ──
let refreshHandler: () => Promise<void> = () => Promise.resolve();
export function setRefreshHandler(handler: () => Promise<void>): void {
  refreshHandler = handler;
}
export function refresh(): Promise<void> {
  return refreshHandler();
}

export async function handleError(err: unknown): Promise<void> {
  if (err instanceof vault.LockedError) {
    await refresh();
    return;
  }
  console.error(err);
  toast(errorMessage(err), 'error');
}

/** addEventListener for (possibly async) handlers: rejections are surfaced, never swallowed. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- lets callers name the event type
export function on<E extends Event = Event>(
  target: EventTarget,
  type: string,
  handler: (event: E) => void | Promise<void>,
): void {
  target.addEventListener(type, (event) => {
    try {
      const result = handler(event as E);
      if (result instanceof Promise) result.catch(handleError);
    } catch (err) {
      void handleError(err);
    }
  });
}

// ── codes ──
const codeCache = new Map<string, string>();
export async function codeFor(acc: Account, now: number = Date.now()): Promise<string> {
  const counter = Math.floor(now / 1000 / acc.period);
  const key = `${acc.secret}|${acc.algorithm}|${String(acc.digits)}|${String(acc.period)}|${String(counter)}`;
  let code = codeCache.get(key);
  if (!code) {
    ({ code } = await totp(acc, now));
    if (codeCache.size > 500) codeCache.clear();
    codeCache.set(key, code);
  }
  return code;
}
