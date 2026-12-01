// Turn arbitrary JSON into accounts: known app exports (Aegis, 2FAS, Bitwarden) are
// mapped explicitly; anything else is walked recursively looking for objects that
// carry a TOTP secret or an otpauth:// URI, with many common field-name aliases.
import { base32Decode, normalizeBase32 } from './base32.ts';
import { errorMessage, normalizeAccount, parseImportText, parseOtpauthUri, text } from './otpauth.ts';
import type { Account, ImportResult } from './types.ts';

type Json = Record<string, unknown>;
type Collected = { account: Account } | { skip: string } | { text: string };

const OTPAUTH = /^otpauth:\/\//i;
const STEAM = /^steam:\/\//i;
const STRONG_SECRET = [
  'secret',
  'totpSecret',
  'totp_secret',
  'otpSecret',
  'otp_secret',
  'secretKey',
  'secret_key',
  'twoFactorSecret',
  'mfaSecret',
];
/** Only trusted when the value really looks like a secret. */
const WEAK_SECRET = ['totp', 'otp', 'key', 'seed'];
const ISSUER_KEYS = [
  'issuer',
  'service',
  'serviceName',
  'service_name',
  'provider',
  'app',
  'title',
  'company',
  'platform',
];
const LABEL_KEYS = [
  'label',
  'account',
  'accountName',
  'account_name',
  'username',
  'userName',
  'user',
  'email',
  'login',
];
const SITE_KEYS = ['sites', 'site', 'url', 'urls', 'website', 'domain', 'domains', 'uris'];
const DIGIT_KEYS = ['digits', 'digit', 'length'];
const PERIOD_KEYS = ['period', 'interval', 'step', 'timeStep', 'time_step'];
const ALGO_KEYS = ['algorithm', 'algo', 'alg', 'hash', 'hashAlgorithm'];
const TYPE_KEYS = ['type', 'tokenType', 'otpType', 'otp_type', 'kind'];
const UNSUPPORTED_TYPE = /hotp|steam|yandex|motp/i;

const isObj = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v);
const asObj = (v: unknown): Json => (isObj(v) ? v : {});

function firstString(obj: Json, keys: readonly string[]): string {
  for (const k of keys) {
    const v = text(obj[k], 10_000);
    if (v) return v;
  }
  return '';
}

