import { fillOtpInPage } from '../../lib/fill.ts';
import { siteScore } from '../../lib/otpauth.ts';
import type { Account } from '../../lib/types.ts';
import * as vault from '../../lib/vault.ts';
import { $, firstGrapheme, formatCode, hueOf, toast } from '../dom.ts';
import { codeFor, nameOf, on, onAccountsChanged, onShow, refresh, scriptable, state } from '../state.ts';
import { openEditor } from './editor.ts';
import { openSettings } from './settings.ts';

interface Row {
  acc: Account;
  li: HTMLElement;
  codeEl: HTMLElement;
  ringEl: SVGCircleElement;
  secEl: HTMLElement;
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
let rows: Row[] = [];
let query = '';

export function renderList(): void {
  const list = $('#accounts');
  list.replaceChildren();
  rows = [];
  const q = query.trim().toLowerCase();
  const items = state.accounts
    .map((acc) => ({ acc, score: siteScore(acc, state.host) }))
    .filter(({ acc }) => !q || [acc.issuer, acc.label, ...acc.sites].join(' ').toLowerCase().includes(q))
    .sort(
      (a, b) =>
        b.score - a.score ||
        collator.compare(nameOf(a.acc), nameOf(b.acc)) ||
        collator.compare(a.acc.label, b.acc.label),
    );

  const tpl = $<HTMLTemplateElement>('#tpl-account');
  const canFill = scriptable();
  for (const { acc, score } of items) {
    const li = tpl.content.firstElementChild?.cloneNode(true);
    if (!(li instanceof HTMLElement)) continue;
    const name = nameOf(acc);
    li.style.setProperty('--hue', String(hueOf(name)));
    $('.avatar', li).textContent = (firstGrapheme(name) || '?').toUpperCase();
    $('.acct-issuer', li).textContent = name;
    $('.acct-label', li).textContent = acc.issuer ? acc.label : '';
    $('.tag', li).hidden = score === 0;
    on($('.acct-main', li), 'click', () => copyCode(acc));
    const fillBtn = $('.btn-fill', li);
    fillBtn.hidden = !canFill;
    on(fillBtn, 'click', () => fillCode(acc));
    on($('.btn-edit', li), 'click', () => {
      openEditor(acc);
    });
    list.append(li);
    rows.push({
      acc,
      li,
      codeEl: $('.acct-code', li),
      ringEl: $<SVGCircleElement>('.ring-fg', li),
      secEl: $('.ring-num', li),
    });
  }

  const has = state.accounts.length > 0;
  $('#empty').hidden = has;
  $('#no-results').hidden = !has || items.length > 0;
  $('#list-hint').hidden = items.length === 0;
  $('#search').hidden = !has;
  void tick();
}

let ticking = false;
async function tick(): Promise<void> {
  if (ticking || state.view !== 'list' || rows.length === 0) return;
  ticking = true;
  const now = Date.now();
  try {
    for (const row of rows) {
      const { acc } = row;
      let value: string;
      try {
        value = formatCode(await codeFor(acc, now));
      } catch {
        value = 'invalid';
      }
      if (row.codeEl.textContent !== value) row.codeEl.textContent = value;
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

async function copyCode(acc: Account): Promise<void> {
  try {
    await navigator.clipboard.writeText(await codeFor(acc));
    toast(`Copied code for ${nameOf(acc)}`);
    void vault.touchAutoLock();
  } catch (err) {
    toast(`Couldn't copy: ${err instanceof Error ? err.message : String(err)}`, 'error');
  }
}

async function fillCode(acc: Account): Promise<void> {
  const code = await codeFor(acc);
  const tabId = state.tab?.id;
  let filled = false;
  if (tabId !== undefined) {
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: fillOtpInPage, args: [code] });
      filled = Boolean(res?.result?.ok);
    } catch {
      filled = false; // restricted page (chrome://, Web Store, …)
    }
  }
  void vault.touchAutoLock();
  if (filled) {
    toast('Code filled');
    setTimeout(() => {
      window.close();
    }, 700);
    return;
  }
  try {
    await navigator.clipboard.writeText(code);
    toast('No OTP field found on this page — copied the code instead', 'error');
  } catch {
    toast('No OTP field found on this page', 'error');
  }
}

export function initList(): void {
  const search = $<HTMLInputElement>('#search');
  on(search, 'input', () => {
    query = search.value;
    renderList();
  });
  on<KeyboardEvent>(search, 'keydown', async (e) => {
    const first = rows[0];
    if (e.key === 'Enter' && first) await copyCode(first.acc);
  });
  on($('#btn-add'), 'click', () => {
    openEditor();
  });
  on($('#btn-add-empty'), 'click', () => {
    openEditor();
  });
  on($('#btn-settings'), 'click', () => openSettings());
  on($('#btn-lock'), 'click', async () => {
    await vault.lock();
    await refresh();
  });

  onAccountsChanged(renderList);
  onShow('list', () => void tick()); // paint codes immediately instead of waiting for the interval
  setInterval(() => void tick(), 250);
}
