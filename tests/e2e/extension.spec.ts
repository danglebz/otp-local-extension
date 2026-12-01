import { readFile } from 'node:fs/promises';
import path from 'node:path';
import QRCode from 'qrcode';
import { totp } from '../../src/lib/totp.ts';
import { PINNED_EXTENSION_ID, addAccount, expect, test } from './fixtures.ts';

const FIXTURES = path.join(import.meta.dirname, 'fixtures');

test('loads with the pinned extension ID and shows the empty state', async ({ openApp, extensionId }) => {
  expect(extensionId).toBe(PINNED_EXTENSION_ID);
  const page = await openApp();
  await expect(page.locator('#empty')).toBeVisible();
});

test('adds an account manually and shows the RFC 6238 code', async ({ openApp }) => {
  const page = await openApp();
  await page.click('#btn-add-empty');
  await page.fill('[name=issuer]', 'GitHub');
  await page.fill('[name=label]', 'bob@example.com');
  await page.fill('[name=secret]', 'jbsw y3dp ehpk 3pxp');
  await expect(page.locator('#preview')).toHaveText(/Current code: \d{3} \d{3}/);
  await page.fill('[name=sites]', 'https://github.com/login, localhost:3000');
  await page.click('#edit-form button[type=submit]');

  const code = page.locator('.acct-code').first();
  await expect(code).toHaveText(/\d{3} \d{3}/);
  const shown = (await code.textContent())?.replace(/\s/g, '');
  const now = Date.now();
  const candidates = await Promise.all(
    [now - 1000, now].map(async (t) => (await totp({ secret: 'JBSWY3DPEHPK3PXP' }, t)).code),
  );
  expect(candidates).toContain(shown);

  // Validation: bad secret, duplicate secret.
  await page.click('#btn-add');
  await page.fill('[name=issuer]', 'Bad');
  await page.fill('[name=secret]', 'ABC18');
  await page.click('#edit-form button[type=submit]');
  await expect(page.locator('#edit-error')).toHaveText(/invalid character/);
  await page.fill('[name=secret]', 'JBSWY3DPEHPK3PXP');
  await page.click('#edit-form button[type=submit]');
  await expect(page.locator('#edit-error')).toHaveText(/already saved as “GitHub”/);
});

