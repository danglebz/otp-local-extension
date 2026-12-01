import { describe, expect, it } from 'vitest';
import { EncryptedBackupError, createBackup, mergeAccounts, readBackup } from '../../src/lib/backup.ts';
import { normalizeAccount } from '../../src/lib/otpauth.ts';
import * as vault from '../../src/lib/vault.ts';
import { alarms, local, session } from './setup.ts';

const sample = () => [
  normalizeAccount({ issuer: 'GitHub', label: 'bob', secret: 'JBSWY3DPEHPK3PXP' }),
  normalizeAccount({ issuer: 'AWS', label: 'root', secret: 'GEZDGNBVGY3TQOJQ', sites: 'aws.amazon.com' }),
];

describe('vault without a password', () => {
  it('saves and loads accounts', async () => {
    expect(await vault.getStatus()).toEqual({ encrypted: false, locked: false });
    expect(await vault.loadAccounts()).toEqual([]);
    const accounts = sample();
    await vault.saveAccounts(accounts);
    expect(await vault.loadAccounts()).toEqual(accounts);
    await vault.unlock('anything'); // no-op when unencrypted
    await vault.removePassword('anything'); // no-op when unencrypted
    expect(await vault.getStatus()).toEqual({ encrypted: false, locked: false });
  });
});

describe('vault with a master password', () => {
  it('encrypts at rest, locks and unlocks', async () => {
    const accounts = sample();
    await vault.saveAccounts(accounts);
    await vault.setPassword('correct horse');

    expect(JSON.stringify(local.dump())).not.toContain('JBSWY3DPEHPK3PXP');
    expect(await vault.getStatus()).toEqual({ encrypted: true, locked: false });
    expect(alarms.has(vault.AUTOLOCK_ALARM)).toBe(true);
    expect(await vault.loadAccounts()).toEqual(accounts);

    await vault.lock();
    expect(await vault.getStatus()).toEqual({ encrypted: true, locked: true });
    await expect(vault.loadAccounts()).rejects.toBeInstanceOf(vault.LockedError);
    await expect(vault.saveAccounts([])).rejects.toBeInstanceOf(vault.LockedError);
    await expect(vault.unlock('wrong password')).rejects.toThrow(/Wrong password/);

    await vault.unlock('correct horse');
    expect(await vault.loadAccounts()).toEqual(accounts);

    // Saving while unlocked keeps it encrypted under the same password.
    await vault.saveAccounts(accounts.slice(0, 1));
    await vault.lock();
    await vault.unlock('correct horse');
    expect(await vault.loadAccounts()).toHaveLength(1);
  });

  it('treats a corrupted session key as locked', async () => {
    await vault.setPassword('password1');
    await session.set({ vaultKey: btoa('x'.repeat(32)) });
    await expect(vault.loadAccounts()).rejects.toBeInstanceOf(vault.LockedError);
    expect(await vault.getStatus()).toEqual({ encrypted: true, locked: true });
  });

  it('requires the current password to change or remove it', async () => {
    await vault.saveAccounts(sample());
    await vault.setPassword('first-pass');
    await expect(vault.setPassword('second-pass', 'nope')).rejects.toThrow(/Wrong password/);
    await vault.setPassword('second-pass', 'first-pass');
    await vault.lock();
    await expect(vault.unlock('first-pass')).rejects.toThrow(/Wrong password/);
    await vault.unlock('second-pass');

    await expect(vault.removePassword('first-pass')).rejects.toThrow(/Wrong password/);
    await vault.removePassword('second-pass');
    expect(await vault.getStatus()).toEqual({ encrypted: false, locked: false });
    expect(await vault.loadAccounts()).toHaveLength(2);
  });

  it('honours the auto-lock setting and wipe', async () => {
    await vault.setPassword('password1');
    expect(alarms.get(vault.AUTOLOCK_ALARM)?.delayInMinutes).toBe(15);
    await vault.saveSettings({ autoLockMinutes: 0 });
    await vault.touchAutoLock();
    expect(alarms.has(vault.AUTOLOCK_ALARM)).toBe(false);
    expect(await vault.getSettings()).toEqual({ autoLockMinutes: 0, lockOnScreenLock: true });

    await vault.wipe();
    expect(await vault.getStatus()).toEqual({ encrypted: false, locked: false });
    expect(await vault.loadAccounts()).toEqual([]);
  });
});

describe('backup files', () => {
  it('round-trips plain and encrypted backups', async () => {
    const accounts = sample();

    const plain = await createBackup(accounts);
    expect(plain.encrypted).toBe(false);
    if (!plain.encrypted) expect(plain.accounts[0]?.uri).toMatch(/^otpauth:\/\/totp\//);
    const r1 = await readBackup(JSON.stringify(plain));
    expect(r1.accounts.map((a) => a.secret)).toEqual(accounts.map((a) => a.secret));
    expect(r1.accounts[1]?.sites).toEqual(['aws.amazon.com']);

    const sealed = await createBackup(accounts, 'backup-pass');
    expect(JSON.stringify(sealed)).not.toContain('JBSWY3DPEHPK3PXP');
    await expect(readBackup(JSON.stringify(sealed))).rejects.toBeInstanceOf(EncryptedBackupError);
    await expect(readBackup(JSON.stringify(sealed), 'nope')).rejects.toThrow(/Wrong password/);
    expect((await readBackup(JSON.stringify(sealed), 'backup-pass')).accounts).toHaveLength(2);
  });

  it('reports invalid entries and damaged envelopes', async () => {
    const file = { format: 'otp-local-backup', version: 1, encrypted: false, accounts: [{ issuer: 'X', secret: '1' }] };
    const r = await readBackup(JSON.stringify(file));
    expect(r.accounts).toEqual([]);
    expect(r.skipped[0]).toMatch(/^X: .*invalid character/);
    const broken = { format: 'otp-local-backup', version: 1, encrypted: true, envelope: { salt: 'x' } };
    await expect(readBackup(JSON.stringify(broken), 'pw')).rejects.toThrow(/damaged/);
  });

  it('accepts otpauth text, rejects junk and merges without duplicates', async () => {
    const accounts = sample();
    const r3 = await readBackup('otpauth://totp/X:y?secret=MFRGGZDFMZTWQ2LK&issuer=X');
    expect(r3.accounts[0]?.issuer).toBe('X');
    await expect(readBackup('hello')).rejects.toThrow(/Not JSON/);

    const sealed = await createBackup(accounts, 'backup-pass');
    const r2 = await readBackup(JSON.stringify(sealed), 'backup-pass');
    const { merged, added, duplicates } = mergeAccounts(accounts, [...r2.accounts, ...r3.accounts]);
    expect([merged.length, added, duplicates]).toEqual([3, 1, 2]);
  });
});
