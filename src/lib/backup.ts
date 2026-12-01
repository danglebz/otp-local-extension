// Backup file export, and import from any supported text: OTP Local backups (plain or
// encrypted), other apps' JSON exports, generic JSON, or text containing otpauth:// links.
import { openWithPassword, sealWithPassword } from './crypto.ts';
import { accountsFromJson } from './import-json.ts';
import { buildOtpauthUri, errorMessage, normalizeAccount, parseImportText, text } from './otpauth.ts';
import type { Account, Envelope, ImportResult } from './types.ts';

export const BACKUP_FORMAT = 'otp-local-backup';

export interface PortableAccount extends Pick<
  Account,
  'issuer' | 'label' | 'secret' | 'algorithm' | 'digits' | 'period' | 'sites'
> {
  /** otpauth:// link so other authenticator apps can import the same file. */
  uri: string;
}

interface BackupBase {
  format: typeof BACKUP_FORMAT;
  version: 1;
  exportedAt: string;
  count: number;
}

export type BackupFile =
  | (BackupBase & { encrypted: false; accounts: PortableAccount[] })
  | (BackupBase & { encrypted: true; envelope: Envelope });

export class EncryptedBackupError extends Error {
  constructor() {
    super('This backup is encrypted — enter its password, then preview again');
    this.name = 'EncryptedBackupError';
  }
}

const portable = (a: Account): PortableAccount => ({
  issuer: a.issuer,
  label: a.label,
  secret: a.secret,
  algorithm: a.algorithm,
  digits: a.digits,
  period: a.period,
  sites: a.sites,
  uri: buildOtpauthUri(a),
});

export async function createBackup(accounts: Account[], password?: string): Promise<BackupFile> {
  const items = accounts.map(portable);
  const base: BackupBase = {
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    count: items.length,
  };
  if (!password) return { ...base, encrypted: false, accounts: items };
  const { envelope } = await sealWithPassword(password, items);
  return { ...base, encrypted: true, envelope };
}

export async function readBackup(input: string, password?: string): Promise<ImportResult> {
  const trimmed = input.trim();
  if (!trimmed) throw new Error('Nothing to import');

  if (!/^[[{]/.test(trimmed)) {
    const r = parseImportText(trimmed);
    if (!r.accounts.length && !r.skipped.length) throw new Error('Not JSON, and no otpauth:// links found');
    return { accounts: r.accounts, skipped: r.skipped };
  }

  let json: unknown;
  try {
    json = JSON.parse(trimmed);
  } catch (err) {
    throw new Error(`Invalid JSON: ${errorMessage(err)}`, { cause: err });
  }

  const file = json as Partial<Record<keyof BackupBase | 'encrypted' | 'accounts' | 'envelope', unknown>> | null;
  if (file?.format !== BACKUP_FORMAT) return accountsFromJson(json);

  let items: unknown = file.accounts;
  if (file.encrypted) {
    if (!password) throw new EncryptedBackupError();
    ({ data: items } = await openWithPassword(password, file.envelope));
  }
  const accounts: Account[] = [];
  const skipped: string[] = [];
  for (const raw of Array.isArray(items) ? (items as unknown[]) : []) {
    const item = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    try {
      accounts.push(normalizeAccount({ ...item, id: undefined, createdAt: undefined }));
    } catch (err) {
      skipped.push(`${text(item.issuer) || text(item.label) || '?'}: ${errorMessage(err)}`);
    }
  }
  return { accounts, skipped };
}

/** Append accounts whose secret is not already present. */
export function mergeAccounts(
  existing: Account[],
  incoming: Account[],
): { merged: Account[]; added: number; duplicates: number } {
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
