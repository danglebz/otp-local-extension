import type { FillResult } from './types.ts';

/**
 * Injected into the page with `chrome.scripting.executeScript({ func: fillOtpInPage })`.
 * Chrome serialises the function source, so it MUST stay self-contained: no imports
 * used at runtime and no references to anything outside its own body.
 */
export function fillOtpInPage(code: string): FillResult {
  const TYPES = ['text', 'tel', 'number', 'password'];
  const OTP_HINT =
    /otp|one.?time|2fa|mfa|totp|two.?factor|verif|passcode|auth.?code|security.?code|\bcode\b|token|\bpin\b/i;
  const NOT_OTP = /password|user|e-?mail|search|phone|promo|coupon/i;

  const visible = (el: HTMLElement): boolean => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  };
  const usable = (el: Element | null | undefined): el is HTMLInputElement =>
    el instanceof HTMLInputElement && TYPES.includes(el.type) && !el.disabled && !el.readOnly && visible(el);
  const hint = (el: HTMLInputElement): string =>
    [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('data-testid')].join(' ');

  const put = (el: HTMLInputElement, value: string): void => {
    el.focus();
    // Call the prototype's native setter so React/Vue controlled inputs see the change.
    Reflect.set(HTMLInputElement.prototype, 'value', value, el);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;

  const inputs = [...document.querySelectorAll('input')].filter(usable);
  if (usable(active) && !inputs.includes(active)) inputs.push(active); // focused input inside a shadow root
  const boxes = inputs.filter((el) => el.maxLength === 1); // "one digit per box" widgets
  const singles = inputs.filter((el) => el.maxLength !== 1);

  const fillBoxes = (start: number): FillResult => {
    Array.from(code).forEach((ch, i) => {
      const box = boxes[start + i];
      if (box) put(box, ch);
    });
    boxes[start + code.length - 1]?.focus();
    return { ok: true, mode: 'boxes' };
  };

  // 1) Whatever OTP field the user already clicked into.
  if (usable(active) && boxes.includes(active) && boxes.length >= code.length) {
    const i = boxes.indexOf(active);
    return fillBoxes(boxes.length - i >= code.length ? i : 0);
  }
  if (usable(active) && singles.includes(active)) {
    put(active, code);
    return { ok: true, mode: 'focused' };
  }

  // 2) A field that looks like an OTP input.
  const target =
    singles.find((el) => el.autocomplete === 'one-time-code') ??
    singles.find((el) => OTP_HINT.test(hint(el)) && !NOT_OTP.test(hint(el)));
  if (target) {
    put(target, code);
    return { ok: true, mode: 'hint' };
  }
  if (boxes.length >= code.length) return fillBoxes(0);

  // 3) A lone numeric field (inputmode=numeric / type=tel / digit pattern).
  const numeric = singles.filter(
    (el) =>
      !NOT_OTP.test(hint(el)) &&
      (el.inputMode === 'numeric' || el.type === 'tel' || el.type === 'number' || /\\d|\[0-9\]/.test(el.pattern)),
  );
  const only = numeric.length === 1 ? numeric[0] : undefined;
  if (only) {
    put(only, code);
    return { ok: true, mode: 'numeric' };
  }
  return { ok: false };
}
