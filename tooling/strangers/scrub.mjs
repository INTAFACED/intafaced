// Redaction and leak detection so no key, login, session token, or private text
// ever leaves the Linux box or enters a public artifact / GitHub branch.

const BUILTIN_PATTERNS = [
  { kind: 'private_key_hex', re: /\b0x[0-9a-fA-F]{64}\b/g },
  { kind: 'jwt_token', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { kind: 'session_cookie', re: /\b(?:ifc_rt|CF_Authorization|intafaced_session)=[^;\s"'`]+/gi },
  { kind: 'bearer_token', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi },
  { kind: 'github_token', re: /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{16,}\b/g },
  { kind: 'walker_invite_token', re: /\bzenyoda[a-z0-9._-]{4,}/gi },
  { kind: 'test_password', re: /\bTEST-[A-Za-z0-9_-]{8,}-9a\b/g },
  { kind: 'seed_phrase_hint', re: /\b(?:seed phrase|recovery phrase|mnemonic)\s*[:=]\s*(?:[a-z]+\s+){11}[a-z]+/gi },
];

const ADDRESS_RE = /\b0x[0-9a-fA-F]{40}\b/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function expandSecrets(secrets = []) {
  const expanded = new Set();
  for (const raw of secrets) {
    if (typeof raw !== 'string') continue;
    const s = raw.trim();
    if (s.length < 4) continue;
    expanded.add(s);
    if (/^0x[0-9a-f]{40}$/i.test(s)) {
      for (const variant of [s, s.toLowerCase(), s.toUpperCase()]) {
        expanded.add(variant);
        expanded.add(`${variant.slice(0, 6)}…${variant.slice(-4)}`);
        expanded.add(`${variant.slice(0, 6)}...${variant.slice(-4)}`);
      }
    }
  }
  return [...expanded].sort((a, b) => b.length - a.length);
}

/** Scrub a string of all known secrets, addresses, emails, and token shapes. */
export function scrubText(text, secrets = [], { scrubAddresses = true, scrubEmails = true } = {}) {
  let out = String(text ?? '');
  for (const secret of expandSecrets(secrets)) {
    out = out.split(secret).join('[REDACTED]');
  }
  for (const { re, kind } of BUILTIN_PATTERNS) {
    out = out.replace(re, `[REDACTED:${kind}]`);
  }
  if (scrubAddresses) out = out.replace(ADDRESS_RE, '[REDACTED:address]');
  if (scrubEmails) out = out.replace(EMAIL_RE, '[REDACTED:email]');
  return out;
}

/** Recursively scrub any JSON-serializable structure before writing a public tape or report. */
export function scrubValue(value, secrets = [], opts = {}) {
  if (typeof value === 'string') return scrubText(value, secrets, opts);
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, secrets, opts));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = scrubValue(val, secrets, opts);
    }
    return out;
  }
  return value;
}

/** Detect any leaked secret, key, token, or private text in a string or JSON payload. */
export function detectLeaks(payload, secrets = []) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload ?? '');
  const leaks = [];
  for (const secret of expandSecrets(secrets)) {
    if (text.includes(secret)) {
      leaks.push({ kind: 'known_secret', length: secret.length, sample: `${secret.slice(0, 3)}…` });
    }
  }
  for (const { kind, re } of BUILTIN_PATTERNS) {
    const matches = text.match(re);
    if (matches && matches.length > 0) {
      leaks.push({ kind, count: matches.length });
    }
  }
  return leaks;
}

/** Detect whether any other person's identifiers appear in a stranger's observed screen/storage/network text. */
export function detectCrossUserData(observedText, foreignIdentifiers = []) {
  const text = String(observedText ?? '').toLowerCase();
  const matches = [];
  for (const raw of foreignIdentifiers) {
    if (typeof raw !== 'string') continue;
    const token = raw.trim().toLowerCase();
    if (token.length < 4) continue;
    if (text.includes(token)) {
      matches.push({ kind: 'foreign_identifier', length: token.length, prefix: token.slice(0, 4) });
    }
  }
  return matches;
}

/** Verify a tape object is completely clean of secrets, credentials, emails, and private addresses before pushing to GitHub. */
export function assertTapeCleanForPublicGit(tape, secrets = []) {
  const text = JSON.stringify(tape);
  const leaks = detectLeaks(text, secrets);
  const rawEmails = text.match(EMAIL_RE) ?? [];
  const rawAddresses = text.match(ADDRESS_RE) ?? [];
  // Allow symbolic placeholder tokens like $STRANGER_EMAIL or 0x000... placeholder only if none are real addresses
  if (rawEmails.length > 0) leaks.push({ kind: 'raw_email', count: rawEmails.length });
  if (rawAddresses.length > 0) leaks.push({ kind: 'raw_address', count: rawAddresses.length });
  return { ok: leaks.length === 0, leaks };
}

/** Build a redaction regex list for fast DOM/text checks. */
export function secretMatchers(secrets = []) {
  return expandSecrets(secrets).map((s) => new RegExp(escapeRegex(s), 'g'));
}
