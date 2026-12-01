// The function Chrome injects into web pages, exercised against typical OTP form markups.
import { type Page, expect, test } from '@playwright/test';
import { fillOtpInPage } from '../../src/lib/fill.ts';

async function run(page: Page, html: string, focus?: string) {
  await page.setContent(html);
  if (focus) await page.focus(focus);
  return page.evaluate(fillOtpInPage, '123456');
}

test('fills an autocomplete="one-time-code" input', async ({ page }) => {
  const r = await run(page, '<form><input name=user value=bob><input autocomplete="one-time-code" id=otp></form>');
  expect(r.ok).toBe(true);
  await expect(page.locator('#otp')).toHaveValue('123456');
});

test('fills six single-digit boxes', async ({ page }) => {
  const boxes = [0, 1, 2, 3, 4, 5].map((i) => `<input maxlength=1 id=b${String(i)} style="width:30px">`).join('');
  const r = await run(page, `<div>${boxes}</div>`);
  expect(r).toEqual({ ok: true, mode: 'boxes' });
  expect(await page.evaluate(() => [...document.querySelectorAll('input')].map((i) => i.value).join(''))).toBe(
    '123456',
  );
});

test('finds a field by name / placeholder', async ({ page }) => {
  const r = await run(page, '<input name=email><input name=mfaCode placeholder="Verification code">');
  expect(r.ok).toBe(true);
  await expect(page.locator('[name=mfaCode]')).toHaveValue('123456');
});

test('prefers the focused input', async ({ page }) => {
  const r = await run(page, '<input name=a><input name=b id=f>', '#f');
  expect(r).toEqual({ ok: true, mode: 'focused' });
  await expect(page.locator('#f')).toHaveValue('123456');
});

test('fills a lone numeric field', async ({ page }) => {
  const r = await run(page, '<input name=q type=search><input id=n inputmode=numeric>');
  expect(r).toEqual({ ok: true, mode: 'numeric' });
  await expect(page.locator('#n')).toHaveValue('123456');
});

test('does not touch a plain login form', async ({ page }) => {
  const r = await run(page, '<input name=username><input type=password name=password>');
  expect(r.ok).toBe(false);
});

test('fires input events so framework-controlled inputs update', async ({ page }) => {
  await page.setContent('<input id=x name=code>');
  await page.evaluate(() => {
    const w = window as unknown as { got: string[] };
    w.got = [];
    document.querySelector('#x')?.addEventListener('input', (e) => w.got.push((e.target as HTMLInputElement).value));
  });
  const r = await page.evaluate(fillOtpInPage, '123456');
  expect(r.ok).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { got: string[] }).got)).toContain('123456');
});
