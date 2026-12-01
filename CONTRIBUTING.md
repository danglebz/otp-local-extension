# Contributing

Thanks for helping improve OTP Local! This guide covers setup, conventions and releases.

## Setup

```bash
nvm use            # Node 24 (.nvmrc)
corepack enable    # pnpm version pinned in package.json
pnpm install
pnpm dev           # watch build into dist/
```

Load `dist/` with **Load unpacked** in `chrome://extensions`, then click ↻ on the card after each rebuild.
Use a separate Chrome profile for development, and only throwaway test secrets.

## Before opening a pull request

```bash
pnpm check   # typecheck, lint, format check, unit tests + coverage, build, e2e
```

CI runs the same steps, plus CodeQL.

## Conventions

- **Commits:** [Conventional Commits](https://www.conventionalcommits.org/) — `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, `ci:`.
- **Branches:** `feat/…`, `fix/…`, `chore/…`; open a PR against `main`.
- **TypeScript:** strict mode, no `any`, no non-null assertions; validate anything that comes from storage, files or pages.
- **No runtime dependencies.** Prefer platform APIs (WebCrypto, `BarcodeDetector`, `Intl`). Dev dependencies are fine.
- **`src/lib/` stays framework-free and unit-tested.** UI code lives in `src/popup/`.
- **`src/lib/fill.ts` must stay self-contained.** Chrome serialises `fillOtpInPage` and runs it in the page, so it can't use imports or outer variables at runtime.
- **Permissions:** adding a permission or host permission needs a justification in the PR and an update to SECURITY.md.
- **Never commit secrets.** `.gitignore` blocks `*.pem`, `*.secrets.json` and backup files, but double-check your diff.
- User-facing text is plain, specific English; errors say what to do next.

## Tests

- **Unit** (`tests/unit`, Vitest): pure logic in `src/lib`. Coverage thresholds are enforced (`pnpm test:coverage`).
- **End-to-end** (`tests/e2e`, Playwright): loads the built extension in Chromium. The QR test is skipped where Chrome has no `BarcodeDetector` (e.g. Linux CI).

## Releasing

1. Update `version` in `package.json` (the manifest version is injected at build time).
2. Add a section to `CHANGELOG.md`.
3. Commit (`chore(release): vX.Y.Z`), then tag and push:
   ```bash
   git tag vX.Y.Z && git push origin main vX.Y.Z
   ```
4. The **Release** workflow checks the tag matches `package.json`, runs the tests and publishes a GitHub Release with `otp-local-X.Y.Z.zip`.

The manifest contains a public `key` that pins the extension ID for unpacked installs. Remove it from the zip before uploading to the Chrome Web Store, which assigns its own ID.
