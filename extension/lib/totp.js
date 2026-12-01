// HOTP (RFC 4226) / TOTP (RFC 6238) on top of WebCrypto — no third-party code.
import { base32Decode } from './base32.js';

const HASH = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };

export async function hotp(keyBytes, counter, { algorithm = 'SHA1', digits = 6 } = {}) {
  const hash = HASH[algorithm];
  if (!hash) throw new Error(`Unsupported algorithm ${algorithm}`);
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash }, false, ['sign']);
  const msg = new ArrayBuffer(8);
  const view = new DataView(msg);
  view.setUint32(0, Math.floor(counter / 2 ** 32));
  view.setUint32(4, counter >>> 0);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const offset = mac[mac.length - 1] & 0x0f;
  const bin =
    ((mac[offset] & 0x7f) << 24) |
    (mac[offset + 1] << 16) |
    (mac[offset + 2] << 8) |
    mac[offset + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/**
 * @param {{secret: string, algorithm?: string, digits?: number, period?: number}} account
 * @param {number} [now] epoch milliseconds
 */
export async function totp(account, now = Date.now()) {
  const period = account.period || 30;
  const seconds = Math.floor(now / 1000);
  const counter = Math.floor(seconds / period);
  const code = await hotp(base32Decode(account.secret), counter, account);
  return { code, remaining: period - (seconds % period), period };
}
