import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, normalizeBase32 } from '../../src/lib/base32.ts';
import { hotp, totp } from '../../src/lib/totp.ts';
import type { Algorithm } from '../../src/lib/types.ts';

const ascii = (s: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(s);

describe('base32', () => {
  it('round-trips and normalises pasted secrets', () => {
    expect(base32Encode(ascii('Hello!'))).toBe('JBSWY3DPEE');
    expect(base32Decode('jbsw y3dp-ee==')).toEqual(ascii('Hello!'));
    expect(normalizeBase32(' abcd efgh== ')).toBe('ABCDEFGH');
  });

  it('rejects invalid input', () => {
    expect(() => base32Decode('ABC1')).toThrow(/invalid character/);
    expect(() => base32Decode('')).toThrow(/empty/);
    expect(() => base32Decode('A')).toThrow(/too short/);
  });
});

describe('HOTP (RFC 4226 appendix D)', () => {
  const key = ascii('12345678901234567890');
  const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  it.each(expected.map((code, counter) => [counter, code] as const))('counter %i → %s', async (counter, code) => {
    expect(await hotp(key, counter)).toBe(code);
  });
});

describe('TOTP (RFC 6238 appendix B, 8 digits)', () => {
  const seeds: Record<Algorithm, string> = {
    SHA1: base32Encode(ascii('12345678901234567890')),
    SHA256: base32Encode(ascii('12345678901234567890123456789012')),
    SHA512: base32Encode(ascii('1234567890123456789012345678901234567890123456789012345678901234')),
  };
  const vectors: [number, string, string, string][] = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ];
  it.each(vectors)('T=%i', async (t, sha1, sha256, sha512) => {
    const now = t * 1000;
    expect((await totp({ secret: seeds.SHA1, algorithm: 'SHA1', digits: 8 }, now)).code).toBe(sha1);
    expect((await totp({ secret: seeds.SHA256, algorithm: 'SHA256', digits: 8 }, now)).code).toBe(sha256);
    expect((await totp({ secret: seeds.SHA512, algorithm: 'SHA512', digits: 8 }, now)).code).toBe(sha512);
  });

  it('reports remaining seconds for default and custom periods', async () => {
    const now = 1_700_000_005_000;
    const r = await totp({ secret: 'JBSWY3DPEHPK3PXP' }, now);
    expect(r.code).toMatch(/^\d{6}$/);
    expect(r.remaining).toBe(30 - (1_700_000_005 % 30));
    expect((await totp({ secret: 'JBSWY3DPEHPK3PXP', period: 60 }, now)).remaining).toBe(60 - (1_700_000_005 % 60));
  });
});
