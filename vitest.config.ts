import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    setupFiles: ['tests/unit/setup.ts'],
    environment: 'node',
    // Vault/backup tests run real PBKDF2 at the production 600k iterations, several times per test.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/lib/**/*.ts'],
      // fill.ts runs inside web pages and qr.ts needs Chrome's BarcodeDetector: both are covered by e2e.
      exclude: ['src/lib/fill.ts', 'src/lib/qr.ts', 'src/lib/types.ts'],
      reporter: ['text', 'html', 'lcov'],
      thresholds: { lines: 90, functions: 90, branches: 80, statements: 90 },
    },
  },
});
