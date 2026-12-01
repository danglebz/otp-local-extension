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

- **Commits:** [Conventional Commits](https://www.conventionalcommits.org/) — `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, `ci:` (enforced by commitlint; they drive releases).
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

Releases are cut by [semantic-release](https://github.com/semantic-release/semantic-release), but only when you
start one: open **Actions → CI → Run workflow**, pick `main` and run it (or `gh workflow run ci.yml --ref main`).
Pushes to `main` only run the checks. Once the checks pass, the commits since the last tag are analysed and their
types decide the version:

| Commit                                                             | Release                 |
| ------------------------------------------------------------------ | ----------------------- |
| `fix: …`, `perf: …`                                                | patch (`1.2.0 → 1.2.1`) |
| `feat: …`                                                          | minor (`1.2.0 → 1.3.0`) |
| `feat!: …` or a `BREAKING CHANGE:` footer                          | major (`1.2.0 → 2.0.0`) |
| `docs:`, `chore:`, `ci:`, `refactor:`, `test:`, `style:`, `build:` | no release              |

If only no-release commits have landed since the last tag, the run finishes without a new version.
When a release is due, CI bumps `package.json`, prepends the notes to `CHANGELOG.md`, commits them as
`chore(release): X.Y.Z [skip ci]`, tags `vX.Y.Z` and publishes a GitHub Release with `otp-local-X.Y.Z.zip`.
Never edit the version or the changelog by hand, and never create release tags manually.

Commit messages are checked by commitlint on every pull request. Merge with **Rebase** (or squash with a
Conventional Commit title) so the commit types reach `main` intact.

The manifest contains a public `key` that pins the extension ID for unpacked installs. Remove it from the zip before uploading to the Chrome Web Store, which assigns its own ID.
