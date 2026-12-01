# OTP Local

An offline 2FA (TOTP) authenticator as a Chrome extension — a Google Authenticator / Authy replacement that lives in your browser. Secrets stay on this computer: no server, no sync, no third-party code (only Chrome's built-in WebCrypto).

## Install (load unpacked)

1. Switch to the Chrome profile you want to use it in (extensions and accounts are per profile).
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension/` folder (not the repo root).
4. Pin **OTP Local** from the puzzle-piece menu.

After pulling changes, click ↻ on the extension card in `chrome://extensions` to reload it. Don't move or delete the folder — Chrome loads the extension from it.

## Usage

| To… | Do this |
|---|---|
| Add from a QR code on a site | Open the site's 2FA setup page → click the icon → **＋** → **Scan QR on this page** (the site is linked automatically) |
| Add from a QR image | **＋** → **Upload QR image**, drag an image in, or press ⌘V / Ctrl+V |
| Move from Google Authenticator | In the app: Transfer accounts → Export → screenshot the QR and upload it, or paste the `otpauth-migration://` link |
| Bulk-import JSON | **Settings → Import**: paste JSON or choose a file → **Preview import** → confirm |
| Add manually | Fill in issuer / account / secret — a live code preview lets you compare with your old app before saving |
| Copy a code | Click the digits (or search and press Enter to copy the first match) |
| Fill a code into the page | The ⤓ button next to an account, or **⌥⇧F** (fills immediately when exactly one account is linked to the site; otherwise opens the popup so you can pick) |
| Open the popup | **⌥⇧O** — change shortcuts at `chrome://extensions/shortcuts` |

Accounts linked to the current site (the **Sites** field) are listed first with a **This site** tag. `localhost` matches every port, and `example.com` also matches its subdomains.

## JSON import format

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

Only `secret` plus `issuer` or `label` are required. The importer also understands:

- a simple map: `{ "GitHub": "JBSWY3DPEHPK3PXP", "AWS": "..." }`
- any object with a field holding an `otpauth://` link, at any nesting depth
- common field names: `account`, `username`, `email`, `service`, `name`, `title`, `totpSecret`, `key`, `totp`, `url`, …
- unencrypted exports from **OTP Local**, **Aegis**, **2FAS** and **Bitwarden**
- encrypted OTP Local backups (you'll be asked for the backup password)
- plain text containing `otpauth://` / `otpauth-migration://` links

Every import shows a preview first; accounts whose secret is already saved are marked and skipped. HOTP and Steam entries are listed as skipped.

## Security

- **Set a master password** (Settings) to encrypt every secret with AES-256-GCM (key from PBKDF2-SHA256, 600,000 iterations) before it touches disk. Without one, secrets are stored unencrypted in the Chrome profile.
- While unlocked, the key is held in memory only (`chrome.storage.session`). It is discarded when Chrome closes, after the inactivity timeout (default 15 minutes), when the screen locks, or when you click 🔒.
- Changing or removing the password always requires the current one.
- **A forgotten master password can't be recovered.** Download a backup (optionally password-protected). Backup files include an `otpauth://` link per account, so other authenticator apps can import them.
- Permissions: `activeTab` (read the URL / capture / fill only the tab you invoked it on), `scripting`, `storage`, `alarms` (auto-lock), `idle` (lock on screen lock), `clipboardWrite`. No host permissions, no network requests.
- Don't commit files containing real secrets to this repo — `.gitignore` excludes `*.secrets.json` and `secrets/` as a safety net.

## Limitations

- TOTP only (SHA1/SHA256/SHA512, 6–8 digits, any period). HOTP and Steam Guard aren't supported.
- QR scanning uses Chrome's built-in barcode detector, available on macOS, ChromeOS and Android. On Windows/Linux, paste the `otpauth://` link or type the secret.
- Filling works in the page's main frame; for an OTP field inside a cross-origin iframe, copy the code instead. `chrome://` pages and the Chrome Web Store can't be filled.
- Choosing a file (QR image / import file) opens a full tab, because file pickers close the popup.

## Project layout

```
extension/              ← load this folder unpacked
  manifest.json
  background.js         service worker: fill shortcut + auto-lock
  popup/                UI (same page as popup and as a full tab via ?tab=1)
  lib/totp.js           HOTP/TOTP (RFC 4226 / 6238)
  lib/otpauth.js        otpauth:// + Google Authenticator export parsing, site matching
  lib/import-json.js    JSON import (generic + Aegis / 2FAS / Bitwarden)
  lib/backup.js         backup export / import routing
  lib/crypto.js         PBKDF2 + AES-GCM
  lib/vault.js          storage, encryption, locking
  lib/fill.js           function injected into the page to fill OTP fields
  lib/qr.js             QR decoding from images / the visible tab
scripts/make-icons.py   generates the PNG icons
tests/                  unit tests (node --test)
```

## Development

```bash
pnpm test        # or: node --test "tests/*.test.mjs"   (Node 22+)
pnpm icons       # regenerate icons (needs Pillow)
pnpm zip         # pack extension/ into otp-local.zip
```

## License

[MIT](LICENSE) © 2026 Danglebz
