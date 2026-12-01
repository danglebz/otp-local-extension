import { describe, expect, it } from 'vitest';
import {
  buildOtpauthUri,
  hostFromUrl,
  normalizeAccount,
  normalizeSites,
  parseImportText,
  parseMigrationUri,
  parseOtpauthUri,
  siteScore,
} from '../../src/lib/otpauth.ts';

describe('parseOtpauthUri', () => {
  it('parses the canonical Key Uri Format example', () => {
    const a = parseOtpauthUri('otpauth://totp/Example:alice@google.com?secret=JBSWY3DPEHPK3PXP&issuer=Example');
    expect(a).toMatchObject({
      issuer: 'Example',
      label: 'alice@google.com',
      secret: 'JBSWY3DPEHPK3PXP',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
    });
  });

  it('parses encoded labels and non-default parameters', () => {
    const a = parseOtpauthUri(
      'otpauth://totp/ACME%20Co:john.doe%40email.com?secret=hxdmvjecjjwsrb3hwizr6ifugfmgxpnp&issuer=ACME%20Co&algorithm=SHA256&digits=8&period=60',
    );
    expect(a).toMatchObject({
      issuer: 'ACME Co',
      label: 'john.doe@email.com',
      secret: 'HXDMVJECJJWSRB3HWIZR6IFUGFMGXPNP',
      algorithm: 'SHA256',
      digits: 8,
      period: 60,
    });
  });

  it('prefers the issuer parameter over the label prefix', () => {
    expect(parseOtpauthUri('otpauth://totp/Old:bob?secret=JBSWY3DPEHPK3PXP&issuer=New').issuer).toBe('New');
    expect(parseOtpauthUri('otpauth://totp/bob?secret=JBSWY3DPEHPK3PXP')).toMatchObject({ issuer: '', label: 'bob' });
  });

  it('rejects HOTP, unknown types and bad secrets', () => {
    expect(() => parseOtpauthUri('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1')).toThrow(/HOTP/);
    expect(() => parseOtpauthUri('otpauth://steam/x?secret=JBSWY3DPEHPK3PXP')).toThrow(/Unknown/);
    expect(() => parseOtpauthUri('otpauth://totp/x?secret=JBSWY3DP1')).toThrow(/invalid character/);
    expect(() => parseOtpauthUri('otpauth://totp/x')).toThrow(/Secret/);
    expect(() => parseOtpauthUri('https://example.com')).toThrow(/otpauth/);
  });

  it('round-trips through buildOtpauthUri', () => {
    const a = normalizeAccount({
      issuer: 'ACME Co',
      label: 'a:b@c',
      secret: 'JBSWY3DPEHPK3PXP',
      digits: 8,
      period: 60,
      algorithm: 'SHA512',
    });
    expect(parseOtpauthUri(buildOtpauthUri(a))).toMatchObject({
      issuer: 'ACME Co',
      label: 'a:b@c',
      secret: 'JBSWY3DPEHPK3PXP',
      algorithm: 'SHA512',
      digits: 8,
      period: 60,
    });
  });
});

describe('normalizeAccount', () => {
  const base = { issuer: 'x', secret: 'JBSWY3DPEHPK3PXP' };
  it('validates every field', () => {
    expect(() => normalizeAccount({ secret: 'JBSWY3DPEHPK3PXP' })).toThrow(/issuer or an account/);
    expect(() => normalizeAccount({ ...base, digits: 5 })).toThrow(/Digits/);
    expect(() => normalizeAccount({ ...base, period: 0.5 })).toThrow(/Period/);
    expect(() => normalizeAccount({ ...base, algorithm: 'MD5' })).toThrow(/algorithm/);
  });
  it('normalises algorithm spelling and keeps ids', () => {
    expect(normalizeAccount({ ...base, algorithm: 'sha-256' }).algorithm).toBe('SHA256');
    expect(normalizeAccount({ ...base, id: 'fixed', createdAt: 5 })).toMatchObject({ id: 'fixed', createdAt: 5 });
  });
});

