import { expect, test } from 'vitest';
import { readBackup } from '../../src/lib/backup.ts';
import { accountsFromJson } from '../../src/lib/import-json.ts';

const S1 = 'JBSWY3DPEHPK3PXP';
const S2 = 'GEZDGNBVGY3TQOJQ';
const S3 = 'MFRGGZDFMZTWQ2LK';

test('documented simple array format', () => {
  const { accounts, skipped } = accountsFromJson([
    { issuer: 'GitHub', label: 'you@example.com', secret: S1, sites: ['github.com'] },
    { issuer: 'AWS', label: 'root', secret: S2.toLowerCase(), digits: 8, period: 60, algorithm: 'sha256' },
  ]);
  expect(skipped.length).toBe(0);
  expect(accounts.map((a) => [a.issuer, a.label, a.secret])).toEqual([
    ['GitHub', 'you@example.com', S1],
    ['AWS', 'root', S2],
  ]);
  expect(accounts[0]?.sites).toEqual(['github.com']);
  expect([accounts[1]?.digits, accounts[1]?.period, accounts[1]?.algorithm]).toEqual([8, 60, 'SHA256']);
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
  expect(accounts.map((a) => [a.issuer, a.label])).toEqual([
    ['Office', 'admin@x.test'],
    ['Portal', 'bob'],
    ['Shop', 'carol'],
  ]);
  expect(accounts[0]?.sites).toEqual(['office.x.test']);
  expect(accounts[2]?.period).toBe(45);
});

test('objects with an otpauth:// field and bare otpauth strings', () => {
  const { accounts } = accountsFromJson({
    entries: [
      { id: 1, content: { uri: `otpauth://totp/Proton:me?secret=${S1}&issuer=Proton` } },
      `otpauth://totp/Raw:you?secret=${S2}&issuer=Raw`,
    ],
  });
  expect(accounts.map((a) => a.issuer)).toEqual(['Proton', 'Raw']);
});

test('simple { issuer: secret } map', () => {
  const { accounts } = accountsFromJson({ GitHub: S1, 'Google Cloud': S2 });
  expect(accounts.map((a) => [a.issuer, a.secret])).toEqual([
    ['GitHub', S1],
    ['Google Cloud', S2],
  ]);
});

test('weak keys do not turn unrelated objects into accounts', () => {
  expect(() => accountsFromJson({ settings: { key: 'theme', otp: 'enabled' }, version: 2 })).toThrow(/No OTP accounts/);
});

test('explicit secret that is invalid is reported, not silently dropped', () => {
  const { accounts, skipped } = accountsFromJson([
    { issuer: 'Good', secret: S1 },
    { issuer: 'Typo', secret: 'NOT-VALID-1890' },
    { issuer: 'Counter', secret: S2, type: 'hotp' },
  ]);
  expect(accounts.length).toBe(1);
  expect(skipped.length).toBe(2);
  expect(skipped[0]).toMatch(/^Typo: .*invalid character/);
  expect(skipped[1]).toMatch(/^Counter: hotp is not supported/);
});

test('Aegis plain export', () => {
  const { accounts, skipped } = accountsFromJson({
    version: 1,
    header: { slots: null, params: null },
    db: {
      version: 2,
      entries: [
        {
          type: 'totp',
          name: 'alice@x.com',
          issuer: 'Mastodon',
          info: { secret: S1, algo: 'SHA1', digits: 6, period: 30 },
        },
        { type: 'steam', name: 'gamer', issuer: 'Steam', info: { secret: S2, algo: 'SHA1', digits: 5, period: 30 } },
      ],
    },
  });
  expect(accounts.map((a) => [a.issuer, a.label])).toEqual([['Mastodon', 'alice@x.com']]);
  expect(skipped[0]).toMatch(/steam is not supported/);
  expect(() => accountsFromJson({ header: {}, db: 'base64ciphertext' })).toThrow(/Aegis vault is encrypted/);
});

test('2FAS export', () => {
  const { accounts } = accountsFromJson({
    schemaVersion: 4,
    services: [
      {
        name: 'Dropbox',
        secret: S1,
        otp: { account: 'me@x.com', issuer: 'Dropbox', digits: 6, period: 30, algorithm: 'SHA1', tokenType: 'TOTP' },
      },
      { name: 'Router', secret: S2, otp: { tokenType: 'TOTP' } },
    ],
  });
  expect(accounts.map((a) => [a.issuer, a.label])).toEqual([
    ['Dropbox', 'me@x.com'],
    ['Router', ''],
  ]);
  expect(() => accountsFromJson({ services: [], servicesEncrypted: 'abc' })).toThrow(
    /2FAS backup is password-protected/,
  );
});

test('Bitwarden export (otpauth, bare secret, steam)', () => {
  const { accounts, skipped } = accountsFromJson({
    encrypted: false,
    items: [
      {
        type: 1,
        name: 'GitLab',
        login: {
          username: 'dev',
          totp: `otpauth://totp/GitLab:dev?secret=${S1}&issuer=GitLab`,
          uris: [{ uri: 'https://gitlab.com' }],
        },
      },
      { type: 1, name: 'Linode', login: { username: 'ops', totp: S2 } },
      { type: 1, name: 'Steam', login: { username: 'g', totp: 'steam://ABCDEFGH' } },
      { type: 1, name: 'NoTotp', login: { username: 'x', password: 'y' } },
    ],
  });
  expect(accounts.map((a) => [a.issuer, a.label, a.sites])).toEqual([
    ['GitLab', 'dev', ['gitlab.com']],
    ['Linode', 'ops', []],
  ]);
  expect(skipped[0]).toMatch(/Steam Guard is not supported/);
});

test('readBackup routes JSON / text and reports bad JSON clearly', async () => {
  expect((await readBackup(JSON.stringify([{ issuer: 'A', secret: S1 }]))).accounts.length).toBe(1);
  expect((await readBackup(`otpauth://totp/B:b?secret=${S2}`)).accounts.length).toBe(1);
  await expect(readBackup('[{"issuer": "A", "secret": }]')).rejects.toThrow(/Invalid JSON/);
  await expect(readBackup('   ')).rejects.toThrow(/Nothing to import/);
});
