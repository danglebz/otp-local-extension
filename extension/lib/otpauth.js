// Account model + parsing of otpauth:// and Google Authenticator export links.
import { base32Decode, base32Encode, normalizeBase32 } from './base32.js';

export const ALGORITHMS = ['SHA1', 'SHA256', 'SHA512'];

const clean = (v) => String(v ?? '').trim().slice(0, 200);

/** Validate + fill defaults. Throws an Error with a user-facing message. */
export function normalizeAccount(input = {}) {
  const issuer = clean(input.issuer);
  const label = clean(input.label);
  if (!issuer && !label) throw new Error('Enter an issuer or an account name');

  const secret = normalizeBase32(input.secret);
  base32Decode(secret); // throws on empty / invalid characters

  const algorithm = String(input.algorithm || 'SHA1').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!ALGORITHMS.includes(algorithm)) {
    throw new Error(`Unsupported algorithm "${input.algorithm}" (use SHA1, SHA256 or SHA512)`);
  }
  const digits = Number(input.digits || 6);
  if (![6, 7, 8].includes(digits)) throw new Error('Digits must be 6, 7 or 8');
  const period = Number(input.period || 30);
  if (!Number.isInteger(period) || period < 1 || period > 300) {
    throw new Error('Period must be a whole number of seconds between 1 and 300');
  }

  return {
    id: input.id || crypto.randomUUID(),
    issuer,
    label,
    secret,
    algorithm,
    digits,
    period,
    sites: normalizeSites(input.sites),
    createdAt: Number(input.createdAt) || Date.now(),
  };
}