test('decodes an otpauth QR code from an image', async ({ openApp }) => {
  const page = await openApp();
  const supported = await page.evaluate(async () => {
    const Detector = (globalThis as { BarcodeDetector?: { getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
    return Boolean(Detector && (await Detector.getSupportedFormats()).includes('qr_code'));
  });
  test.skip(!supported, 'BarcodeDetector is only available on macOS / ChromeOS / Android');

  const png = await QRCode.toBuffer(
    'otpauth://totp/Discord:alice?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Discord',
    { width: 300 },
  );
  await page.click('#btn-add-empty');
  await page.setInputFiles('#qr-file', { name: 'qr.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('[name=issuer]')).toHaveValue('Discord');
  await expect(page.locator('[name=label]')).toHaveValue('alice');
  await page.click('#edit-form button[type=submit]');
  await expect(page.locator('.acct-issuer')).toHaveText(['Discord']);
});

test('imports links and JSON pasted into the add view', async ({ openApp }) => {
  const page = await openApp();
  await addAccount(page, 'GitHub', 'bob', 'JBSWY3DPEHPK3PXP');
  const toast = page.locator('#toast');

  // Google Authenticator export — its only account has the same secret → reported as existing.
  await page.click('#btn-add');
  await page.fill(
    '#paste-input',
    'otpauth-migration://offline?data=CjEKCkhlbGxvId6tvu8SGEV4YW1wbGU6YWxpY2VAZ29vZ2xlLmNvbRoHRXhhbXBsZTAC',
  );
  await expect(toast).toHaveText(/1 already existed/);

  // A single otpauth link prefills the form for review.
  await page.click('#btn-add');
  await page.fill(
    '#paste-input',
    'otpauth://totp/Example:alice@google.com?secret=MFRGGZDFMZTWQ2LK&issuer=Example&digits=8&period=60',
  );
  await expect(page.locator('[name=issuer]')).toHaveValue('Example');
  await expect(page.locator('[name=digits]')).toHaveValue('8');
  await expect(page.locator('[name=period]')).toHaveValue('60');
  await page.click('#edit-form button[type=submit]');

  // JSON is imported in bulk.
  await page.click('#btn-add');
  await page.fill('#paste-input', '[{"service":"Jira","email":"pm@x.test","totpSecret":"KRSXG5CTMVRXEZLU"}]');
  await expect(toast).toHaveText(/Imported 1 account/);
  await expect(page.locator('.acct')).toHaveCount(3);

  await page.fill('#search', 'jir');
  await expect(page.locator('.acct-issuer')).toHaveText(['Jira']);
});

test('imports JSON from Settings with a preview', async ({ openApp }) => {
  const page = await openApp();
  const json = await readFile(path.join(FIXTURES, 'team-accounts.json'), 'utf8');
  await page.click('#btn-settings');

  await page.fill('#import-text', '[{"issuer": "A", "secret": }]');
  await page.click('#btn-import-check');
  await expect(page.locator('#import-error')).toHaveText(/Invalid JSON/);

  await page.fill('#import-text', json);
  await page.click('#btn-import-check');
  await expect(page.locator('#import-summary')).toHaveText('Found 3 accounts');
  await expect(page.locator('#import-list li')).toHaveCount(3);
  await expect(page.locator('#btn-import-confirm')).toHaveText('Import 3 accounts');
  await page.click('#btn-import-confirm');
  await expect(page.locator('#toast')).toHaveText(/Imported 3 accounts/);

  // Re-importing the same file: everything is marked as already saved.
  await page.fill('#import-text', json);
  await page.click('#btn-import-check');
  await expect(page.locator('#import-list .tag.dup')).toHaveCount(3);
  await expect(page.locator('#btn-import-confirm')).toBeDisabled();
});

test('master password encrypts storage, locks and unlocks', async ({ openApp, serviceWorker }) => {
  const page = await openApp();
  await addAccount(page, 'GitHub', 'bob', 'JBSWY3DPEHPK3PXP');
  await page.click('#btn-settings');
  await expect(page.locator('#pw-status')).toHaveAttribute('data-tone', 'warn');

  await page.fill('[name=next]', 'short');
  await page.fill('[name=confirm]', 'short');
  await page.click('#pw-submit');
  await expect(page.locator('#pw-error')).toHaveText(/at least 8/);

  await page.fill('[name=next]', 'super-secret-1');
  await page.fill('[name=confirm]', 'super-secret-1');
  await page.click('#pw-submit');
  await expect(page.locator('#pw-status')).toHaveAttribute('data-tone', 'ok', { timeout: 10_000 });
  const stored = await serviceWorker.evaluate(() => chrome.storage.local.get(null));
  expect(JSON.stringify(stored)).not.toContain('JBSWY3DPEHPK3PXP');

  await page.click('#view-settings .btn-back');
  await page.click('#btn-lock');
  await expect(page.locator('#view-locked')).toBeVisible();
  await page.reload();
  await page.fill('#unlock-password', 'wrong');
  await page.click('#unlock-form button[type=submit]');
  await expect(page.locator('#unlock-error')).toHaveText(/Wrong password/, { timeout: 10_000 });
  await page.fill('#unlock-password', 'super-secret-1');
  await page.click('#unlock-form button[type=submit]');
  await expect(page.locator('.acct')).toHaveCount(1, { timeout: 10_000 });

  // Auto-lock (alarm / screen lock) clears the session key; open pages react immediately.
  await serviceWorker.evaluate(() => chrome.storage.session.remove('vaultKey'));
  await expect(page.locator('#view-locked')).toBeVisible();
});

test('exports an encrypted backup and restores it', async ({ openApp }) => {
  const page = await openApp();
  await addAccount(page, 'GitHub', 'bob', 'JBSWY3DPEHPK3PXP');
  await addAccount(page, 'AWS', 'root', 'MFRGGZDFMZTWQ2LK');
  await page.click('#btn-settings');
  await page.fill('#backup-password', 'backup-pass-1');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  const file = await download.path();
  const backup = JSON.parse(await readFile(file, 'utf8')) as { encrypted: boolean; count: number };
  expect(backup).toMatchObject({ encrypted: true, count: 2 });
  expect(JSON.stringify(backup)).not.toContain('JBSWY3DPEHPK3PXP');

  // Delete one account (two-step confirm), then restore it from the backup file.
  await page.click('#view-settings .btn-back');
  await page.locator('.acct .btn-edit').first().click();
  await page.click('#btn-delete');
  await page.click('#btn-delete');
  await expect(page.locator('.acct')).toHaveCount(1);

  await page.click('#btn-settings');
  await page.setInputFiles('#import-file', file);
  await expect(page.locator('#import-password-wrap')).toBeVisible();
  await page.fill('#import-password', 'nope');
  await page.click('#btn-import-check');
  await expect(page.locator('#import-error')).toHaveText(/Wrong password/, { timeout: 10_000 });
  await page.fill('#import-password', 'backup-pass-1');
  await page.press('#import-password', 'Enter');
  await expect(page.locator('#btn-import-confirm')).toHaveText('Import 1 account', { timeout: 10_000 });
  await page.click('#btn-import-confirm');
  await expect(page.locator('#toast')).toHaveText(/Imported 1 account/);
});
