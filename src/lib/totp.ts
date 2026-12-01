// HOTP (RFC 4226) / TOTP (RFC 6238) on top of WebCrypto — no third-party code.
import { base32Decode } from './base32.ts';
import type { Account, Algorithm } from './types.ts';

const HASH: Record<Algorithm, string> = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };

export interface OtpOptions {
  algorithm?: Algorithm;
  digits?: number;
}

export type TotpParams = Pick<Account, 'secret'> & Partial<Pick<Account, 'algorithm' | 'digits' | 'period'>>;

export interface TotpResult {
  code: string;
  /** Whole seconds until the code changes. */
  remaining: number;
  period: number;
}

export async function hotp(
  keyBytes: Uint8Array<ArrayBuffer>,
  counter: number,
  { algorithm = 'SHA1', digits = 6 }: OtpOptions = {},
): Promise<string> {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: HASH[algorithm] }, false, ['sign']);
  const msg = new ArrayBuffer(8);
  const view = new DataView(msg);
  view.setUint32(0, Math.floor(counter / 2 ** 32));
  view.setUint32(4, counter >>> 0);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const at = (i: number): number => mac[i] ?? 0;
  const offset = at(mac.length - 1) & 0x0f;
  const bin = ((at(offset) & 0x7f) << 24) | (at(offset + 1) << 16) | (at(offset + 2) << 8) | at(offset + 3);
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/** @param now epoch milliseconds */
export async function totp(account: TotpParams, now: number = Date.now()): Promise<TotpResult> {
  const period = account.period ?? 30;
  const seconds = Math.floor(now / 1000);
  const counter = Math.floor(seconds / period);
  const options: OtpOptions = {};
  if (account.algorithm) options.algorithm = account.algorithm;
  if (account.digits) options.digits = account.digits;
  const code = await hotp(base32Decode(account.secret), counter, options);
  return { code, remaining: period - (seconds % period), period };
}
