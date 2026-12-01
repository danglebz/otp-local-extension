import { defineConfig } from '@playwright/test';

// Loads the built extension from dist/ (run `pnpm test:e2e`, which builds first).
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  timeout: 60_000,
  use: {
    trace: 'retain-on-failure',
  },
});
