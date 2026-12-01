import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBackup } from '../extension/lib/backup.js';
import { accountsFromJson } from '../extension/lib/import-json.js';

const S1 = 'JBSWY3DPEHPK3PXP';
const S2 = 'GEZDGNBVGY3TQOJQ';
const S3 = 'MFRGGZDFMZTWQ2LK';

test('documented simple array format', () => {
  const { accounts, skipped } = accountsFromJson([
    { issuer: 'GitHub', label: 'you@example.com', secret: S1, sites: ['github.com'] },
    { issuer: 'AWS', label: 'root', secret: S2.toLowerCase(), digits: 8, period: 60, algorithm: 'sha256' },
  ]);
  assert.equal(skipped.length, 0);
  assert.deepEqual(accounts.map((a) => [a.issuer, a.label, a.secret]), [
    ['GitHub', 'you@example.com', S1],
    ['AWS', 'root', S2],
  ]);
  assert.deepEqual(accounts[0].sites, ['github.com']);
  assert.deepEqual([accounts[1].digits, accounts[1].period, accounts[1].algorithm], [8, 60, 'SHA256']);
});

test('field-name aliases, nested wrapper object and string numbers', () => {
  const { accounts } = accountsFromJson({
    project: 'staging',
    users: [
      { service: 'Office', email: 'admin@x.test', totpSecret: S1, url: 'https://office.x.test/login', digits: '6' },
      { name: 'Portal', username: 'bob', key: S2 },
      { title: 'Shop', account: 'carol', otp: { secret: S3, period: 45 } },
    ],
  });
  assert.deepEqual(accounts.map((a) => [a.issuer, a.label]), [
    ['Office', 'admin@x.test'],
    ['Portal', 'bob'],
    ['Shop', 'carol'],
  ]);
  assert.deepEqual(accounts[0].sites, ['office.x.test']);
  assert.equal(accounts[2].period, 45);
});

test('objects with an otpauth:// field and bare otpauth strings', () => {
  const { accounts } = accountsFromJson({
    entries: [
      { id: 1, content: { uri: `otpauth://totp/Proton:me?secret=${S1}&issuer=Proton` } },
      `otpauth://totp/Raw:you?secret=${S2}&issuer=Raw`,
    ],
  });
  assert.deepEqual(accounts.map((a) => a.issuer), ['Proton', 'Raw']);
});

test('simple { issuer: secret } map', () => {
  const { accounts } = accountsFromJson({ GitHub: S1, 'Google Cloud': S2 });
  assert.deepEqual(accounts.map((a) => [a.issuer, a.secret]), [
    ['GitHub', S1],
    ['Google Cloud', S2],
  ]);
});

test('weak keys do not turn unrelated objects into accounts', () => {
  assert.throws(() => accountsFromJson({ settings: { key: 'theme', otp: 'enabled' }, version: 2 }), /No OTP accounts/);
});

test('explicit secret that is invalid is reported, not silently dropped', () => {
  const { accounts, skipped } = accountsFromJson([
    { issuer: 'Good', secret: S1 },
    { issuer: 'Typo', secret: 'NOT-VALID-1890' },
    { issuer: 'Counter', secret: S2, type: 'hotp' },
  ]);
  assert.equal(accounts.length, 1);
  assert.equal(skipped.length, 2);
  assert.match(skipped[0], /^Typo: .*invalid character/);
  assert.match(skipped[1], /^Counter: hotp is not supported/);
});

test('Aegis plain export', () => {
  const { accounts, skipped } = accountsFromJson({
    version: 1,
    header: { slots: null, params: null },
    db: {
      version: 2,
      entries: [
        { type: 'totp', name: 'alice@x.com', issuer: 'Mastodon', info: { secret: S1, algo: 'SHA1', digits: 6, period: 30 } },
        { type: 'steam', name: 'gamer', issuer: 'Steam', info: { secret: S2, algo: 'SHA1', digits: 5, period: 30 } },
      ],
    },
  });
  assert.deepEqual(accounts.map((a) => [a.issuer, a.label]), [['Mastodon', 'alice@x.com']]);
  assert.match(skipped[0], /steam is not supported/);
  assert.throws(() => accountsFromJson({ header: {}, db: 'base64ciphertext' }), /Aegis vault is encrypted/);
});

test('2FAS export', () => {
  const { accounts } = accountsFromJson({
    schemaVersion: 4,
    services: [
      { name: 'Dropbox', secret: S1, otp: { account: 'me@x.com', issuer: 'Dropbox', digits: 6, period: 30, algorithm: 'SHA1', tokenType: 'TOTP' } },
      { name: 'Router', secret: S2, otp: { tokenType: 'TOTP' } },
    ],
  });
  assert.deepEqual(accounts.map((a) => [a.issuer, a.label]), [
    ['Dropbox', 'me@x.com'],
    ['Router', ''],
  ]);
  assert.throws(() => accountsFromJson({ services: [], servicesEncrypted: 'abc' }), /2FAS backup is password-protected/);
});

test('Bitwarden export (otpauth, bare secret, steam)', () => {
  const { accounts, skipped } = accountsFromJson({
    encrypted: false,
    items: [
      { type: 1, name: 'GitLab', login: { username: 'dev', totp: `otpauth://totp/GitLab:dev?secret=${S1}&issuer=GitLab`, uris: [{ uri: 'https://gitlab.com' }] } },
      { type: 1, name: 'Linode', login: { username: 'ops', totp: S2 } },
      { type: 1, name: 'Steam', login: { username: 'g', totp: 'steam://ABCDEFGH' } },
      { type: 1, name: 'NoTotp', login: { username: 'x', password: 'y' } },
    ],
  });
  assert.deepEqual(accounts.map((a) => [a.issuer, a.label, a.sites]), [
    ['GitLab', 'dev', ['gitlab.com']],
    ['Linode', 'ops', []],
  ]);
  assert.match(skipped[0], /Steam Guard is not supported/);
});

test('readBackup routes JSON / text and reports bad JSON clearly', async () => {
  assert.equal((await readBackup(JSON.stringify([{ issuer: 'A', secret: S1 }]))).accounts.length, 1);
  assert.equal((await readBackup(`otpauth://totp/B:b?secret=${S2}`)).accounts.length, 1);
  await assert.rejects(readBackup('[{"issuer": "A", "secret": }]'), /Invalid JSON/);
  await assert.rejects(readBackup('   '), /Nothing to import/);
});
