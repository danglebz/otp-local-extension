// Password-based encryption: PBKDF2-SHA256 (600k iterations) -> AES-256-GCM, WebCrypto only.
import type { Envelope } from './types.ts';

/** OWASP 2023+ recommendation for PBKDF2-HMAC-SHA256. */
export const PBKDF2_ITERATIONS = 600_000;

const enc = new TextEncoder();
const dec = new TextDecoder();

export function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export async function deriveKey(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptJson(key: CryptoKey, data: unknown): Promise<Pick<Envelope, 'iv' | 'ct'>> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(data)));
  return { iv: toB64(iv), ct: toB64(new Uint8Array(ct)) };
}

/** Returns the decrypted JSON value; callers narrow it (it was written by `encryptJson`). */
export async function decryptJson(key: CryptoKey, { iv, ct }: Pick<Envelope, 'iv' | 'ct'>): Promise<unknown> {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, key, fromB64(ct));
  return JSON.parse(dec.decode(pt)) as unknown;
}

export async function exportKey(key: CryptoKey): Promise<string> {
  return toB64(new Uint8Array(await crypto.subtle.exportKey('raw', key)));
}

export async function importKey(b64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', fromB64(b64), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}

/** Encrypt `data` under a fresh salt. Returns the storable envelope and the derived key. */
export async function sealWithPassword(
  password: string,
  data: unknown,
): Promise<{ key: CryptoKey; envelope: Envelope }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt);
  const { iv, ct } = await encryptJson(key, data);
  return {
    key,
    envelope: { kdf: 'PBKDF2-SHA256', iterations: PBKDF2_ITERATIONS, salt: toB64(salt), cipher: 'AES-256-GCM', iv, ct },
  };
}

function isEnvelope(v: unknown): v is Envelope {
  if (typeof v !== 'object' || v === null) return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.salt === 'string' &&
    typeof e.iv === 'string' &&
    typeof e.ct === 'string' &&
    Number.isInteger(e.iterations) &&
    (e.iterations as number) >= 10_000 &&
    (e.iterations as number) <= 10_000_000
  );
}

/** `envelope` may come from an untrusted file, so its shape is validated first. */
export async function openWithPassword(
  password: string,
  envelope: unknown,
): Promise<{ key: CryptoKey; data: unknown }> {
  if (!isEnvelope(envelope)) throw new Error('Encrypted data is damaged or in an unsupported format');
  const key = await deriveKey(password, fromB64(envelope.salt), envelope.iterations);
  try {
    return { key, data: await decryptJson(key, envelope) };
  } catch {
    throw new Error('Wrong password');
  }
}
