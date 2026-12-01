// RFC 4648 Base32 — the alphabet used by every TOTP secret / otpauth:// URI.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Uppercase, drop spaces/dashes and trailing padding so pasted secrets work. */
export function normalizeBase32(input: unknown): string {
  const s = typeof input === 'string' ? input : '';
  return s.toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');
}

export function base32Decode(input: unknown): Uint8Array<ArrayBuffer> {
  const clean = normalizeBase32(input);
  if (!clean) throw new Error('Secret key is empty');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error(`Secret contains an invalid character: "${ch}" (only A–Z and 2–7 are allowed)`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  if (out.length === 0) throw new Error('Secret is too short');
  return new Uint8Array(out);
}

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET.charAt((value << (5 - bits)) & 31);
  return out;
}
