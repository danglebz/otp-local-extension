import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base32Decode, base32Encode, normalizeBase32 } from '../extension/lib/base32.js';
import { hotp, totp } from '../extension/lib/totp.js';

const ascii = (s) => new TextEncoder().encode(s);

test('base32 round-trip and normalisation', () => {
  assert.equal(base32Encode(ascii('Hello!')), 'JBSWY3DPEE');
  assert.deepEqual(base32Decode('jbsw y3dp-ee=='), ascii('Hello!'));
  assert.equal(normalizeBase32(' abcd efgh== '), 'ABCDEFGH');
  assert.throws(() => base32Decode('ABC1'), /invalid character/);
  assert.throws(() => base32Decode(''), /Secret/);
});

test('HOTP matches RFC 4226 appendix D', async () => {
  const key = ascii('12345678901234567890');
  const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  for (let i = 0; i < expected.length; i++) {
    assert.equal(await hotp(key, i), expected[i], `counter ${i}`);
  }
});

test('TOTP matches RFC 6238 appendix B (SHA1/SHA256/SHA512, 8 digits)', async () => {
  const seeds = {
    SHA1: base32Encode(ascii('12345678901234567890')),
    SHA256: base32Encode(ascii('12345678901234567890123456789012')),
    SHA512: base32Encode(ascii('1234567890123456789012345678901234567890123456789012345678901234')),
  };
  const vectors = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ];
  for (const [t, sha1, sha256, sha512] of vectors) {
    const now = t * 1000;
    assert.equal((await totp({ secret: seeds.SHA1, algorithm: 'SHA1', digits: 8 }, now)).code, sha1, `SHA1 @${t}`);
    assert.equal((await totp({ secret: seeds.SHA256, algorithm: 'SHA256', digits: 8 }, now)).code, sha256, `SHA256 @${t}`);
    assert.equal((await totp({ secret: seeds.SHA512, algorithm: 'SHA512', digits: 8 }, now)).code, sha512, `SHA512 @${t}`);
  }
});

test('TOTP remaining seconds and custom period', async () => {
  const r = await totp({ secret: 'JBSWY3DPEHPK3PXP' }, 1_700_000_005_000);
  assert.equal(r.code.length, 6);
  assert.equal(r.remaining, 30 - (1_700_000_005 % 30));
  const r60 = await totp({ secret: 'JBSWY3DPEHPK3PXP', period: 60 }, 1_700_000_005_000);
  assert.equal(r60.remaining, 60 - (1_700_000_005 % 60));
});
