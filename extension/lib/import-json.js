// Turn arbitrary JSON into accounts: known app exports (Aegis, 2FAS, Bitwarden) are
// mapped explicitly; anything else is walked recursively looking for objects that
// carry a TOTP secret or an otpauth:// URI, with many common field-name aliases.
import { base32Decode, normalizeBase32 } from './base32.js';
import { normalizeAccount, parseImportText, parseOtpauthUri } from './otpauth.js';

const OTPAUTH = /^otpauth:\/\//i;
const STRONG_SECRET = ['secret', 'totpSecret', 'totp_secret', 'otpSecret', 'otp_secret', 'secretKey', 'secret_key', 'twoFactorSecret', 'mfaSecret'];
const WEAK_SECRET = ['totp', 'otp', 'key', 'seed']; // only trusted when the value really looks like a secret
const ISSUER_KEYS = ['issuer', 'service', 'serviceName', 'service_name', 'provider', 'app', 'title', 'company', 'platform'];
const LABEL_KEYS = ['label', 'account', 'accountName', 'account_name', 'username', 'userName', 'user', 'email', 'login'];
const SITE_KEYS = ['sites', 'site', 'url', 'urls', 'website', 'domain', 'domains', 'uris'];
const DIGIT_KEYS = ['digits', 'digit', 'length'];
const PERIOD_KEYS = ['period', 'interval', 'step', 'timeStep', 'time_step'];
const ALGO_KEYS = ['algorithm', 'algo', 'alg', 'hash', 'hashAlgorithm'];
const TYPE_KEYS = ['type', 'tokenType', 'otpType', 'otp_type', 'kind'];
const UNSUPPORTED_TYPE = /hotp|steam|yandex|motp/i;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const firstString = (obj, keys) => {
  for (const k of keys) {
    const v = str(obj?.[k]);
    if (v) return v;
  }
  return '';
};
const firstNumber = (obj, keys) => {
  for (const k of keys) {
    const n = Number(obj?.[k]);
    if (obj?.[k] !== undefined && obj?.[k] !== '' && Number.isFinite(n)) return n;
  }
  return undefined;
};

function looksLikeSecret(v, minLength = 16) {
  const s = normalizeBase32(v);
  if (s.length < minLength) return false;
  try {
    base32Decode(s);
    return true;
  } catch {
    return false;
  }
}

function sitesFrom(obj) {
  const out = [];
  const add = (v) => {
    if (typeof v === 'string' && v.trim() && !OTPAUTH.test(v.trim())) out.push(v.trim());
    else if (isObj(v)) add(v.uri ?? v.url);
  };
  for (const k of SITE_KEYS) {
    const v = obj?.[k];
    if (Array.isArray(v)) v.forEach(add);
    else add(v);
  }
  return out;
}

function describe(obj) {
  return firstString(obj, ISSUER_KEYS) || str(obj.name) || firstString(obj, LABEL_KEYS) || '?';
}

/**
 * @returns {{account: object} | {skip: string} | null} null = this object is not an account
 */
