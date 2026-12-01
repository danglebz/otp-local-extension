export const ALGORITHMS = ['SHA1', 'SHA256', 'SHA512'] as const;
export type Algorithm = (typeof ALGORITHMS)[number];
export type Digits = 6 | 7 | 8;

/** A validated TOTP account as stored in the vault. */
export interface Account {
  id: string;
  issuer: string;
  label: string;
  /** Normalised Base32 (uppercase, no spaces or padding). */
  secret: string;
  algorithm: Algorithm;
  digits: Digits;
  /** Seconds per code. */
  period: number;
  /** Hostnames this account is linked to, used to match the current tab. */
  sites: string[];
  createdAt: number;
}

/** Loose input from forms, URIs and imported files; validated by `normalizeAccount()`. */
export interface AccountInput {
  id?: string | undefined;
  issuer?: unknown;
  label?: unknown;
  secret?: unknown;
  algorithm?: unknown;
  digits?: unknown;
  period?: unknown;
  sites?: unknown;
  createdAt?: unknown;
}

export interface ImportResult {
  accounts: Account[];
  /** Human-readable reasons for entries that could not be imported. */
  skipped: string[];
}

export interface Envelope {
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  cipher: 'AES-256-GCM';
  iv: string;
  ct: string;
}

export type StoredVault =
  { version: 1; encrypted: false; accounts: Account[] } | { version: 1; encrypted: true; envelope: Envelope };

export interface Settings {
  /** 0 = only lock when Chrome closes. */
  autoLockMinutes: number;
  lockOnScreenLock: boolean;
}

export interface VaultStatus {
  encrypted: boolean;
  locked: boolean;
}

export interface FillResult {
  ok: boolean;
  mode?: 'boxes' | 'focused' | 'hint' | 'numeric';
}