describe('Google Authenticator export (otpauth-migration)', () => {
  it('decodes a known sample', () => {
    const r = parseMigrationUri(
      'otpauth-migration://offline?data=CjEKCkhlbGxvId6tvu8SGEV4YW1wbGU6YWxpY2VAZ29vZ2xlLmNvbRoHRXhhbXBsZTAC',
    );
    expect(r.skipped).toEqual([]);
    expect(r.accounts).toHaveLength(1);
    expect(r.accounts[0]).toMatchObject({ issuer: 'Example', label: 'alice@google.com', secret: 'JBSWY3DPEHPK3PXP' });
  });

  // Minimal protobuf encoder to build multi-account payloads.
  const varint = (input: number): number[] => {
    let n = input;
    const out: number[] = [];
    do {
      let b = n & 0x7f;
      n >>>= 7;
      if (n) b |= 0x80;
      out.push(b);
    } while (n);
    return out;
  };
  const bytesField = (field: number, bytes: number[]): number[] => [
    ...varint((field << 3) | 2),
    ...varint(bytes.length),
    ...bytes,
  ];
  const intField = (field: number, n: number): number[] => [...varint(field << 3), ...varint(n)];
  const str = (s: string): number[] => [...new TextEncoder().encode(s)];
  const otp = (secret: number[], name: string, issuer: string, alg: number, digits: number, type: number): number[] =>
    bytesField(1, [
      ...bytesField(1, secret),
      ...bytesField(2, str(name)),
      ...bytesField(3, str(issuer)),
      ...intField(4, alg),
      ...intField(5, digits),
      ...intField(6, type),
    ]);

  it('handles several accounts, SHA256/8 digits, UTF-8 and skips HOTP', () => {
    const payload = [
      ...otp([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'bob@x.com', 'GitHub', 2, 2, 2),
      ...otp([9, 9, 9, 9, 9], 'zoë', 'Café Bank', 1, 1, 2),
      ...otp([7, 7, 7, 7, 7], 'hotp-user', 'Legacy', 1, 1, 1),
      ...intField(2, 1),
    ];
    const b64 = btoa(String.fromCharCode(...payload));
    const r = parseImportText(`junk otpauth-migration://offline?data=${encodeURIComponent(b64)} junk`);
    expect(r.migration).toBe(true);
    expect(r.accounts.map((a) => [a.issuer, a.label, a.algorithm, a.digits])).toEqual([
      ['GitHub', 'bob@x.com', 'SHA256', 8],
      ['Café Bank', 'zoë', 'SHA1', 6],
    ]);
    expect(r.skipped).toHaveLength(1);
    expect(r.skipped[0]).toMatch(/HOTP/);
  });

  it('rejects malformed payloads', () => {
    expect(() => parseMigrationUri('otpauth-migration://offline?data=%%%')).toThrow(/invalid/);
    expect(() => parseMigrationUri('otpauth-migration://offline?data=CgU=')).toThrow(/incomplete/);
    expect(() => parseMigrationUri('https://x')).toThrow(/Google Authenticator/);
  });
});

describe('parseImportText', () => {
  it('pulls several otpauth links out of free text', () => {
    const r = parseImportText(`
      a: otpauth://totp/A:one?secret=JBSWY3DPEHPK3PXP&issuer=A
      b: "otpauth://totp/B:two?secret=GEZDGNBVGY3TQOJQ&issuer=B"
      bad: otpauth://hotp/C?secret=JBSWY3DPEHPK3PXP
    `);
    expect(r.accounts.map((a) => a.issuer)).toEqual(['A', 'B']);
    expect(r.skipped).toHaveLength(1);
  });
});

describe('site matching', () => {
  it('extracts hostnames', () => {
    expect(hostFromUrl('https://www.GitHub.com/login')).toBe('github.com');
    expect(hostFromUrl('http://localhost:3000/otp')).toBe('localhost');
    expect(hostFromUrl('chrome://extensions')).toBe('');
    expect(hostFromUrl('not a url')).toBe('');
    expect(normalizeSites('https://a.com/x, b.com  localhost:5173,a.com')).toEqual(['a.com', 'b.com', 'localhost']);
    expect(normalizeSites(['a.com', null, {}, ' b.com '])).toEqual(['a.com', 'b.com']);
  });

  it('scores explicit links above issuer guesses', () => {
    const acc = { issuer: 'GitHub', sites: ['example.com'] };
    expect(siteScore(acc, 'example.com')).toBe(2);
    expect(siteScore(acc, 'admin.example.com')).toBe(2);
    expect(siteScore(acc, 'notexample.com')).toBe(0);
    expect(siteScore(acc, 'github.com')).toBe(1);
    expect(siteScore(acc, '')).toBe(0);
  });
});
