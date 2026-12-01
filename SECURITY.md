# Security Policy

## Reporting a vulnerability

Please **do not open a public issue**. Report privately through
[GitHub Security Advisories](https://github.com/danglebz/otp-local-extension/security/advisories/new).
Include the affected version, steps to reproduce and the impact. You can expect an initial reply within 7 days.

Never include real OTP secrets, backup files or `otpauth://` links in a report — use throwaway test secrets.

## Supported versions

Only the latest release receives security fixes.

## Verifying a release

Every release zip is built by GitHub Actions from a tagged commit, with a signed
[build provenance attestation](https://docs.github.com/actions/security-for-github-actions/using-artifact-attestations)
and a SHA-256 checksum:

```bash
gh attestation verify otp-local-X.Y.Z.zip --repo danglebz/otp-local-extension
shasum -a 256 -c otp-local-X.Y.Z.zip.sha256
```

Only install zips that pass both checks.

## Threat model

OTP Local stores TOTP secrets locally in a Chrome profile and generates codes offline.

**It is designed to protect against:**

- **Disk or profile theft / backups of the profile folder** — when a master password is set, secrets are encrypted at rest (see below). The decryption key is never written to disk.
- **Web pages and other extensions** — extension storage is isolated per extension. OTP Local has no content scripts and no host permissions; it only touches a page when you click an action or press its shortcut (`activeTab`). The unlocked key lives in `chrome.storage.session`, which is restricted to the extension's own pages and service worker.
- **Code injection into the extension** — a strict Content Security Policy (`script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`) blocks remote, inline and `eval`'d code, and the extension cannot be framed.
- **Network exfiltration** — the extension makes no network requests at all.
- **Malicious import files** — imported JSON/backup data is treated as untrusted: parsed with `JSON.parse` only, validated field by field, rendered with `textContent` (never as HTML), and encrypted envelopes are shape-checked before use.

**It does not protect against:**

- Malware running as your OS user, a compromised browser, or a keylogger — these can read the vault while it is unlocked or capture the master password.
- Someone using your unlocked computer while the vault is unlocked — keep the auto-lock enabled.
- **The "same device" trade-off:** keeping 2FA codes in the same browser that stores your passwords means one compromised device can yield both factors. For high-value accounts, prefer a separate device or a hardware security key.

## Cryptography

| Item             | Choice                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------- |
| Key derivation   | PBKDF2-HMAC-SHA256, 600,000 iterations (OWASP recommendation), 128-bit random salt        |
| Encryption       | AES-256-GCM, fresh 96-bit random IV for every write                                       |
| Implementation   | WebCrypto (`crypto.subtle`) only — no custom or third-party crypto code                   |
| Unlocked key     | Raw AES key in `chrome.storage.session` (memory only), removed on lock                    |
| Auto-lock        | `chrome.alarms` inactivity timer (default 15 min) and `chrome.idle` screen-lock detection |
| Password changes | Always require the current password; data is re-encrypted under a new salt                |
| Backups          | Optional password; same PBKDF2 + AES-GCM envelope as the vault                            |

TOTP/HOTP follow RFC 6238 / RFC 4226 and are tested against the RFC test vectors.

## Permissions

| Permission       | Why                                                                                                                                      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `activeTab`      | Read the current tab's URL to match accounts, capture it to scan a QR, fill a code — only after you click the icon or press the shortcut |
| `scripting`      | Inject the fill function into the active tab on demand                                                                                   |
| `storage`        | Keep accounts and settings locally; hold the unlocked key in session memory                                                              |
| `alarms`         | Auto-lock after inactivity                                                                                                               |
| `idle`           | Lock when the computer's screen locks                                                                                                    |
| `clipboardWrite` | Copy codes                                                                                                                               |

There are no host permissions, content scripts, remote code or network requests.

## Development practices

- Strict TypeScript and type-aware linting; CodeQL (`security-extended`) on every push and weekly; OpenSSF Scorecard weekly.
- Zero runtime dependencies; dev dependencies are installed with pnpm's `minimumReleaseAge` (3 days) and only allow-listed install scripts.
- GitHub Actions are pinned to commit SHAs with least-privilege permissions; Dependabot keeps actions and packages current.
- Repository: Dependabot alerts and security updates, secret scanning with push protection, and private vulnerability reporting are enabled. Rulesets block force-pushes and deletion of `main`, and make release tags (`v*`) immutable.
- Releases are cut only by CI (semantic-release from Conventional Commits, enforced by commitlint) and ship with provenance attestations and checksums.
- The signing key that fixes the extension ID is **not** in the repository (only its public half, in `src/manifest.json`).
