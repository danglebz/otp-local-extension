// Small, framework-free DOM helpers for the popup.

/** querySelector that fails loudly, so markup/script drift is caught immediately. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- same contract as querySelector<T>
export function $<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`Missing element: ${selector}`);
  return el;
}

export function create<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Pick<HTMLElement, 'className' | 'textContent' | 'title'>> = {},
  ...children: Node[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...children);
  return el;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(message: string, tone: 'ok' | 'error' = 'ok'): void {
  const el = $('#toast');
  el.textContent = message;
  el.dataset.tone = tone;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), tone === 'error' ? 4000 : 2400);
}

/** Two-step confirmation without window.confirm(). Returns true on the second click. */
export function armButton(btn: HTMLElement, armedLabel: string, ms = 4000): boolean {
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

export function disarm(btn: HTMLElement): void {
  if (!btn.dataset.armed) return;
  clearTimeout(Number(btn.dataset.timer));
  btn.textContent = btn.dataset.label ?? '';
  delete btn.dataset.armed;
}

export function formatCode(code: string): string {
  const h = Math.floor(code.length / 2);
  return `${code.slice(0, h)} ${code.slice(h)}`;
}

export function hueOf(value: string): number {
  let h = 0;
  for (const ch of value) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 360;
  return h;
}

/** First user-perceived character (grapheme), so combining marks and emoji stay intact. */
export function firstGrapheme(value: string): string {
  const [first] = new Intl.Segmenter().segment(value);
  return first?.segment ?? '';
}

export const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`;
