// Password-based encryption: PBKDF2-SHA256 (600k) -> AES-256-GCM, WebCrypto only.
export const PBKDF2_ITERATIONS = 600_000;

const enc = new TextEncoder();
const dec = new TextDecoder();

export function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function fromB64(b64) {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export async function deriveKey(password, salt, iterations = PBKDF2_ITERATIONS) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptJson(key, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(data)));
  return { iv: toB64(iv), ct: toB64(new Uint8Array(ct)) };
}

export async function decryptJson(key, { iv, ct }) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, key, fromB64(ct));
  return JSON.parse(dec.decode(pt));
}

export async function exportKey(key) {
  return toB64(new Uint8Array(await crypto.subtle.exportKey('raw', key)));
}

export async function importKey(b64) {
  return crypto.subtle.importKey('raw', fromB64(b64), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}

/** Encrypt `data` under a fresh salt. Returns the storable envelope and the derived key. */
export async function sealWithPassword(password, data) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt);
  const { iv, ct } = await encryptJson(key, data);
  return {
    key,
    envelope: { kdf: 'PBKDF2-SHA256', iterations: PBKDF2_ITERATIONS, salt: toB64(salt), cipher: 'AES-256-GCM', iv, ct },
  };
}

export async function openWithPassword(password, envelope) {
  const iterations = Number(envelope?.iterations);
  if (!envelope?.salt || !Number.isInteger(iterations) || iterations < 10_000 || iterations > 10_000_000) {
    throw new Error('Encrypted data is damaged or in an unsupported format');
  }
  const key = await deriveKey(password, fromB64(envelope.salt), iterations);
  try {
    return { key, data: await decryptJson(key, envelope) };
  } catch {
    throw new Error('Wrong password');
  }
}