function fromObject(obj, { strict = false } = {}) {
  const nested = isObj(obj.otp) ? obj.otp : isObj(obj.info) ? obj.info : {};
  let secret = firstString(obj, STRONG_SECRET) || firstString(nested, STRONG_SECRET);
  let explicit = Boolean(secret);
  if (!secret) {
    const weak = firstString(obj, WEAK_SECRET);
    if (weak && (OTPAUTH.test(weak) || /^steam:\/\//i.test(weak) || looksLikeSecret(weak))) secret = weak;
  }
  const uriField = Object.values(obj).find((v) => typeof v === 'string' && OTPAUTH.test(v.trim()));
  if (!secret && !uriField) return strict ? { skip: `${describe(obj)}: no secret` } : null;

  const type = firstString(obj, TYPE_KEYS) || firstString(nested, TYPE_KEYS);
  if (UNSUPPORTED_TYPE.test(type)) return { skip: `${describe(obj)}: ${type} is not supported` };
  if (/^steam:\/\//i.test(secret)) return { skip: `${describe(obj)}: Steam Guard is not supported` };

  try {
    const uri = OTPAUTH.test(secret) ? secret : !secret ? uriField : '';
    const fromUri = uri ? parseOtpauthUri(uri) : {};
    explicit ||= Boolean(uri);

    let issuer = firstString(obj, ISSUER_KEYS) || firstString(nested, ISSUER_KEYS) || fromUri.issuer || '';
    let label = firstString(obj, LABEL_KEYS) || firstString(nested, LABEL_KEYS) || fromUri.label || '';
    const name = str(obj.name);
    if (name) {
      if (!issuer) issuer = name;
      else if (!label && name !== issuer) label = name;
    }

    return {
      account: normalizeAccount({
        issuer,
        label,
        secret: uri ? fromUri.secret : secret,
        algorithm: firstString(obj, ALGO_KEYS) || firstString(nested, ALGO_KEYS) || fromUri.algorithm,
        digits: firstNumber(obj, DIGIT_KEYS) ?? firstNumber(nested, DIGIT_KEYS) ?? fromUri.digits,
        period: firstNumber(obj, PERIOD_KEYS) ?? firstNumber(nested, PERIOD_KEYS) ?? fromUri.period,
        sites: sitesFrom(obj),
      }),
    };
  } catch (err) {
    return explicit || strict ? { skip: `${describe(obj)}: ${err.message}` } : null;
  }
}

function walk(node, out, depth = 0) {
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
function knownFormat(json) {
  if (!isObj(json)) return null;

  // Aegis: { header, db: { entries: [{ type, name, issuer, info: { secret, algo, digits, period } }] } }
  if ('header' in json && 'db' in json) {
    if (typeof json.db === 'string') {
      throw new Error('This Aegis vault is encrypted — export it again from Aegis without encryption');
    }
    return (json.db?.entries || []).map((e) => ({
      type: e.type,
      issuer: e.issuer,
      label: e.name,
      secret: e.info?.secret,
      algorithm: e.info?.algo,
      digits: e.info?.digits,
      period: e.info?.period,
    }));
  }

  // 2FAS: { services: [{ name, secret, otp: { account, issuer, digits, period, algorithm, tokenType } }] }
  if (Array.isArray(json.services) || json.servicesEncrypted) {
    if (json.servicesEncrypted && !json.services?.length) {
      throw new Error('This 2FAS backup is password-protected — export it again without a password');
    }
    return json.services.map((s) => ({
      type: s.otp?.tokenType,
      issuer: s.otp?.issuer || s.name,
      label: s.otp?.account || s.otp?.label || (s.otp?.issuer && s.name !== s.otp.issuer ? s.name : ''),
      secret: s.secret,
      algorithm: s.otp?.algorithm,
      digits: s.otp?.digits,
      period: s.otp?.period,
    }));
  }

  // Bitwarden JSON export: { encrypted, items: [{ name, login: { username, totp, uris: [{ uri }] } }] }
  if (Array.isArray(json.items) && json.items.some((i) => isObj(i?.login))) {
    if (json.encrypted) throw new Error('This Bitwarden export is encrypted — export again as plain .json');
    return json.items
      .filter((i) => str(i?.login?.totp))
      .map((i) => ({
        issuer: i.name,
        label: i.login.username || '',
        secret: i.login.totp,
        sites: (i.login.uris || []).map((u) => u?.uri),
      }));
  }
  return null;
}

/** @returns {{ accounts: object[], skipped: string[] }} */
export function accountsFromJson(json) {
  const accounts = [];
  const skipped = [];
  const collect = (r) => {
    if (!r) return;
    if (r.account) accounts.push(r.account);
    else if (r.skip) skipped.push(r.skip);
    else if (r.text) {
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
    const found = [];
    walk(json, found);
    found.forEach(collect);
  }

  if (!accounts.length && !skipped.length) {
    throw new Error('No OTP accounts found in this JSON — each account needs a "secret" field (or an otpauth:// link)');
  }
  return { accounts, skipped };
}