/** Hostname (lowercase, no "www.") for http/https URLs, '' otherwise. */
export function hostFromUrl(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Accepts "a.com, https://b.com/login localhost" or an array; returns unique hostnames. */
export function normalizeSites(input) {
  const list = Array.isArray(input) ? input : String(input ?? '').split(/[\s,]+/);
  const out = [];
  for (const raw of list) {
    const s = String(raw).trim();
    if (!s) continue;
    const host = hostFromUrl(s.includes('://') ? s : `http://${s}`);
    if (host && !out.includes(host)) out.push(host);
  }
  return out;
}

/** 2 = linked to this site explicitly, 1 = issuer name matches the domain, 0 = no match. */
export function siteScore(account, host) {
  if (!host) return 0;
  if (account.sites?.some((s) => host === s || host.endsWith(`.${s}`))) return 2;
  const slug = (account.issuer || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (slug.length >= 3 && host.split('.').includes(slug)) return 1;
  return 0;
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function parseOtpauthUri(uri) {
  const m = /^otpauth:\/\/([^/?#]+)\/([^?#]*)(?:\?([^#]*))?/i.exec(String(uri).trim());
  if (!m) throw new Error('Link must look like otpauth://totp/...');
  const type = m[1].toLowerCase();
  if (type === 'hotp') throw new Error('HOTP (counter-based) codes are not supported — TOTP only');
  if (type !== 'totp') throw new Error(`Unknown OTP type "${type}"`);

  const fullLabel = safeDecode(m[2]);
  const params = new URLSearchParams(m[3] || '');
  let issuer = params.get('issuer') || '';
  let label = fullLabel;
  const idx = fullLabel.indexOf(':');
  if (idx !== -1) {
    const prefix = fullLabel.slice(0, idx).trim();
    label = fullLabel.slice(idx + 1).trim();
    if (!issuer) issuer = prefix;
  }
  return normalizeAccount({
    issuer,
    label: label || issuer,
    secret: params.get('secret'),
    algorithm: params.get('algorithm'),
    digits: params.get('digits'),
    period: params.get('period'),
  });
}

export function buildOtpauthUri(a) {
  const enc = encodeURIComponent;
  const label = a.issuer ? `${enc(a.issuer)}:${enc(a.label)}` : enc(a.label);
  const params = [`secret=${a.secret}`];
  if (a.issuer) params.push(`issuer=${enc(a.issuer)}`);
  if (a.algorithm !== 'SHA1') params.push(`algorithm=${a.algorithm}`);
  if (a.digits !== 6) params.push(`digits=${a.digits}`);
  if (a.period !== 30) params.push(`period=${a.period}`);
  return `otpauth://totp/${label}?${params.join('&')}`;
}

// ---- Google Authenticator "Transfer accounts" QR (otpauth-migration://offline?data=...) ----
// The payload is a small protobuf; decode it by hand so we ship no dependencies.

function readVarint(buf, pos) {
  let result = 0;
  let shift = 0;
  let b;
  do {
    if (pos >= buf.length) throw new Error('Export data is incomplete');
    b = buf[pos++];
    result += (b & 0x7f) * 2 ** shift;
    shift += 7;
  } while (b & 0x80);
  return [result, pos];
}

function* protoFields(buf) {
  let pos = 0;
  while (pos < buf.length) {
    let key;
    [key, pos] = readVarint(buf, pos);
    const field = Math.floor(key / 8);
    const wire = key % 8;
    if (wire === 0) {
      let value;
      [value, pos] = readVarint(buf, pos);
      yield { field, wire, value };
    } else if (wire === 2) {
      let len;
      [len, pos] = readVarint(buf, pos);
      if (pos + len > buf.length) throw new Error('Export data is incomplete');
      yield { field, wire, value: buf.subarray(pos, pos + len) };
      pos += len;
    } else if (wire === 1) {
      pos += 8;
    } else if (wire === 5) {
      pos += 4;
    } else {
      throw new Error('Export data is invalid');
    }
  }
}

export function parseMigrationUri(uri) {
  const m = /^otpauth-migration:\/\/offline\?(?:[^#]*&)?data=([^&#]+)/i.exec(String(uri).trim());
  if (!m) throw new Error('Not a Google Authenticator export link');
  const b64 = safeDecode(m[1]).replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/');
  let bytes;
  try {
    bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    throw new Error('Export data is invalid');
  }

  const utf8 = new TextDecoder();
  const accounts = [];
  const skipped = [];
  for (const f of protoFields(bytes)) {
    if (f.field !== 1 || f.wire !== 2) continue;
    const p = { secret: null, name: '', issuer: '', algorithm: 1, digits: 1, type: 2 };
    for (const g of protoFields(f.value)) {
      if (g.field === 1 && g.wire === 2) p.secret = g.value;
      else if (g.field === 2 && g.wire === 2) p.name = utf8.decode(g.value);
      else if (g.field === 3 && g.wire === 2) p.issuer = utf8.decode(g.value);
      else if (g.field === 4 && g.wire === 0) p.algorithm = g.value;
      else if (g.field === 5 && g.wire === 0) p.digits = g.value;
      else if (g.field === 6 && g.wire === 0) p.type = g.value;
    }

    let issuer = p.issuer.trim();
    let label = p.name.trim();
    const idx = label.indexOf(':');
    if (idx !== -1) {
      const prefix = label.slice(0, idx).trim();
      if (!issuer || prefix.toLowerCase() === issuer.toLowerCase()) {
        issuer = issuer || prefix;
        label = label.slice(idx + 1).trim();
      }
    }
    const display = issuer ? `${issuer} (${label})` : label || '?';

    if (p.type === 1) {
      skipped.push(`${display}: HOTP is not supported`);
      continue;
    }
    const algorithm = { 0: 'SHA1', 1: 'SHA1', 2: 'SHA256', 3: 'SHA512' }[p.algorithm];
    if (!algorithm) {
      skipped.push(`${display}: unsupported algorithm`);
      continue;
    }
    try {
      accounts.push(
        normalizeAccount({
          issuer,
          label: label || issuer,
          secret: p.secret ? base32Encode(p.secret) : '',
          algorithm,
          digits: p.digits === 2 ? 8 : 6,
        }),
      );
    } catch (err) {
      skipped.push(`${display}: ${err.message}`);
    }
  }
  return { accounts, skipped };
}

/** Pull every otpauth:// / otpauth-migration:// link out of arbitrary text. */
export function parseImportText(text) {
  const tokens = String(text ?? '').match(/otpauth(?:-migration)?:\/\/[^\s"'<>]+/gi) || [];
  const accounts = [];
  const skipped = [];
  let migration = false;
  for (const token of tokens) {
    try {
      if (/^otpauth-migration:/i.test(token)) {
        migration = true;
        const r = parseMigrationUri(token);
        accounts.push(...r.accounts);
        skipped.push(...r.skipped);
      } else {
        accounts.push(parseOtpauthUri(token));
      }
    } catch (err) {
      skipped.push(err.message);
    }
  }
  return { accounts, skipped, migration };
}
