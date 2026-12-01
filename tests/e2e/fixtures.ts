import { type BrowserContext, type Page, type Worker, test as base, chromium } from '@playwright/test';
import path from 'node:path';

export const DIST = path.resolve(import.meta.dirname, '../../dist');
/** Derived from the public "key" in src/manifest.json — stable across machines and folders. */
export const PINNED_EXTENSION_ID = 'oobkhjnjknfpooihalficfaahhmlphpn';

interface Fixtures {
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
  /** Collected page errors/console errors from `openApp` pages; asserted empty after each test. */
  pageErrors: string[];
  openApp: (opts?: { popupSize?: boolean; hash?: string }) => Promise<Page>;
}

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires object destructuring here
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium', // new headless mode, which supports extensions
      acceptDownloads: true,
      args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
    });
    await use(context);
    await context.close();
  },
  serviceWorker: async ({ context }, use) => {
    const [existing] = context.serviceWorkers();
    await use(existing ?? (await context.waitForEvent('serviceworker')));
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },
  // eslint-disable-next-line no-empty-pattern -- Playwright requires object destructuring here
  pageErrors: async ({}, use) => {
    const errors: string[] = [];
    await use(errors);
    base.expect(errors, 'no page or console errors').toEqual([]);
  },
  openApp: async ({ context, extensionId, pageErrors }, use) => {
    await use(async ({ popupSize = false, hash = '' } = {}) => {
      const page = await context.newPage();
      page.on('pageerror', (e) => pageErrors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() === 'error') pageErrors.push(`console: ${m.text()}`);
      });
      if (popupSize) await page.setViewportSize({ width: 360, height: 600 });
      // ?tab=1 = full-tab mode (no active web page behind it)
      await page.goto(`chrome-extension://${extensionId}/popup/popup.html${popupSize ? '' : '?tab=1'}${hash}`);
      return page;
    });
  },
});

export const expect = test.expect;

/** Fill the add form and save. */
export async function addAccount(page: Page, issuer: string, label: string, secret: string): Promise<void> {
  await page.click('#btn-add');
  await page.fill('[name=issuer]', issuer);
  await page.fill('[name=label]', label);
  await page.fill('[name=secret]', secret);
  await page.click('#edit-form button[type=submit]');
  await expect(page.locator('#view-list')).toBeVisible();
}