function firstNumber(obj: Json, keys: readonly string[]): number | undefined {
  for (const k of keys) {
    const raw = obj[k];
    if (raw === undefined || raw === null || raw === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function looksLikeSecret(v: unknown, minLength = 16): boolean {
  const s = normalizeBase32(v);
  if (s.length < minLength) return false;
  try {
    base32Decode(s);
    return true;
  } catch {
    return false;
  }
}

function sitesFrom(obj: Json): string[] {
  const out: string[] = [];
  const add = (v: unknown): void => {
    if (typeof v === 'string') {
      if (v.trim() && !OTPAUTH.test(v.trim())) out.push(v.trim());
    } else if (isObj(v)) {
      add(v.uri ?? v.url);
    }
  };
  for (const k of SITE_KEYS) {
    const v = obj[k];
    if (Array.isArray(v)) v.forEach(add);
    else add(v);
  }
  return out;
}

function describe(obj: Json): string {
  return firstString(obj, ISSUER_KEYS) || text(obj.name) || firstString(obj, LABEL_KEYS) || '?';
}

/** @returns null when the object is not an account at all */
function fromObject(obj: Json, { strict = false } = {}): Collected | null {
  const nested = isObj(obj.otp) ? obj.otp : asObj(obj.info);
  let secret = firstString(obj, STRONG_SECRET) || firstString(nested, STRONG_SECRET);
  let explicit = Boolean(secret);
  if (!secret) {
    const weak = firstString(obj, WEAK_SECRET);
    if (weak && (OTPAUTH.test(weak) || STEAM.test(weak) || looksLikeSecret(weak))) secret = weak;
  }
  const uriField = Object.values(obj).find((v): v is string => typeof v === 'string' && OTPAUTH.test(v.trim()));
  if (!secret && !uriField) return strict ? { skip: `${describe(obj)}: no secret` } : null;

  const type = firstString(obj, TYPE_KEYS) || firstString(nested, TYPE_KEYS);
  if (UNSUPPORTED_TYPE.test(type)) return { skip: `${describe(obj)}: ${type} is not supported` };
  if (STEAM.test(secret)) return { skip: `${describe(obj)}: Steam Guard is not supported` };

  try {
    const uri = OTPAUTH.test(secret) ? secret : !secret ? (uriField ?? '') : '';
    const fromUri = uri ? parseOtpauthUri(uri) : undefined;
    explicit ||= Boolean(uri);

    let issuer = firstString(obj, ISSUER_KEYS) || firstString(nested, ISSUER_KEYS) || fromUri?.issuer || '';
    let label = firstString(obj, LABEL_KEYS) || firstString(nested, LABEL_KEYS) || fromUri?.label || '';
    const name = text(obj.name);
    if (name) {
      if (!issuer) issuer = name;
      else if (!label && name !== issuer) label = name;
    }

    return {
      account: normalizeAccount({
        issuer,
        label,
        secret: fromUri ? fromUri.secret : secret,
        algorithm: firstString(obj, ALGO_KEYS) || firstString(nested, ALGO_KEYS) || fromUri?.algorithm,
        digits: firstNumber(obj, DIGIT_KEYS) ?? firstNumber(nested, DIGIT_KEYS) ?? fromUri?.digits,
        period: firstNumber(obj, PERIOD_KEYS) ?? firstNumber(nested, PERIOD_KEYS) ?? fromUri?.period,
        sites: sitesFrom(obj),
      }),
    };
  } catch (err) {
    return explicit || strict ? { skip: `${describe(obj)}: ${errorMessage(err)}` } : null;
  }
}

function walk(node: unknown, out: Collected[], depth = 0): void {
  if (depth > 10 || out.length > 5000) return;
  if (typeof node === 'string') {
    if (/^otpauth(-migration)?:\/\//i.test(node.trim())) out.push({ text: node });
    return;
  }
  if (Array.isArray(node)) {
    for (const v of node) walk(v, out, depth + 1);
    return;
  }
  if (!isObj(node)) return;
  const r = fromObject(node);
  if (r) {
    out.push(r);
    return;
  }
  for (const v of Object.values(node)) walk(v, out, depth + 1);
}

/** Map known app exports onto plain entries; returns null for "unknown shape". */
function knownFormat(json: unknown): Json[] | null {
  if (!isObj(json)) return null;

  // Aegis: { header, db: { entries: [{ type, name, issuer, info: { secret, algo, digits, period } }] } }
  if ('header' in json && 'db' in json) {
    if (typeof json.db === 'string') {
      throw new Error('This Aegis vault is encrypted — export it again from Aegis without encryption');
    }
    const entries = asObj(json.db).entries;
    return (Array.isArray(entries) ? entries : []).map((raw) => {
      const e = asObj(raw);
      const info = asObj(e.info);
      return {
        type: e.type,
        issuer: e.issuer,
        label: e.name,
        secret: info.secret,
        algorithm: info.algo,
        digits: info.digits,
        period: info.period,
      };
    });
  }

  // 2FAS: { services: [{ name, secret, otp: { account, issuer, digits, period, algorithm, tokenType } }] }
  if (Array.isArray(json.services) || json.servicesEncrypted) {
    const services = Array.isArray(json.services) ? json.services : [];
    if (json.servicesEncrypted && services.length === 0) {
      throw new Error('This 2FAS backup is password-protected — export it again without a password');
    }
    return services.map((raw) => {
      const s = asObj(raw);
      const otp = asObj(s.otp);
      const name = text(s.name);
      const otpIssuer = text(otp.issuer);
      return {
        type: otp.tokenType,
        issuer: otpIssuer || name,
        label: text(otp.account) || text(otp.label) || (otpIssuer && name !== otpIssuer ? name : ''),
        secret: s.secret,
        algorithm: otp.algorithm,
        digits: otp.digits,
        period: otp.period,
      };
    });
  }

  // Bitwarden JSON export: { encrypted, items: [{ name, login: { username, totp, uris: [{ uri }] } }] }
  if (Array.isArray(json.items) && json.items.some((i) => isObj(asObj(i).login))) {
    if (json.encrypted) throw new Error('This Bitwarden export is encrypted — export again as plain .json');
    return json.items
      .map((raw) => ({ item: asObj(raw), login: asObj(asObj(raw).login) }))
      .filter(({ login }) => text(login.totp, 10_000))
      .map(({ item, login }) => ({
        issuer: item.name,
        label: text(login.username),
        secret: login.totp,
        sites: (Array.isArray(login.uris) ? login.uris : []).map((u) => asObj(u).uri),
      }));
  }
  return null;
}

export function accountsFromJson(json: unknown): ImportResult {
  const accounts: Account[] = [];
  const skipped: string[] = [];
  const collect = (r: Collected | null): void => {
    if (!r) return;
    if ('account' in r) accounts.push(r.account);
    else if ('skip' in r) skipped.push(r.skip);
    else {
      const t = parseImportText(r.text);
      accounts.push(...t.accounts);
      skipped.push(...t.skipped);
    }
  };

  const entries = knownFormat(json);
  if (entries) {
    for (const e of entries) collect(fromObject(e, { strict: true }));
  } else if (
    isObj(json) &&
    Object.keys(json).length > 0 &&
    Object.values(json).every((v) => typeof v === 'string' && looksLikeSecret(v))
  ) {
    // Simple map: { "GitHub": "JBSWY3DPEHPK3PXP", "AWS": "..." }
    for (const [issuer, secret] of Object.entries(json)) collect(fromObject({ issuer, secret }, { strict: true }));
  } else {
    const found: Collected[] = [];
    walk(json, found);
    found.forEach(collect);
  }

  if (!accounts.length && !skipped.length) {
    throw new Error('No OTP accounts found in this JSON — each account needs a "secret" field (or an otpauth:// link)');
  }
  return { accounts, skipped };
}
