# OTP Local

[![CI](https://github.com/danglebz/otp-local-extension/actions/workflows/ci.yml/badge.svg)](https://github.com/danglebz/otp-local-extension/actions/workflows/ci.yml)
[![CodeQL](https://github.com/danglebz/otp-local-extension/actions/workflows/codeql.yml/badge.svg)](https://github.com/danglebz/otp-local-extension/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/danglebz/otp-local-extension/badge)](https://scorecard.dev/viewer/?uri=github.com/danglebz/otp-local-extension)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An offline 2FA (TOTP) authenticator for Chrome — a Google Authenticator / Authy replacement that lives in your browser. Secrets never leave your computer: no server, no sync, no analytics, and no runtime dependencies (only Chrome's built-in WebCrypto).

## Features

- **Add accounts** by scanning a QR code on the current page, uploading or pasting a QR image, pasting `otpauth://` links, importing a Google Authenticator export, or typing the secret (with a live code preview).
- **Copy or fill** codes into the page in one click, or press <kbd>⌥⇧F</kbd> / <kbd>Alt+Shift+F</kbd> to fill the code for the current site.
- **Bulk import JSON** with a preview: a simple documented format, common field names, and exports from Aegis, 2FAS and Bitwarden.
- **Optional master password**: AES-256-GCM encryption at rest, auto-lock after inactivity or when the screen locks.
- **Encrypted backups** that also contain standard `otpauth://` links, so other apps can import them.
- Standards: TOTP per RFC 6238 (SHA-1/256/512, 6–8 digits, any period), verified against the RFC test vectors.

## Install

**From a release (recommended):**

1. Download `otp-local-<version>.zip` from [Releases](https://github.com/danglebz/otp-local-extension/releases), [verify it](SECURITY.md#verifying-a-release), and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick the unzipped folder.
3. Pin **OTP Local** from the puzzle-piece menu.

**From source:** see [Development](#development), then load the `dist/` folder.

Extensions and their data are per Chrome profile — switch to the profile you want first. The extension ID is pinned (`oobkhjnjknfpooihalficfaahhmlphpn`), so your data stays attached even if you load it from a different folder later.

## Usage

| To…                            | Do this                                                                                                                |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Add from a QR code on a site   | Open the site's 2FA setup page → click the icon → **＋** → **Scan QR on this page** (the site is linked automatically) |
| Add from a QR image            | **＋** → **Upload QR image**, drag an image in, or press ⌘V / Ctrl+V                                                   |
| Move from Google Authenticator | In the app: Transfer accounts → Export → upload a screenshot of the QR, or paste the `otpauth-migration://` link       |
| Bulk-import JSON               | **Settings → Import** → paste JSON or choose a file → **Preview import** → confirm                                     |
| Copy a code                    | Click the digits (or search and press Enter to copy the first match)                                                   |
| Fill a code into the page      | The ⤓ button next to an account, or <kbd>⌥⇧F</kbd> (fills directly when exactly one account is linked to the site)     |
| Open the popup                 | <kbd>⌥⇧O</kbd> — change shortcuts at `chrome://extensions/shortcuts`                                                   |

Accounts linked to the current site (the **Sites** field) are listed first with a **This site** tag. `localhost` matches every port, and `example.com` also matches its subdomains.

### JSON import format

```json
[
  {
    "issuer": "GitHub",
    "label": "you@example.com",
    "secret": "JBSWY3DPEHPK3PXP",
    "sites": ["github.com"],
    "digits": 6,
    "period": 30,
    "algorithm": "SHA1"
  }
]
```

Only `secret` plus `issuer` or `label` are required. Also accepted: a map like `{ "GitHub": "SECRET" }`, any object with a field holding an `otpauth://` link (at any depth), common field names (`account`, `username`, `email`, `service`, `name`, `totpSecret`, `key`, `url`, …), unencrypted exports from **Aegis**, **2FAS** and **Bitwarden**, encrypted **OTP Local** backups, and plain text containing `otpauth://` links. HOTP and Steam entries are reported as skipped.

## Security

Read [SECURITY.md](SECURITY.md) for the threat model, the cryptography and how to report a vulnerability. In short:

- Set a **master password** (Settings) to encrypt every secret with AES-256-GCM (PBKDF2-SHA256, 600,000 iterations). Without one, secrets are stored unencrypted in the Chrome profile.
- The unlocked key lives only in memory and is discarded on lock, inactivity timeout, screen lock or browser exit.
- No host permissions and no network access; a strict Content Security Policy blocks remote and inline code.
- A forgotten master password can't be recovered — keep a backup.

Privacy: OTP Local collects nothing. See [PRIVACY.md](PRIVACY.md).

## Development

Requirements: **Node 24** (see `.nvmrc`) and **pnpm** (version pinned in `package.json`, provided by Corepack).

```bash
nvm use            # Node 24 from .nvmrc
corepack enable    # provides the pinned pnpm version
pnpm install
pnpm dev           # rebuilds dist/ on change — load dist/ unpacked, then click ↻ after edits
```

| Script           | What it does                                                  |
| ---------------- | ------------------------------------------------------------- |
| `pnpm build`     | Production build into `dist/`                                 |
| `pnpm dev`       | Watch mode with inline source maps                            |
| `pnpm typecheck` | `tsc` (strict) for the extension and the tests                |
| `pnpm lint`      | ESLint with `typescript-eslint` strict type-checked rules     |
| `pnpm format`    | Prettier                                                      |
| `pnpm test`      | Unit tests (Vitest); `pnpm test:coverage` enforces thresholds |
| `pnpm test:e2e`  | Builds, then runs Playwright against the real extension       |
| `pnpm check`     | Everything CI runs                                            |
| `pnpm zip`       | Builds and packs `otp-local-<version>.zip`                    |

### Project layout

```text
src/
  manifest.json         MV3 manifest (version is injected from package.json at build time)
  background.ts         service worker: fill shortcut + auto-lock
  popup/                popup UI (also served as a full tab via ?tab=1)
    main.ts             boot, unlock gate, routing
    state.ts, dom.ts    shared state, event wiring, DOM helpers
    views/              list, editor, settings, importer, locked
  lib/                  framework-free core, fully unit-tested
    totp.ts             HOTP/TOTP (RFC 4226 / 6238)
    otpauth.ts          otpauth:// + Google Authenticator export parsing, site matching
    import-json.ts      JSON import (generic + Aegis / 2FAS / Bitwarden)
    backup.ts           backup export / import routing
    crypto.ts           PBKDF2 + AES-GCM
    vault.ts            storage, encryption, locking
    fill.ts             function injected into pages to fill OTP fields
    qr.ts               QR decoding via the built-in BarcodeDetector
tests/
  unit/                 Vitest (RFC vectors, parsers, vault, importers)
  e2e/                  Playwright: loads dist/ in Chromium
scripts/                build, zip and icon generation
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for conventions and the release process.

## Limitations

- TOTP only — HOTP and Steam Guard aren't supported.
- QR scanning uses Chrome's built-in barcode detector, which ships on macOS, ChromeOS and Android. On Windows/Linux, paste the `otpauth://` link or type the secret.
- Filling works in the page's main frame; for OTP fields inside cross-origin iframes, copy the code instead. `chrome://` pages and the Chrome Web Store can't be filled.
- Choosing a file opens the extension in a full tab, because file pickers close the popup.

## License

[MIT](LICENSE) © 2026 Danglebz
