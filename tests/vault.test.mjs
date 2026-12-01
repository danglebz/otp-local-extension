import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

// In-memory stand-in for the chrome.* APIs the vault uses.
function area() {
  let data = {};
  return {
    async get(key) {
      return key in data ? { [key]: structuredClone(data[key]) } : {};
    },
    async set(obj) {
      data = { ...data, ...structuredClone(obj) };
    },
    async remove(key) {
      delete data[key];
    },
    dump: () => data,
  };
}
const alarms = new Map();
globalThis.chrome = {
  storage: { local: area(), session: area() },
  alarms: {
    async create(name, info) {
      alarms.set(name, info);
    },
    async clear(name) {
      return alarms.delete(name);
    },
  },
};

const vault = await import('../extension/lib/vault.js');
const { normalizeAccount } = await import('../extension/lib/otpauth.js');
const { createBackup, readBackup, mergeAccounts, EncryptedBackupError } = await import('../extension/lib/backup.js');

const sample = () => [
  normalizeAccount({ issuer: 'GitHub', label: 'bob', secret: 'JBSWY3DPEHPK3PXP' }),
  normalizeAccount({ issuer: 'AWS', label: 'root', secret: 'GEZDGNBVGY3TQOJQ', sites: 'aws.amazon.com' }),
];

beforeEach(async () => {
  await vault.wipe();
  await chrome.storage.local.remove('settings');
  alarms.clear();
});

test('plain vault: save/load without a password', async () => {
  assert.deepEqual(await vault.getStatus(), { encrypted: false, locked: false });
  assert.deepEqual(await vault.loadAccounts(), []);
  const accounts = sample();
  await vault.saveAccounts(accounts);
  assert.deepEqual(await vault.loadAccounts(), accounts);
});

test('master password encrypts at rest, locks and unlocks', async () => {
  const accounts = sample();
  await vault.saveAccounts(accounts);
  await vault.setPassword('correct horse');

  const raw = JSON.stringify(chrome.storage.local.dump());
  assert.ok(!raw.includes('JBSWY3DPEHPK3PXP'), 'secret must not be stored in plaintext');
  assert.deepEqual(await vault.getStatus(), { encrypted: true, locked: false });
  assert.ok(alarms.has('autolock'), 'auto-lock timer started');
  assert.deepEqual(await vault.loadAccounts(), accounts);

  await vault.lock();
  assert.deepEqual(await vault.getStatus(), { encrypted: true, locked: true });
  await assert.rejects(vault.loadAccounts(), vault.LockedError);
  await assert.rejects(vault.saveAccounts([]), vault.LockedError);
  await assert.rejects(vault.unlock('wrong password'), /Wrong password/);

  await vault.unlock('correct horse');
  assert.deepEqual(await vault.loadAccounts(), accounts);

  // Saving while unlocked keeps it encrypted under the same password.
  await vault.saveAccounts(accounts.slice(0, 1));
  await vault.lock();
  await vault.unlock('correct horse');
  assert.equal((await vault.loadAccounts()).length, 1);
});

test('changing / removing the password requires the current one', async () => {
  await vault.saveAccounts(sample());
  await vault.setPassword('first-pass');
  await assert.rejects(vault.setPassword('second-pass', 'nope'), /Wrong password/);
  await vault.setPassword('second-pass', 'first-pass');
  await vault.lock();
  await assert.rejects(vault.unlock('first-pass'), /Wrong password/);
  await vault.unlock('second-pass');

  await assert.rejects(vault.removePassword('first-pass'), /Wrong password/);
  await vault.removePassword('second-pass');
  assert.deepEqual(await vault.getStatus(), { encrypted: false, locked: false });
  assert.equal((await vault.loadAccounts()).length, 2);
});

test('auto-lock setting 0 clears the timer', async () => {
  await vault.setPassword('password1');
  assert.ok(alarms.has('autolock'));
  await vault.saveSettings({ autoLockMinutes: 0 });
  await vault.touchAutoLock();
  assert.ok(!alarms.has('autolock'));
});

test('backup: plain and encrypted round-trip, wrong password, merge de-dupes', async () => {
  const accounts = sample();

  const plain = await createBackup(accounts);
  assert.equal(plain.encrypted, false);
  assert.match(plain.accounts[0].uri, /^otpauth:\/\/totp\//);
  const r1 = await readBackup(JSON.stringify(plain));
  assert.deepEqual(r1.accounts.map((a) => a.secret), accounts.map((a) => a.secret));
  assert.deepEqual(r1.accounts[1].sites, ['aws.amazon.com']);

  const sealed = await createBackup(accounts, 'backup-pass');
  assert.ok(!JSON.stringify(sealed).includes('JBSWY3DPEHPK3PXP'));
  await assert.rejects(readBackup(JSON.stringify(sealed)), EncryptedBackupError);
  await assert.rejects(readBackup(JSON.stringify(sealed), 'nope'), /Wrong password/);
  const r2 = await readBackup(JSON.stringify(sealed), 'backup-pass');
  assert.equal(r2.accounts.length, 2);

  const r3 = await readBackup('otpauth://totp/X:y?secret=MFRGGZDFMZTWQ2LK&issuer=X');
  assert.equal(r3.accounts[0].issuer, 'X');
  await assert.rejects(readBackup('hello'), /Not JSON/);

  const { merged, added, duplicates } = mergeAccounts(accounts, [...r2.accounts, ...r3.accounts]);
  assert.deepEqual([merged.length, added, duplicates], [3, 1, 2]);
});
