// Backup file export, and import from any supported text: OTP Local backups (plain or
// encrypted), other apps' JSON exports, generic JSON, or text containing otpauth:// links.
import { openWithPassword, sealWithPassword } from './crypto.js';
import { accountsFromJson } from './import-json.js';
import { buildOtpauthUri, normalizeAccount, parseImportText } from './otpauth.js';

export const BACKUP_FORMAT = 'otp-local-backup';

export class EncryptedBackupError extends Error {
  constructor() {
    super('This backup is encrypted — enter its password, then preview again');
    this.name = 'EncryptedBackupError';
  }
}

const portable = (a) => ({
  issuer: a.issuer,
  label: a.label,
  secret: a.secret,
  algorithm: a.algorithm,
  digits: a.digits,
  period: a.period,
  sites: a.sites,
  uri: buildOtpauthUri(a), // lets other authenticator apps import the same file
});

export async function createBackup(accounts, password) {
  const items = accounts.map(portable);
  const base = { format: BACKUP_FORMAT, version: 1, exportedAt: new Date().toISOString(), count: items.length };
  if (!password) return { ...base, encrypted: false, accounts: items };
  const { envelope } = await sealWithPassword(password, items);
  return { ...base, encrypted: true, envelope };
}

/** @returns {Promise<{accounts: object[], skipped: string[]}>} */
export async function readBackup(text, password) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) throw new Error('Nothing to import');

  if (!/^[[{]/.test(trimmed)) {
    const r = parseImportText(trimmed);
    if (!r.accounts.length && !r.skipped.length) throw new Error('Not JSON, and no otpauth:// links found');
    return { accounts: r.accounts, skipped: r.skipped };
  }

  let json;
  try {
    json = JSON.parse(trimmed);
  } catch (err) {
    throw new Error(`Invalid JSON: ${err.message}`);
  }

  if (json?.format !== BACKUP_FORMAT) return accountsFromJson(json);

  let items = json.accounts;
  if (json.encrypted) {
    if (!password) throw new EncryptedBackupError();
    ({ data: items } = await openWithPassword(password, json.envelope));
  }
  const accounts = [];
  const skipped = [];
  for (const item of Array.isArray(items) ? items : []) {
    try {
      accounts.push(normalizeAccount({ ...item, id: undefined, createdAt: undefined }));
    } catch (err) {
      skipped.push(`${item?.issuer || item?.label || '?'}: ${err.message}`);
    }
  }
  return { accounts, skipped };
}

/** Append accounts whose secret is not already present. */
export function mergeAccounts(existing, incoming) {
  const seen = new Set(existing.map((a) => a.secret));
  const merged = [...existing];
  let added = 0;
  let duplicates = 0;
  for (const a of incoming) {
    if (seen.has(a.secret)) {
      duplicates++;
      continue;
    }
    seen.add(a.secret);
    merged.push(a);
    added++;
  }
  return { merged, added, duplicates };
}
