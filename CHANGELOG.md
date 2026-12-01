# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [1.2.0] - 2026-12-01

### Upgrade notes

- The extension is now built: load **`dist/`** (after `pnpm build`) or the release zip, instead of the old `extension/` folder.
- The extension ID is now pinned, so this is the **last time** it changes. Because the old ID was derived from the folder path, **download a backup (Settings → Backup) from the old install first**, then import it into the new one (Settings → Import) and remove the old install.

### Changed

- Rewritten in strict TypeScript, bundled with esbuild into `dist/`.
- Popup split into focused modules (list, editor, settings, importer, locked); every event handler routes errors to one handler.
- Avatar initials use `Intl.Segmenter`, so names starting with combining marks or emoji render correctly.

### Added

- Pinned extension ID (public `key` in the manifest).
- Strict Content Security Policy: `object-src 'none'; base-uri 'none'; frame-ancestors 'none'`.
- Vitest unit tests with enforced coverage thresholds; Playwright end-to-end tests against the real extension.
- ESLint (`typescript-eslint` strict type-checked), Prettier, EditorConfig.
- GitHub Actions: CI, CodeQL and tag-driven releases; Dependabot; actions pinned to commit SHAs.
- SECURITY.md (threat model, cryptography, permissions), PRIVACY.md, CONTRIBUTING.md, issue and PR templates.
- MIT license.

## [1.1.0] - 2026-12-01

### Added

- JSON import with preview: documented format, field-name aliases, nested data, `{ issuer: secret }` maps, and exports from Aegis, 2FAS and Bitwarden.
- JSON can also be pasted into the Add account screen.

### Changed

- All UI text, messages and documentation are in English.

## [1.0.0] - 2026-12-01

### Added

- Offline TOTP authenticator: add accounts by QR (page capture or image), `otpauth://` links, Google Authenticator export or manual entry.
- Copy or fill codes; <kbd>Alt+Shift+F</kbd> fills the code for the current site.
- Optional master password (AES-256-GCM, PBKDF2 600k), auto-lock, encrypted backups.

[1.2.0]: https://github.com/danglebz/otp-local-extension/releases/tag/v1.2.0
