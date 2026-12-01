// Injected into the page with chrome.scripting.executeScript({ func: fillOtpInPage }).
// Must stay self-contained: no imports, no references to outer scope.
export function fillOtpInPage(code) {
  const TYPES = ['text', 'tel', 'number', 'password'];
  const OTP_HINT =
    /otp|one.?time|2fa|mfa|totp|two.?factor|verif|passcode|auth.?code|security.?code|\bcode\b|token|\bpin\b/i;
  const NOT_OTP = /password|user|e-?mail|search|phone|promo|coupon/i;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  };
  const usable = (el) =>
    el instanceof HTMLInputElement && TYPES.includes(el.type) && !el.disabled && !el.readOnly && visible(el);
  const hint = (el) =>
    [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('data-testid')].join(' ');

  const put = (el, value) => {
    el.focus();
    setValue.call(el, value); // native setter so React/Vue controlled inputs see the change
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;

  const inputs = [...document.querySelectorAll('input')].filter(usable);
  if (usable(active) && !inputs.includes(active)) inputs.push(active); // focused input inside a shadow root
  const boxes = inputs.filter((el) => el.maxLength === 1); // "one digit per box" widgets
  const singles = inputs.filter((el) => el.maxLength !== 1);

  const fillBoxes = (start) => {
    [...code].forEach((ch, i) => put(boxes[start + i], ch));
    boxes[start + code.length - 1].focus();
    return { ok: true, mode: 'boxes' };
  };

  // 1) Whatever OTP field the user already clicked into.
  if (boxes.includes(active) && boxes.length >= code.length) {
    const i = boxes.indexOf(active);
    return fillBoxes(boxes.length - i >= code.length ? i : 0);
  }
  if (singles.includes(active)) {
    put(active, code);
    return { ok: true, mode: 'focused' };
  }

  // 2) A field that looks like an OTP input.
  const target =
    singles.find((el) => el.autocomplete === 'one-time-code') ||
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
  if (numeric.length === 1) {
    put(numeric[0], code);
    return { ok: true, mode: 'numeric' };
  }
  return { ok: false };
}
