import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildOtpauthUri,
  hostFromUrl,
  normalizeAccount,
  normalizeSites,
  parseImportText,
  parseMigrationUri,
  parseOtpauthUri,
  siteScore,
} from '../extension/lib/otpauth.js';

test('parses the canonical Key Uri Format example', () => {
  const a = parseOtpauthUri('otpauth://totp/Example:alice@google.com?secret=JBSWY3DPEHPK3PXP&issuer=Example');
  assert.equal(a.issuer, 'Example');
  assert.equal(a.label, 'alice@google.com');
  assert.equal(a.secret, 'JBSWY3DPEHPK3PXP');
  assert.deepEqual([a.algorithm, a.digits, a.period], ['SHA1', 6, 30]);
});

test('parses encoded labels and non-default parameters', () => {
  const a = parseOtpauthUri(
    'otpauth://totp/ACME%20Co:john.doe%40email.com?secret=hxdmvjecjjwsrb3hwizr6ifugfmgxpnp&issuer=ACME%20Co&algorithm=SHA256&digits=8&period=60',
  );
  assert.equal(a.issuer, 'ACME Co');
  assert.equal(a.label, 'john.doe@email.com');
  assert.equal(a.secret, 'HXDMVJECJJWSRB3HWIZR6IFUGFMGXPNP');
  assert.deepEqual([a.algorithm, a.digits, a.period], ['SHA256', 8, 60]);
});

test('issuer query param wins over the label prefix; label without prefix works', () => {
  assert.equal(parseOtpauthUri('otpauth://totp/Old:bob?secret=JBSWY3DPEHPK3PXP&issuer=New').issuer, 'New');
  const b = parseOtpauthUri('otpauth://totp/bob?secret=JBSWY3DPEHPK3PXP');
  assert.equal(b.issuer, '');
  assert.equal(b.label, 'bob');
});

test('rejects HOTP, unknown types and bad secrets', () => {
  assert.throws(() => parseOtpauthUri('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1'), /HOTP/);
  assert.throws(() => parseOtpauthUri('otpauth://steam/x?secret=JBSWY3DPEHPK3PXP'), /Unknown/);
  assert.throws(() => parseOtpauthUri('otpauth://totp/x?secret=JBSWY3DP1'), /invalid character/);
  assert.throws(() => parseOtpauthUri('otpauth://totp/x'), /Secret/);
  assert.throws(() => parseOtpauthUri('https://example.com'), /otpauth/);
});

test('buildOtpauthUri round-trips', () => {
  const a = normalizeAccount({ issuer: 'ACME Co', label: 'a:b@c', secret: 'JBSWY3DPEHPK3PXP', digits: 8, period: 60, algorithm: 'SHA512' });
  const b = parseOtpauthUri(buildOtpauthUri(a));
  assert.deepEqual(
    [b.issuer, b.label, b.secret, b.algorithm, b.digits, b.period],
    ['ACME Co', 'a:b@c', 'JBSWY3DPEHPK3PXP', 'SHA512', 8, 60],
  );
});

test('normalizeAccount validation', () => {
  assert.throws(() => normalizeAccount({ secret: 'JBSWY3DPEHPK3PXP' }), /issuer or an account/);
  assert.throws(() => normalizeAccount({ issuer: 'x', secret: 'JBSWY3DPEHPK3PXP', digits: 5 }), /Digits/);
  assert.throws(() => normalizeAccount({ issuer: 'x', secret: 'JBSWY3DPEHPK3PXP', period: 0.5 }), /Period/);
  assert.throws(() => normalizeAccount({ issuer: 'x', secret: 'JBSWY3DPEHPK3PXP', algorithm: 'MD5' }), /algorithm/);
  assert.equal(normalizeAccount({ issuer: 'x', secret: 'JBSWY3DPEHPK3PXP', algorithm: 'sha-256' }).algorithm, 'SHA256');
});

test('Google Authenticator export (otpauth-migration) — known sample', () => {
  const r = parseMigrationUri(
    'otpauth-migration://offline?data=CjEKCkhlbGxvId6tvu8SGEV4YW1wbGU6YWxpY2VAZ29vZ2xlLmNvbRoHRXhhbXBsZTAC',
  );
  assert.equal(r.skipped.length, 0);
  assert.equal(r.accounts.length, 1);
  const [a] = r.accounts;
  assert.equal(a.issuer, 'Example');
  assert.equal(a.label, 'alice@google.com');
  assert.equal(a.secret, 'JBSWY3DPEHPK3PXP');
});

// Minimal protobuf encoder to build multi-account payloads.
const varint = (n) => {
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return out;
};
const bytesField = (field, bytes) => [...varint((field << 3) | 2), ...varint(bytes.length), ...bytes];
const intField = (field, n) => [...varint(field << 3), ...varint(n)];
const str = (s) => [...new TextEncoder().encode(s)];

test('otpauth-migration with several accounts, SHA256/8 digits and a skipped HOTP', () => {
  const otp = (secret, name, issuer, alg, digits, type) =>
    bytesField(1, [
      ...bytesField(1, secret),
      ...bytesField(2, str(name)),
      ...bytesField(3, str(issuer)),
      ...intField(4, alg),
      ...intField(5, digits),
      ...intField(6, type),
    ]);
  const payload = [
    ...otp([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'bob@x.com', 'GitHub', 2, 2, 2),
    ...otp([9, 9, 9, 9, 9], 'zoë', 'Café Bank', 1, 1, 2),
    ...otp([7, 7, 7, 7, 7], 'hotp-user', 'Legacy', 1, 1, 1),
    ...intField(2, 1),
  ];
  const b64 = btoa(String.fromCharCode(...payload));
  const r = parseImportText(`junk otpauth-migration://offline?data=${encodeURIComponent(b64)} junk`);
  assert.equal(r.migration, true);
  assert.equal(r.accounts.length, 2);
  assert.equal(r.skipped.length, 1);
  assert.match(r.skipped[0], /HOTP/);
  assert.deepEqual([r.accounts[0].issuer, r.accounts[0].algorithm, r.accounts[0].digits], ['GitHub', 'SHA256', 8]);
  assert.deepEqual([r.accounts[1].issuer, r.accounts[1].label], ['Café Bank', 'zoë']);
});

test('parseImportText pulls several otpauth links from free text', () => {
  const r = parseImportText(`
    a: otpauth://totp/A:one?secret=JBSWY3DPEHPK3PXP&issuer=A
    b: "otpauth://totp/B:two?secret=GEZDGNBVGY3TQOJQ&issuer=B"
    bad: otpauth://hotp/C?secret=JBSWY3DPEHPK3PXP
  `);
  assert.deepEqual(r.accounts.map((a) => a.issuer), ['A', 'B']);
  assert.equal(r.skipped.length, 1);
});

test('site matching helpers', () => {
  assert.equal(hostFromUrl('https://www.GitHub.com/login'), 'github.com');
  assert.equal(hostFromUrl('http://localhost:3000/otp'), 'localhost');
  assert.equal(hostFromUrl('chrome://extensions'), '');
  assert.deepEqual(normalizeSites('https://a.com/x, b.com  localhost:5173,a.com'), ['a.com', 'b.com', 'localhost']);
  const acc = { issuer: 'GitHub', sites: ['example.com'] };
  assert.equal(siteScore(acc, 'example.com'), 2);
  assert.equal(siteScore(acc, 'admin.example.com'), 2);
  assert.equal(siteScore(acc, 'notexample.com'), 0);
  assert.equal(siteScore(acc, 'github.com'), 1);
  assert.equal(siteScore(acc, ''), 0);
});
