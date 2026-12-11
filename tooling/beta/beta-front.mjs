#!/usr/bin/env node
/**
 * The beta's public front (docs/runbooks/beta-link.md): what the Cloudflare Tunnel reaches, behind Cloudflare Access.
 * No dependencies.
 *
 *   127.0.0.1:6211 -> 127.0.0.1:6210  the Customer app, served to https://beta.intafaced.com
 *   127.0.0.1:6291 -> 127.0.0.1:6290  the TEST mailbox, served to https://beta-mail.intafaced.com
 *   127.0.0.1:6221 -> 127.0.0.1:6220  the invitation site (the join host), served to https://join.intafaced.com
 *
 * The stack only knows its loopback origin (http://localhost:6210): its Host check, Edge's and svc-ws's origin lists,
 * passkeys. Nothing in the stack's environment changes (beta-host.mjs check stays green); this front translates instead:
 *   - Host becomes localhost:6210 (the stack refuses any other).
 *   - Origin becomes http://localhost:6210 only when it is exactly the public origin; any other Origin passes unchanged,
 *     so Edge and svc-ws still refuse cross-site calls.
 *   - Referer under the public origin is rewritten the same way.
 *   - Location answers on the loopback origin point back at the public origin.
 *   - WebSocket upgrades get the same request rewrites.
 *   - Cloudflare Access's token (Cf-Access-Jwt-Assertion, the CF_Authorization cookie) never reaches the stack.
 *   - X-Forwarded-For becomes the caller's own address, from Cloudflare's Cf-Connecting-Ip (which Cloudflare sets on
 *     every request it passes, over anything the caller sent), else this front's TCP peer; every forwarding header the
 *     caller sent is dropped. The stack trusts this one hop on loopback (EDGE_TRUST_PROXY, WS_TRUST_PROXY), so each
 *     tester has their own rate-limit bucket and per-IP socket budget, and nobody can name another address (#11027).
 *   - The mailbox gets the viewer's token (VIEWER_HEADER), read from the Access token, and shows only the mail of the
 *     TEST addresses that start with it, so each person sees only the codes for the accounts they created (owner
 *     decision project-state#3903). No Access token, no mailbox. The tunnel already refused any request whose Access
 *     token its app did not sign (cloudflared's `originRequest.access`), so the token's email is read, not re-checked.
 *     A service token (the automated public walk's) names no email; it is the one walker viewer SERVICE_VIEWER (#11637).
 *   - Every identity call a viewer the Access token names makes for their own account that names an address (sign-up,
 *     code and password sign-in, the password reset, an email change: ADDRESS_CALLS, which the test checks against
 *     svc-identity's router), with any address but that viewer's own Access email or one of their TEST addresses (the
 *     token, or the token, a dot and more, at local-test.invalid), is refused here, before the stack sees it: no other address's code ever reaches
 *     the viewer's mailbox, no other account is approved or funded (beta-invited.mjs invitedOwner), and nobody is told a
 *     code is on its way that never comes. The refusal names the address to use and the mailbox (#11217, #11578).
 *   - The one real address a viewer may use is the email Access verified for them (#14902): Access mailed that inbox a
 *     code and checked it, so on the beta it is theirs. The stack's mail to it lands in the box's TEST outbox like all
 *     its mail; the watch script asks OWN_CODE_PATH for that address's newest code once the code field shows, and the
 *     front answers it (from the mailbox's `/code?own=1`) only when the address the page typed is exactly that email, so
 *     the person types no code beyond Access's own and never opens the mailbox. That call also records the viewer with
 *     their email in invited.json (beta-invited.mjs), so the account is approved and funded like a TEST address's.
 *   - Refused before anything else (#12398): a viewer removed with `beta-host.mjs revoke`, a request whose raw path is
 *     not its normal form (normalPath: Edge would forward another path than the one checked here), and the code-less
 *     `auth.register` door (REFUSED_CALLS), so every sign-up takes the mailed code.
 * Only the public name and this front's own loopback names are served (DNS rebinding stays closed).
 *
 * While the beta updates (beta-host.mjs writes `updating` to its status file from before the checkout moves until the new
 * stack is readied) or is down, a page load gets a short "updating" page instead of the app, and an open app tab, which
 * reads /__beta/state every 15 s through a script this front adds to the app's page, reloads onto it (#10299). The same
 * read names when the viewer's account was last approved or funded (`changed`), and the tab reloads once when that
 * moves, so a tester sees their new level and TEST funds with no sign-out (#11217).
 *
 * What a tester's trouble leaves behind (#12399), all on this machine, private: every identity call that answers 400 or
 * more, signed out included (the edge's own line names only a signed-in account), and the front's own refusals, is one
 * line in front-events.log by viewer, call name and typed code, never an address or a body; the same script sends each
 * uncaught error and rejected promise of the app's own code to BEACON_PATH, logged there by viewer with its words (any
 * address in them blanked) and the room it happened in. beta-testers.mjs reads that file and beta-reports.mjs files
 * what a builder must fix. Every request a viewer makes marks them seen in seen.json, which the round counts, so a tester
 * who signs in by passkey and never opens the mailbox holds the beta too.
 *
 * The tour (#14350): a viewer who only wants to click through the beta turns it on for their own browser with
 * TOUR_ON_PATH (a first-party cookie, TOUR_COOKIE) and off with TOUR_OFF_PATH. With it on, the app's page also gets
 * TOUR_SCRIPT_PATH, which types into empty, visible fields what a tester would: one of the viewer's own TEST addresses,
 * the About you answers, a generated password, the Full verification request, and each mailed code, read from
 * TOUR_CODE_PATH: the mailbox's own `/code` (beta-host.mjs tourCode), so it answers only the viewer's own newest code,
 * behind every gate the mailbox page has. It presses nothing; every check runs as it does for anyone. Without the
 * cookie the front serves exactly what it did before, and the cookie never reaches the stack.
 */
import fs from 'node:fs';
import http from 'node:http';
import { createHash } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const PUBLIC_ORIGIN = 'https://beta.intafaced.com';
const MAIL_PUBLIC_HOST = 'beta-mail.intafaced.com';
/** The TEST mailbox, where every code the beta mails is read (beta-host.mjs mailboxPage). */
export const MAILBOX_URL = `https://${MAIL_PUBLIC_HOST}/`;
const APP = { listen: 6211, upstream: 6210, upstreamHost: 'localhost:6210', upstreamOrigin: 'http://localhost:6210' };
const MAIL = { listen: 6291, upstream: 6290, upstreamHost: 'localhost:6290' };
/** The site a new tester starts from, where TOUR_ON_PATH sends the viewer when it names no beta path. */
export const SITE_ORIGIN = 'https://intafaced.com';
const LOOPBACK_ORIGINS = ['http://localhost:6210', 'http://127.0.0.1:6210'];
/** The join host: the stack's invitation site, behind the same Access sign-in as the beta (project-state decision PR #4539). */
export const JOIN_PUBLIC_ORIGIN = 'https://join.intafaced.com';
const JOIN = { listen: 6221, upstream: 6220, upstreamHost: 'localhost:6220', upstreamOrigin: 'http://localhost:6220' };
const JOIN_LOOPBACK_ORIGINS = ['http://localhost:6220', 'http://127.0.0.1:6220'];
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade']);

const servedHosts = (publicHost, port) => new Set([publicHost, `localhost:${port}`, `127.0.0.1:${port}`]);
const APP_HOSTS = servedHosts(new URL(PUBLIC_ORIGIN).host, APP.listen);
const MAIL_HOSTS = servedHosts(MAIL_PUBLIC_HOST, MAIL.listen);
const JOIN_HOSTS = servedHosts(new URL(JOIN_PUBLIC_ORIGIN).host, JOIN.listen);

export const VIEWER_HEADER = 'x-beta-viewer';
/**
 * The viewer's own Access email, which the front alone sets beside VIEWER_HEADER on its OWN_CODE_PATH call to the
 * mailbox (#14902); the mailbox keeps it only when VIEWER_HEADER is that email's token.
 */
export const OWN_EMAIL_HEADER = 'x-beta-viewer-email';

/**
 * The token a viewer's TEST addresses start with: their Access email, lowercased, every other character a dash, then a
 * dash and the first 10 hex characters of the SHA-256 of the lowercased email. The readable part alone can fold two
 * emails into one (`a.b@x.io`, `a_b@x.io`); the hash keeps one token per email.
 */
export function viewerToken(email) {
  const e = String(email ?? '')
    .trim()
    .toLowerCase();
  if (!e.includes('@')) return null;
  const readable = e.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${readable}-${createHash('sha256').update(e).digest('hex').slice(0, 10)}`;
}

/**
 * The viewer token of every Access service token (#11637): the automated public-link walk (project-state
 * beta-public.mjs probe-open) gets in with a service token minted for that one run, whose Access token names no
 * `email`, only the token's Client ID as `common_name`. One fixed token, not one per Client ID, so a later run's
 * `trade` or `walk` (a new service token) still reads the device codes of the account an earlier run signed up. It
 * starts with AGENTS_INVITE_PREFIX (beta-invited.mjs): the walk is the agents' own, so its wallets stay at the TEST
 * provider (#11567). No email's token is this one: an email's readable part always holds its domain.
 */
const SERVICE_VIEWER = `zenyoda-service-walk-${createHash('sha256').update('beta-front service token').digest('hex').slice(0, 10)}`;

/**
 * The Access-verified viewer's token, from Cf-Access-Jwt-Assertion or the CF_Authorization cookie: a person's from
 * their email, a service token's SERVICE_VIEWER; null without a token, or with one that names neither.
 */
export function viewerFromAccess(headers) {
  const claims = accessClaims(headers);
  if (claims?.email) return viewerToken(claims.email);
  return typeof claims?.common_name === 'string' && claims.common_name.trim() ? SERVICE_VIEWER : null;
}

/**
 * The email Cloudflare Access verified for this viewer, lowercased (#14902), or null: none for a service token or with
 * no token. Access mailed that inbox a code and checked it before the tunnel let the request through, so on the beta it
 * is the viewer's own, beside their TEST addresses.
 */
function viewerEmailFromAccess(headers) {
  const email = accessClaims(headers)?.email;
  return typeof email === 'string' && viewerToken(email) ? email.trim().toLowerCase() : null;
}

/** The Access token's claims, from Cf-Access-Jwt-Assertion or the CF_Authorization cookie; null when unreadable. */
function accessClaims(headers) {
  const fromCookie = /(?:^|;\s*)CF_Authorization=([^;]+)/i.exec(String(headers.cookie ?? ''))?.[1];
  const jwt = String(headers['cf-access-jwt-assertion'] ?? fromCookie ?? '');
  const payload = jwt.split('.')[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return claims && typeof claims === 'object' ? claims : null;
  } catch {
    return null;
  }
}

/** The only domain a viewer's TEST addresses use (beta-invited.mjs INVITED_DOMAIN). */
const TEST_DOMAIN = 'local-test.invalid';
const IDENTITY_TRPC = '/api/identity/trpc/';
/**
 * Every svc-identity call a viewer makes for their own account that names an address, and how its refusal words it
 * (beta-front.test.mjs reads svc-identity's router and fails when one is missing). Scoped and service calls name
 * someone else (a payee search), not the viewer's own account, and are not here.
 */
export const ADDRESS_CALLS = Object.freeze({
  'auth.signUpFinish': 'sign-up',
  'auth.register': 'sign-up',
  'auth.registerFounder': 'sign-up',
  'auth.loginCodeRequest': 'code',
  'auth.login': 'sign-in',
  'webauthn.authOptions': 'sign-in',
  'webauthn.authVerify': 'sign-in',
  'auth.requestPasswordReset': 'other',
  'auth.completePasswordReset': 'other',
  'auth.requestHandleRecovery': 'other',
  'mfaReset.start': 'other',
  'accountAppeal.submitSignedOut': 'other',
  'account.email.begin': 'other',
  'waitlist.enroll': 'other',
});
/**
 * Calls the front refuses outright, whoever asks (#12398): `auth.register` is the stack's code-less sign-up door, open on
 * a dev stack (svc-identity `directRegister`), which the beta runs. A tester signs up through `auth.loginCodeRequest` and the
 * mailed code; the beta's own tools reach the stack on its loopback port, never through this front.
 */
export const REFUSED_CALLS = Object.freeze(['auth.register']);
const REGISTER_REFUSAL = JSON.stringify({
  error: {
    message: `On the beta, sign up on the sign-up page: its code arrives in your TEST mailbox, ${MAILBOX_URL}`,
    code: -32600,
    data: { code: 'beta.register_refused', httpStatus: 400 },
  },
});

/**
 * Whether a request's raw path is exactly the path the stack is sent after normalising (#12398): Edge reads the path
 * with `new URL`, which removes `.` and `..` segments (their `%2e` forms too) and turns `\` into `/`, so a raw path that
 * differs names one call to this front's checks and another to the stack. Such a request is refused, never forwarded.
 */
function normalPath(url) {
  const raw = String(url ?? '').split(/[?#]/)[0];
  if (!raw.startsWith('/')) return false;
  try {
    return new URL(raw, 'http://front.invalid').pathname === raw;
  } catch {
    return false;
  }
}

/** The input fields, at any depth, that hold an address. An `identifier` with no @ is a handle, not an address. */
export const ADDRESS_FIELDS = Object.freeze(['email', 'newEmail', 'identifier']);
/** The most of a body the front reads to check its address; a longer one is refused by size. */
const ADDRESS_CALL_MAX_BYTES = 16 * 1024;

/**
 * Whether `email` is the viewer's own: one of `token`'s TEST addresses (the token, or the token, a dot and more, at
 * local-test.invalid), or exactly `own`, the email Access verified for them (#14902).
 */
function viewerAddress(email, token, own = null) {
  const e = String(email ?? '')
    .trim()
    .toLowerCase();
  if (own && e === own) return true;
  const at = e.lastIndexOf('@');
  if (!token || at < 1 || e.slice(at + 1) !== TEST_DOMAIN) return false;
  const local = e.slice(0, at);
  return local === token || (local.startsWith(`${token}.`) && local.length > token.length + 1);
}

/**
 * The address-taking calls a request names, in order, or [] when it names none: a batch names each call it carries
 * (`a,b?batch=1`), and a name is read decoded, as tRPC reads it.
 */
function addressCallsOf(method, url) {
  if (method !== 'POST') return [];
  return identityCallsOf(url).filter((name) => name === 'unreadable' || Object.hasOwn(ADDRESS_CALLS, name));
}

/**
 * Every identity tRPC call a request names, read decoded as tRPC reads it; ['unreadable'] when it cannot be read. The
 * whole path is decoded before its prefix is read, so an escaped separator (`/api/identity%2Ftrpc/...`) names its calls too.
 */
function identityCallsOf(url) {
  const [raw] = String(url ?? '').split('?');
  let pathname;
  try {
    pathname = decodeURIComponent(raw);
  } catch {
    return raw.toLowerCase().includes('identity') ? ['unreadable'] : [];
  }
  if (!pathname.startsWith(IDENTITY_TRPC)) return [];
  return pathname.slice(IDENTITY_TRPC.length).split(',');
}

/** Whether a request names a call the front refuses outright (REFUSED_CALLS). */
const refusedCall = (url) => identityCallsOf(url).some((name) => REFUSED_CALLS.includes(name));

/** Whether any address field anywhere in `input` names an address other than the viewer's own (viewerAddress). */
function namesOtherAddress(input, token, own) {
  if (!input || typeof input !== 'object') return false;
  if (!Array.isArray(input) && input.channel === 'email' && input.email == null) return true;
  return Object.entries(input).some(([key, value]) => {
    if (ADDRESS_FIELDS.includes(key) && value != null) {
      const handle = key === 'identifier' && typeof value === 'string' && !value.includes('@');
      if (!handle && !viewerAddress(value, token, own)) return true;
    }
    return namesOtherAddress(value, token, own);
  });
}

/** What a refusal names first: the email the viewer signed in to the beta with (#14902), the only real address it takes. */
const OWN_FIRST = 'the email you signed in to the beta with (its code is filled in for you)';
const REFUSAL_COPY = {
  'sign-up': (token) =>
    `On the beta, sign up with ${OWN_FIRST}, or with ${token}.1@${TEST_DOMAIN} (or ${token}, a dot and anything, @${TEST_DOMAIN}), whose code arrives in your TEST mailbox, ${MAILBOX_URL}. No other address is taken.`,
  code: (token) =>
    `On the beta, sign in or sign up with ${OWN_FIRST}, or with ${token}.1@${TEST_DOMAIN} (or ${token}, a dot and anything, @${TEST_DOMAIN}), whose code arrives in your TEST mailbox, ${MAILBOX_URL}. No other address is taken.`,
  'sign-in': (token) =>
    `On the beta, sign in with ${OWN_FIRST}, your handle, or the TEST address you signed up with (${token}.1@${TEST_DOMAIN}, or ${token}, a dot and anything, @${TEST_DOMAIN}), whose codes arrive in your TEST mailbox, ${MAILBOX_URL}. No other address is taken.`,
  other: (token) =>
    `On the beta, use ${OWN_FIRST} or the TEST address you signed up with (${token}.1@${TEST_DOMAIN}, or ${token}, a dot and anything, @${TEST_DOMAIN}), whose codes and links arrive in your TEST mailbox, ${MAILBOX_URL}. No other address is taken.`,
};

/**
 * The front's refusal of an address-taking call's body from `token`'s viewer, as the stack's tRPC refusals are shaped
 * (the app shows its message), or null when it may pass. A body the front cannot read is refused too: the stack reads
 * some bodies JSON.parse does not (a byte-order mark), so passing it on would let an address past the check.
 */
function addressRefusal(calls, text, token, own = null) {
  let input;
  try {
    input = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    input = undefined;
  }
  if (input !== undefined && !namesOtherAddress(input, token, own)) return null;
  const kind = ADDRESS_CALLS[calls[0]] ?? 'other';
  const code = kind === 'sign-up' ? 'beta.signup_address_not_yours' : 'beta.address_not_yours';
  return JSON.stringify({ error: { message: REFUSAL_COPY[kind](token), code: -32600, data: { code, httpStatus: 400 } } });
}

function withoutAccessCookie(cookie) {
  const kept = String(cookie)
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p && !/^CF_Authorization=/i.test(p) && !p.startsWith(`${TOUR_COOKIE}=`));
  return kept.length ? kept.join('; ') : null;
}

/** Forwarding headers only this front writes: whatever a caller sends under these names is dropped. */
const FORWARDING = new Set(['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-port', 'x-real-ip', 'forwarded']);

/** The caller's own address: Cloudflare's Cf-Connecting-Ip when it is one IP address, else this front's TCP peer. */
function callerAddress(headers, peer) {
  const cf = String(headers['cf-connecting-ip'] ?? '').trim();
  if (net.isIP(cf)) return cf;
  return peer && net.isIP(peer) ? peer : null;
}

/**
 * Request headers for the app upstream. `upgrade` keeps Connection/Upgrade for a WebSocket handshake; `peer` is this
 * front's TCP peer (cloudflared's address), the caller's address when Cloudflare named none.
 */
export function appRequestHeaders(headers, { upgrade = false, peer = null, site = APP, publicOrigin = PUBLIC_ORIGIN } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    const lk = k.toLowerCase();
    if (!upgrade && HOP.has(lk)) continue;
    if (lk === 'cf-access-jwt-assertion') continue;
    if (FORWARDING.has(lk)) continue;
    out[lk] = v;
  }
  const caller = callerAddress(out, peer);
  if (caller) out['x-forwarded-for'] = caller;
  out.host = site.upstreamHost;
  if (out.origin === publicOrigin) out.origin = site.upstreamOrigin;
  if (typeof out.referer === 'string' && (out.referer === publicOrigin || out.referer.startsWith(`${publicOrigin}/`)))
    out.referer = site.upstreamOrigin + out.referer.slice(publicOrigin.length);
  if (out.cookie !== undefined) {
    const c = withoutAccessCookie(Array.isArray(out.cookie) ? out.cookie.join('; ') : out.cookie);
    if (c) out.cookie = c;
    else delete out.cookie;
  }
  return out;
}

/** A Location on the loopback origin points at the public origin; anything else is left as it is. */
export function publicLocation(location, loopbacks = LOOPBACK_ORIGINS, publicOrigin = PUBLIC_ORIGIN) {
  for (const o of loopbacks) {
    if (location === o || location.startsWith(`${o}/`)) return publicOrigin + location.slice(o.length);
  }
  return location;
}

function responseHeaders(ur, loopbacks = LOOPBACK_ORIGINS, publicOrigin = PUBLIC_ORIGIN) {
  const out = {};
  for (const [k, v] of Object.entries(ur.headers)) {
    if (HOP.has(k)) continue;
    out[k] = k === 'location' && typeof v === 'string' ? publicLocation(v, loopbacks, publicOrigin) : v;
  }
  return out;
}

function refuse(res, status, body) {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

// ── While the beta updates ──────────────────────────────────────────────────

/** The live beta's own folder on the box, where every file below lives. */
const LIVE_DIR = path.join(os.homedir(), '.intafaced', 'beta');
const STATE_PATH = '/__beta/state';
/** Where the watch script reads the code mailed to the viewer's own Access email (#14902). */
export const OWN_CODE_PATH = '/__beta/code';
const WATCH_PATH = '/__beta/watch.js';
/** Where the app's page sends an uncaught error or rejected promise. */
export const BEACON_PATH = '/__beta/error';
/**
 * The beta's closing question (project-state decision PR #4265; apps/customer BetaMoveQuestion.tsx): "Would you move your trading
 * here?". A viewer's POST to ANSWER_PATH keeps their answer (yes, not-yet or no) and their why in ANSWERS_FILE, one per
 * viewer, the newest; their GET reads it back. The why is the tester's own words: it stays in this private file on the
 * box, never in an issue (beta-testers.mjs counts the answers).
 */
export const ANSWER_PATH = '/__beta/answer';
const ANSWERS_FILE = path.join(LIVE_DIR, 'answers.json');
export const MOVE_ANSWERS = Object.freeze(['yes', 'not-yet', 'no']);
const WHY_MAX = 1000;
/** The `msg` of each line in front-events.log. */
export const FRONT_EVENT = Object.freeze({ identity: 'front.identity_failure', client: 'front.client_error' });
/** A viewer's repeat request rewrites their seen time at most this often. */
const SEEN_EVERY_MS = 10 * 60_000;
/** The events log past this size moves to `.1` (one kept), so the record never fills the disk. */
const EVENTS_MAX_BYTES = 5 * 1024 * 1024;
const BEACON_MAX_BYTES = 4 * 1024;
/** The most beacons one viewer is logged for per minute; past it they are answered 429 and dropped. */
const BEACONS_PER_MINUTE = 20;
const WORDS_MAX = 300;

function writePrivate(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** Marks a viewer seen in `file`, at most once per SEEN_EVERY_MS each. The front is the file's only writer. */
function seenRecorder(file) {
  let doc = null;
  return (token, now = Date.now()) => {
    if (!token) return;
    if (!doc) {
      try {
        doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {}
      if (!doc || typeof doc.tokens !== 'object' || doc.tokens === null)
        doc = { kind: 'intafaced-beta-seen', label: 'TEST beta: when the front last saw each viewer', tokens: {} };
    }
    if (now - Date.parse(doc.tokens[token] ?? '') < SEEN_EVERY_MS) return;
    doc.tokens[token] = new Date(now).toISOString();
    try {
      writePrivate(file, doc);
    } catch {}
  };
}

/** Appends one event line to `file`, privately; a record, never a gate: a failed write changes no reply. */
function eventLogger(file) {
  return (event) => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > EVENTS_MAX_BYTES) fs.renameSync(file, `${file}.1`);
      fs.appendFileSync(file, `${JSON.stringify({ time: Date.now(), ...event })}\n`, { mode: 0o600 });
    } catch {}
  };
}

/**
 * Words with every address blanked, and every run that may be a secret (a code of 6 or more digits, a token, a session
 * id or key: 16 or more hex, base64 or base64url characters, a digit among them, so a long error name stays), on one line, cut to WORDS_MAX: they go into public issues.
 */
const blanked = (text) =>
  String(text ?? '')
    .replace(/[^\s@<>"'`]+@[^\s@<>"'`]+/g, '<address>')
    .replace(/(?=[A-Za-z+/_=-]*\d)[A-Za-z0-9+/_=-]{16,}/g, '<secret>')
    .replace(/\d{6,}/g, '<code>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, WORDS_MAX);

/** The room a page path names: its first segment only, never a query, an id or a handle further on. */
const roomOf = (where) =>
  `/${
    String(where ?? '')
      .split(/[?#]/)[0]
      .split('/')
      .filter(Boolean)[0] ?? ''
  }`;

/** The typed code a tRPC error reply names (one call or a batch), as the edge reads it (svc-edge replyErrorCode); else null. */
function errorCodeOf(text) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  for (const one of [].concat(body)) {
    const data = one?.error?.data ?? one?.error?.json?.data;
    const code = [data?.cause?.code, data?.intafacedCode, data?.appCode, data?.code, one?.code].find(
      (c) => typeof c === 'string' && /^[\w.-]{1,80}$/.test(c),
    );
    if (code) return code;
  }
  return null;
}

/** The identity calls a request names, joined as tRPC names them (`a,b` for a batch), never its query; null for others. */
function identityCallOf(url) {
  const [pathname] = String(url ?? '').split('?');
  if (!pathname.startsWith(IDENTITY_TRPC)) return null;
  try {
    return decodeURIComponent(pathname.slice(IDENTITY_TRPC.length)).slice(0, 200);
  } catch {
    return 'unreadable';
  }
}

/**
 * What a tester is shown instead of the app, from the status file: 'updating' while a round moves the stack to main or
 * starts it, 'closed' when it is down, refused or blocked, null (the app) when it is up or there is no status yet.
 */
export function holdOf(status) {
  const state = status?.state;
  if (state === 'updating') return 'updating';
  if (state === 'down' || state === 'refused' || state === 'blocked') return 'closed';
  return null;
}

const HOLD_COPY = {
  updating: {
    title: 'Updating the beta',
    body: 'We are moving the beta to the newest build. It is back in a few minutes, and this page opens it by itself.',
  },
  closed: {
    title: 'The beta is resting',
    body: 'The beta is not answering right now. We are on it; this page opens it by itself as soon as it is back.',
  },
};

/** The page shown while held: Volt's dark look (packages/ui tokens.css), no script, reloading itself every 20 seconds. */
function holdPage(kind) {
  const { title, body } = HOLD_COPY[kind] ?? HOLD_COPY.closed;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="20"><meta name="color-scheme" content="dark"><title>${title} · INTAFACED</title>
<style>html{background:#000;color:#f7f7f8;color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 Inter,system-ui,-apple-system,sans-serif}
main{max-width:28rem;margin:1.5rem;padding:2rem;background:#0c0c0e;border:1px solid rgba(255,255,255,.09);border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.4)}
.mark{font:700 .85rem/1 Orbitron,Rajdhani,system-ui,sans-serif;letter-spacing:.2em;color:#ff6b00}h1{font:600 1.4rem/1.3 Orbitron,Rajdhani,system-ui,sans-serif;margin:1rem 0 .5rem}
p{color:#a2a2ac;margin:0}.dot{display:inline-block;width:.5rem;height:.5rem;border-radius:50%;background:#ff6b00;box-shadow:0 0 12px rgba(255,107,0,.24);margin-inline-end:.5rem;animation:p 1.6s ease-in-out infinite}
@keyframes p{50%{opacity:.3}}@media (prefers-reduced-motion:reduce){.dot{animation:none}}.test{margin-top:1.5rem;font-size:.8rem;color:rgba(247,247,248,.4)}</style></head>
<body><main><div class="mark">INTAFACED</div><h1><span class="dot" aria-hidden="true"></span>${title}</h1><p>${body}</p><p class="test">Beta on TEST funds: nothing here is real money.</p></main></body></html>`;
}

/**
 * The script added to the app's page: an open tab reloads onto the updating page when the beta starts updating, and
 * reloads once when the viewer's account is approved or funded (`changed`, #11217), so the app reads the new level and
 * balance with no sign-out. The first answer, read at once, is the page's own; only a later, different one reloads.
 */
export const WATCH_SCRIPT =
  `(()=>{let seen;const look=async()=>{try{const s=await(await fetch('${STATE_PATH}',{cache:'no-store'})).json();if(s.hold){clearInterval(t);location.reload();return}if(seen===undefined)seen=s.changed??null;else if((s.changed??null)!==seen){clearInterval(t);location.reload()}}catch{}};const t=setInterval(look,15000);look()})();\n` +
  // Each uncaught error and rejected promise of the app's own code (not an extension's), at most 5 a page (#12399); the
  // browser's ResizeObserver loop notice is no error of that code (its notifications go out the next frame), so it is none (#14917).
  `(()=>{if(typeof addEventListener!=='function')return;let sent=0;const report=(kind,message)=>{if(sent>=5)return;sent++;try{navigator.sendBeacon('${BEACON_PATH}',JSON.stringify({kind,message:String(message).slice(0,${WORDS_MAX}),where:location.pathname}))}catch{}};` +
  `addEventListener('error',(e)=>{const f=String(e.filename||'');if(f&&!f.startsWith(location.origin+'/'))return;if(/^ResizeObserver loop /.test(String(e.message)))return;report('error',e.message+(f?' ('+f.split('/').pop()+':'+e.lineno+':'+e.colno+')':''))});` +
  `addEventListener('unhandledrejection',(e)=>{const r=e.reason;report('rejection',r&&r.message!==undefined?(r.name||'Error')+': '+r.message:String(r))})})();\n` +
  // #14902: a viewer who typed the email Access verified gets its mailed code filled and sent, at most once a code, so
  // the one code they handle is Access's own. The front answers only for exactly that email (OWN_CODE_PATH).
  `(()=>{if(typeof document==='undefined'||typeof addEventListener!=='function')return;const K='intafaced-own-address';let typed='';let used=[];try{typed=sessionStorage.getItem(K)||'';used=JSON.parse(sessionStorage.getItem(K+'-used')||'[]')}catch{}let asking=false;` +
  `addEventListener('input',(e)=>{const t=e.target;if(t&&(t.name==='identifier'||t.name==='codeIdentifier')){typed=String(t.value||'').trim();try{sessionStorage.setItem(K,typed)}catch{}}},true);` +
  `const tick=()=>{if(asking||!typed.includes('@'))return;const el=[...document.querySelectorAll('input[name="code"],input[name="loginCode"],input[name="deviceCode"]')].find((x)=>!x.disabled&&x.value===''&&x.getClientRects().length>0);if(!el)return;asking=true;const purpose=el.name==='deviceCode'?'new-device-code':'signup-code,login-code';` +
  `fetch('${OWN_CODE_PATH}?for='+encodeURIComponent(typed)+'&purpose='+purpose,{cache:'no-store',credentials:'same-origin'}).then((r)=>r.ok?r.json():null).then((m)=>{if(!m||!m.code||used.includes(m.code)||el.value!==''||el.disabled)return;used=[m.code,...used].slice(0,20);try{sessionStorage.setItem(K+'-used',JSON.stringify(used))}catch{}const d=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value');d.set.call(el,m.code);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));const f=el.form;if(f&&typeof f.requestSubmit==='function')setTimeout(()=>f.requestSubmit(),0)}).catch(()=>{}).finally(()=>{asking=false})};setInterval(tick,1500)})();\n`;

/** The app's HTML with the watch script, and the tour's when it is on, added in its head; anything else unchanged (null). */
function withWatch(html, tour = false) {
  const at = html.indexOf('</head>');
  const tourTag = tour ? `<script src="${TOUR_SCRIPT_PATH}" defer></script>` : '';
  return at < 0 ? null : `${html.slice(0, at)}<script src="${WATCH_PATH}" defer></script>${tourTag}${html.slice(at)}`;
}

// ── The tour (#14350) ───────────────────────────────────────────────────────

export const TOUR_COOKIE = 'intafaced_tour';
const TOUR_ON_PATH = '/__tour/on';
const TOUR_OFF_PATH = '/__tour/off';
const TOUR_SCRIPT_PATH = '/__tour/tour.js';
const TOUR_CODE_PATH = '/__tour/code';
const TOUR_DAYS = 7;

/** Whether this browser turned the tour on. */
const tourOn = (headers) =>
  String(headers.cookie ?? '')
    .split(';')
    .some((p) => p.trim() === `${TOUR_COOKIE}=1`);

/** Where TOUR_ON_PATH sends the viewer: `next` when it is a beta path in its normal form, else the site. */
function tourNext(url) {
  const next = new URL(String(url ?? '/'), 'http://front.invalid').searchParams.get('next');
  if (next && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') && normalPath(next.split(/[?#]/)[0]))
    return PUBLIC_ORIGIN + next;
  return `${SITE_ORIGIN}/`;
}

/**
 * The tour's script for `viewer` (their token is the start of every TEST address it types). Each browser's first tour,
 * and each Start over, takes an address no earlier tour of that viewer used, `tour<time in base36><6 random>` (#14409);
 * Start over also skips every id this browser toured before (`was`), so two in one millisecond never repeat (#14435),
 * so a new browser walks the new tester's journey, never signs in as another browser's account; a browser that already
 * toured by the old counter keeps its `tour<n>`. It fills a field only when
 * it is empty and on screen, once; a select the app pre-chose (the country, the verification level) is set once per
 * form. Codes come from TOUR_CODE_PATH, each one filled once. Its chip sits in a shadow root, out of the app's layout.
 */
export function tourScript(viewer) {
  return `(()=>{'use strict';
const V=${JSON.stringify(String(viewer))},K='intafaced-tour',D='local-test.invalid';
const load=()=>{try{return JSON.parse(localStorage.getItem(K))||{}}catch{return{}}};
const save=()=>{try{localStorage.setItem(K,JSON.stringify(s))}catch{}};
const s=load();
if(!Array.isArray(s.was))s.was=[];
const stamp=()=>{const b=new Uint8Array(6);crypto.getRandomValues(b);const base=Date.now().toString(36)+Array.from(b,(x)=>(x%36).toString(36)).join('');let t=base;for(let k=0;t===s.id||s.was.includes(t);k+=1)t=base+k.toString(36);return t;};
if(typeof s.id!=='string'||!/^[a-z0-9]+$/.test(s.id))s.id=s.n>0?String(s.n):stamp();
if(typeof s.pw!=='string'||s.pw.length<16){const b=new Uint8Array(9);crypto.getRandomValues(b);s.pw='Tour-'+Array.from(b,(x)=>x.toString(16).padStart(2,'0')).join('')+'-Aa1';}
if(!Array.isArray(s.used))s.used=[];
save();
const address=()=>V+'.tour'+s.id+'@'+D;
const shown=(el)=>!!el&&!el.disabled&&el.getClientRects().length>0;
const put=(el,v)=>{const d=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value');d.set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
const fill=(sel,v)=>{for(const el of document.querySelectorAll(sel))if(shown(el)&&el.value==='')put(el,typeof v==='function'?v():v);};
const once=new WeakSet();
const choose=(sel,v)=>{for(const el of document.querySelectorAll(sel)){if(!shown(el)||once.has(el))continue;if(![...el.options].some((o)=>o.value===v))continue;once.add(el);if(el.value!==v)put(el,v);}};
const asking={};
const code=(sel,purpose)=>{const el=[...document.querySelectorAll(sel)].find((e)=>shown(e)&&e.value==='');if(!el||asking[purpose])return;asking[purpose]=true;
fetch('${TOUR_CODE_PATH}?purpose='+purpose,{cache:'no-store',credentials:'same-origin'}).then((r)=>r.ok?r.json():null).then((m)=>{
if(m&&m.code&&!s.used.includes(m.code)&&shown(el)&&el.value===''){s.used=[m.code,...s.used].slice(0,30);save();put(el,m.code);}
}).catch(()=>{}).finally(()=>{asking[purpose]=false;});};
const tick=()=>{
fill('input[name="identifier"]',address);
code('input[name="code"]','signup-code,login-code');
code('input[name="deviceCode"]','new-device-code');
fill('input[name="legalName"]','TEST Tour Person');
fill('input[name="dateOfBirth"]','1990-05-01');
choose('select[name="country"]','DE');
fill('select[name="nationality"]','DE');
for(const no of document.querySelectorAll('input[type="radio"][name="usPerson"][value="no"]')){const group=document.querySelectorAll('input[type="radio"][name="usPerson"]');if(shown(no)&&![...group].some((r)=>r.checked))no.click();}
fill('input[type="password"][name="password"]',s.pw);
choose('[data-testid="verification__request"] select','full');
fill('input[name="kyc-country"]','DE');
};
const chip=()=>{const host=document.createElement('div');host.id='intafaced-tour';const root=host.attachShadow({mode:'open'});
root.innerHTML='<style>:host{all:initial}div{position:fixed;inset-block-end:.75rem;inset-inline-start:.75rem;z-index:2147483647;max-width:min(22rem,calc(100vw - 1.5rem));background:#0c0c0e;color:#f7f7f8;border:1px solid #ff6b00;border-radius:8px;padding:.5rem .75rem;font:12px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.5)}b{color:#ff6b00}code{font:11px ui-monospace,monospace;word-break:break-all;user-select:all}button{font:inherit;margin-block-start:.4rem;margin-inline-end:.4rem;padding:.15rem .6rem;background:#1b1b1f;color:#f7f7f8;border:1px solid #3a3a40;border-radius:4px;cursor:pointer}</style>'
+'<div role="status" aria-label="Tour"><b>Tour on</b> TEST<br>Address <code id="a"></code><br>Password <code id="p"></code><br><button id="again" type="button">Start over</button><button id="off" type="button">Turn off</button></div>';
root.getElementById('a').textContent=address();root.getElementById('p').textContent=s.pw;
root.getElementById('off').onclick=()=>{location.href='${TOUR_OFF_PATH}';};
root.getElementById('again').onclick=()=>{s.was=[s.id,...s.was.filter((w)=>w!==s.id)].slice(0,200);s.id=stamp();save();fetch('/api/identity/trpc/auth.logout',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'{}'}).catch(()=>{}).finally(()=>{location.href='/';});};
document.body.appendChild(host);};
const start=()=>{chip();tick();setInterval(tick,1000);};
if(document.body)start();else addEventListener('DOMContentLoaded',start);
})();
`;
}

const wantsPage = (req) => (req.method === 'GET' || req.method === 'HEAD') && /\btext\/html\b/i.test(String(req.headers.accept ?? ''));

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store', ...extra });
  res.end(body);
}

const sendHold = (req, res, kind) =>
  send(res, 503, 'text/html; charset=utf-8', req.method === 'HEAD' ? '' : holdPage(kind), {
    'retry-after': '30',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    'x-frame-options': 'DENY',
  });

function statusReader(file, cacheMs) {
  let at = 0;
  let last = null;
  return () => {
    if (Date.now() - at < cacheMs) return last;
    at = Date.now();
    try {
      last = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      last = null;
    }
    return last;
  };
}

/** The answers file, or an empty one. */
export function readAnswers(file = ANSWERS_FILE) {
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (doc && typeof doc.viewers === 'object' && doc.viewers !== null) return doc;
  } catch {}
  return { kind: 'intafaced-beta-answers', label: 'TEST beta: each viewer\'s answer to "Would you move your trading here?"', viewers: {} };
}

/** An answer's body as `{ answer, why }`, or null when it names no known answer. */
function answerOf(text) {
  let b;
  try {
    b = JSON.parse(text);
  } catch {
    return null;
  }
  if (!b || typeof b !== 'object' || !MOVE_ANSWERS.includes(b.answer)) return null;
  return {
    answer: b.answer,
    why: String(b.why ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, WHY_MAX),
  };
}

const REVOKED_COPY = 'Your beta invite was removed. Ask the person who invited you if you think this is a mistake.';
const ODD_PATH_COPY = 'refused: the request path is not in its normal form (no "." or ".." segments, no backslashes)';

/** The beacon's body as one event line, or null when it is not a JSON object. */
function beaconEvent(text, viewer) {
  let b;
  try {
    b = JSON.parse(text);
  } catch {
    return null;
  }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
  return {
    msg: FRONT_EVENT.client,
    viewer,
    kind: b.kind === 'rejection' ? 'rejection' : 'error',
    message: blanked(b.message),
    where: roomOf(b.where),
  };
}

/**
 * #13727: a front started by a test that writes into LIVE_DIR marks its planted viewers as testers in the live beta's
 * seen.json, and the round then holds main off the beta for up to a day. Under the test runner a front refuses any
 * file there: the test passes `dir` (its own mkdtemp) instead.
 */
function refuseLiveFilesUnderTest(files) {
  if (!process.env.NODE_TEST_CONTEXT && !process.execArgv.includes('--test')) return;
  const live = path.resolve(LIVE_DIR) + path.sep;
  const hit = Object.entries(files).filter(([, f]) => path.resolve(f).startsWith(live));
  if (hit.length > 0)
    throw new Error(
      `frontApp under node --test would use the live beta's ${hit.map(([k]) => k).join(', ')} in ${LIVE_DIR}: pass dir: fs.mkdtempSync(...) (#13727)`,
    );
}

/**
 * Why a front refuses this request before reading it further, or null: a removed tester, an odd path, a refused call.
 * The app and join fronts both run it, so a tester removed with `beta-host.mjs revoke` (whose Access seat stays) reaches
 * the stack through neither host.
 */
const refusalFrom = (invited) => (req) => {
  const viewer = viewerFromAccess(req.headers);
  if (viewer && Object.hasOwn(invited()?.revoked ?? {}, viewer)) return [403, 'text/plain; charset=utf-8', REVOKED_COPY];
  if (!normalPath(req.url)) return [400, 'text/plain; charset=utf-8', ODD_PATH_COPY];
  if (refusedCall(req.url)) return [400, 'application/json; charset=utf-8', REGISTER_REFUSAL];
  return null;
};

export function frontApp({
  upstream = APP.upstream,
  dir = LIVE_DIR,
  /** The status file beta-host.mjs writes after each step of a round. */
  statusFile = path.join(dir, 'status.json'),
  /** When each viewer's account was last approved or funded (beta-invited.mjs markChanged). */
  changedFile = path.join(dir, 'changed.json'),
  /** The invite list (beta-invited.mjs): its `revoked` tokens are testers removed with `beta-host.mjs revoke` (#12398). */
  invitedFile = path.join(dir, 'invited.json'),
  cacheMs = 1000,
  /** The front's record of failed identity calls and app crashes, one JSON line each (beta-testers.mjs readFrontEvents). */
  eventsFile = path.join(dir, 'front-events.log'),
  /** When the front last saw each viewer on any request (beta-invited.mjs readInvited `seen`); only the front writes it. */
  seenFile = path.join(dir, 'seen.json'),
  answersFile = path.join(dir, 'answers.json'),
  /** The TEST mailbox (beta-host.mjs serveMailbox), which answers the tour's code (TOUR_CODE_PATH). */
  mailUpstream = MAIL.upstream,
} = {}) {
  refuseLiveFilesUnderTest({ statusFile, changedFile, invitedFile, eventsFile, seenFile, answersFile });
  const status = statusReader(statusFile, cacheMs);
  const changes = statusReader(changedFile, cacheMs);
  const invited = statusReader(invitedFile, cacheMs);
  const markSeen = seenRecorder(seenFile);
  const record = eventLogger(eventsFile);
  const beacons = new Map();
  const refusalOf = refusalFrom(invited);
  const server = http.createServer((req, res) => {
    if (!APP_HOSTS.has(req.headers.host ?? '')) return refuse(res, 403, 'forbidden host');
    const refused = refusalOf(req);
    if (refused) {
      req.resume();
      return send(res, ...refused);
    }
    const pathname = String(req.url ?? '').split('?')[0];
    const who = viewerFromAccess(req.headers);
    markSeen(who);
    if (pathname === TOUR_ON_PATH || pathname === TOUR_OFF_PATH) {
      req.resume();
      const on = pathname === TOUR_ON_PATH;
      const cookie = `${TOUR_COOKIE}=${on ? '1' : ''}; Path=/; Max-Age=${on ? TOUR_DAYS * 86400 : 0}; SameSite=Lax; Secure`;
      return send(res, 302, 'text/plain; charset=utf-8', '', {
        location: on ? tourNext(req.url) : `${PUBLIC_ORIGIN}/`,
        'set-cookie': cookie,
      });
    }
    const tour = tourOn(req.headers);
    if (tour && pathname === TOUR_SCRIPT_PATH) {
      if (!who) return void (req.resume(), refuse(res, 403, 'no viewer'));
      return send(res, 200, 'text/javascript; charset=utf-8', tourScript(who));
    }
    if (tour && pathname === TOUR_CODE_PATH) {
      req.resume();
      if (!who) return refuse(res, 403, 'no viewer');
      if (req.method !== 'GET') return refuse(res, 405, 'GET');
      const query = String(req.url ?? '').slice(pathname.length);
      const headers = { host: MAIL.upstreamHost, accept: 'application/json', [VIEWER_HEADER]: who };
      const up = http.request({ host: '127.0.0.1', port: mailUpstream, method: 'GET', path: `/code${query}`, headers }, (ur) => {
        res.writeHead(ur.statusCode ?? 502, { ...responseHeaders(ur), 'cache-control': 'no-store' });
        ur.pipe(res);
      });
      up.on('error', () => (res.headersSent ? res.destroy() : refuse(res, 502, 'mailbox unreachable')));
      return void up.end();
    }
    if (pathname === OWN_CODE_PATH) {
      // #14902: the code the stack mailed to the viewer's own Access email, for the watch script to fill. Only when the
      // address the page asked for (`for`) is exactly that email; any other answers nothing and never reaches the mailbox.
      req.resume();
      if (!who) return refuse(res, 403, 'no viewer');
      if (req.method !== 'GET') return refuse(res, 405, 'GET');
      const own = viewerEmailFromAccess(req.headers);
      const asked = new URL(String(req.url ?? '/'), 'http://front.invalid').searchParams;
      const wanted = String(asked.get('for') ?? '')
        .trim()
        .toLowerCase();
      if (!own || wanted !== own) return send(res, 404, 'application/json; charset=utf-8', '{"code":null}');
      const query = new URLSearchParams({ own: '1', purpose: String(asked.get('purpose') ?? '') });
      const headers = { host: MAIL.upstreamHost, accept: 'application/json', [VIEWER_HEADER]: who, [OWN_EMAIL_HEADER]: own };
      const up = http.request({ host: '127.0.0.1', port: mailUpstream, method: 'GET', path: `/code?${query}`, headers }, (ur) => {
        res.writeHead(ur.statusCode ?? 502, { ...responseHeaders(ur), 'cache-control': 'no-store' });
        ur.pipe(res);
      });
      up.on('error', () => (res.headersSent ? res.destroy() : refuse(res, 502, 'mailbox unreachable')));
      return void up.end();
    }
    if (pathname === BEACON_PATH && req.method === 'POST') {
      if (!who) return refuse(res, 403, 'no viewer');
      const minute = Math.floor(Date.now() / 60_000);
      const count = beacons.get(who)?.minute === minute ? beacons.get(who).count + 1 : 1;
      beacons.set(who, { minute, count });
      if (count > BEACONS_PER_MINUTE) return void (req.resume(), refuse(res, 429, 'too many'));
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size <= BEACON_MAX_BYTES) chunks.push(c);
      });
      return void req.on('end', () => {
        if (size > BEACON_MAX_BYTES) return refuse(res, 413, 'request too large');
        const event = beaconEvent(Buffer.concat(chunks).toString('utf8'), who);
        if (!event) return refuse(res, 400, 'not a report');
        record(event);
        res.writeHead(204, { 'cache-control': 'no-store' });
        res.end();
      });
    }
    if (pathname === ANSWER_PATH) {
      if (!who) return void (req.resume(), refuse(res, 403, 'no viewer'));
      if (req.method === 'GET') {
        const kept = readAnswers(answersFile).viewers[who] ?? { answer: null };
        return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(kept));
      }
      if (req.method !== 'POST') return void (req.resume(), refuse(res, 405, 'GET or POST'));
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size <= BEACON_MAX_BYTES) chunks.push(c);
      });
      return void req.on('end', () => {
        if (size > BEACON_MAX_BYTES) return refuse(res, 413, 'request too large');
        const answer = answerOf(Buffer.concat(chunks).toString('utf8'));
        if (!answer) return refuse(res, 400, 'not an answer');
        const doc = readAnswers(answersFile);
        doc.viewers[who] = { ...answer, at: new Date().toISOString() };
        try {
          writePrivate(answersFile, doc);
        } catch {
          return refuse(res, 500, 'answer not kept');
        }
        send(res, 200, 'application/json; charset=utf-8', JSON.stringify(doc.viewers[who]));
      });
    }
    if (pathname === STATE_PATH) {
      const viewer = who;
      const changed = (viewer && changes()?.tokens?.[viewer]) || null;
      return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ hold: holdOf(status()), changed }));
    }
    if (pathname === WATCH_PATH) return send(res, 200, 'text/javascript; charset=utf-8', WATCH_SCRIPT);
    const page = wantsPage(req);
    const hold = holdOf(status());
    if (page && hold) return sendHold(req, res, hold);
    const calls = addressCallsOf(req.method, req.url);
    const viewer = calls.length > 0 ? who : null;
    const identityCall = who ? identityCallOf(req.url) : null;
    const failed = (status, code) => record({ msg: FRONT_EVENT.identity, viewer: who, call: identityCall, status, code });
    const headers = appRequestHeaders(req.headers, { peer: req.socket.remoteAddress });
    if (page) delete headers['accept-encoding']; // the page comes back plain, so the watch script can be added
    const forward = () => {
      const up = http.request({ host: '127.0.0.1', port: upstream, method: req.method, path: req.url, headers }, (ur) => {
        const out = responseHeaders(ur);
        const html =
          page &&
          ur.statusCode === 200 &&
          /^text\/html\b/i.test(String(ur.headers['content-type'] ?? '')) &&
          !ur.headers['content-encoding'];
        if (identityCall && (ur.statusCode ?? 502) >= 400) {
          // A failed identity call, signed in or out: its typed code, read from the reply as it passes, is recorded.
          const seenBytes = [];
          let size = 0;
          ur.on('data', (c) => {
            size += c.length;
            if (size <= ADDRESS_CALL_MAX_BYTES) seenBytes.push(c);
          });
          ur.on('end', () =>
            failed(ur.statusCode, size <= ADDRESS_CALL_MAX_BYTES ? errorCodeOf(Buffer.concat(seenBytes).toString('utf8')) : null),
          );
        }
        if (!html) {
          res.writeHead(ur.statusCode ?? 502, out);
          return void ur.pipe(res);
        }
        const chunks = [];
        ur.on('data', (c) => chunks.push(c));
        ur.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const body = Buffer.from(withWatch(text, tour && Boolean(who)) ?? text, 'utf8');
          if (req.method !== 'HEAD') out['content-length'] = String(body.length);
          res.writeHead(200, out);
          res.end(req.method === 'HEAD' ? undefined : body);
        });
      });
      up.on('error', () => {
        if (identityCall) failed(502, 'beta.app_unreachable');
        if (res.headersSent) return res.destroy();
        return page ? sendHold(req, res, 'closed') : refuse(res, 502, 'beta app unreachable');
      });
      return up;
    };
    if (!viewer) return void req.pipe(forward());
    // A viewer's address-taking call: read the body whole, check its addresses, then send it on unchanged or refuse it.
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size <= ADDRESS_CALL_MAX_BYTES) chunks.push(c);
    });
    req.on('end', () => {
      if (size > ADDRESS_CALL_MAX_BYTES) {
        failed(413, 'beta.request_too_large');
        return refuse(res, 413, 'request too large');
      }
      const body = Buffer.concat(chunks);
      const refusal = addressRefusal(calls, body.toString('utf8'), viewer, viewerEmailFromAccess(req.headers));
      if (!refusal) return void forward().end(body);
      failed(400, errorCodeOf(refusal));
      send(res, 400, 'application/json; charset=utf-8', refusal);
    });
  });
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    if (!APP_HOSTS.has(req.headers.host ?? ''))
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    if (refusalOf(req)) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    const upSocket = net.connect(upstream, '127.0.0.1', () => {
      const headers = appRequestHeaders(req.headers, { upgrade: true, peer: req.socket.remoteAddress });
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (const [k, v] of Object.entries(headers)) for (const one of [].concat(v)) lines.push(`${k}: ${one}`);
      upSocket.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) upSocket.write(head);
      // The stack's handshake answer and the frames after it pass through byte for byte.
      upSocket.pipe(socket).pipe(upSocket);
    });
    upSocket.on('error', () => socket.destroy());
    socket.on('close', () => upSocket.destroy());
  });
  return server;
}

const LOOPBACK_ORIGIN_RE = /http:\/\/(?:localhost|127\.0\.0\.1):6210/g;

export function frontMail({ upstream = MAIL.upstream } = {}) {
  return http.createServer((req, res) => {
    if (!MAIL_HOSTS.has(req.headers.host ?? '')) return refuse(res, 403, 'forbidden host');
    const viewer = viewerFromAccess(req.headers);
    if (!viewer) return refuse(res, 403, 'sign in through the beta login first');
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) {
      const lk = k.toLowerCase();
      if (HOP.has(lk) || lk === 'cf-access-jwt-assertion' || lk === 'accept-encoding' || lk === VIEWER_HEADER || lk === OWN_EMAIL_HEADER)
        continue;
      headers[lk] = v;
    }
    headers.host = MAIL.upstreamHost;
    headers[VIEWER_HEADER] = viewer;
    if (headers.cookie !== undefined) {
      const c = withoutAccessCookie(headers.cookie);
      if (c) headers.cookie = c;
      else delete headers.cookie;
    }
    const up = http.request({ host: '127.0.0.1', port: upstream, method: req.method, path: req.url, headers }, (ur) => {
      const out = responseHeaders(ur);
      const html = /^text\/html\b/i.test(String(ur.headers['content-type'] ?? '')) && !ur.headers['content-encoding'];
      if (!html) {
        res.writeHead(ur.statusCode ?? 502, out);
        return void ur.pipe(res);
      }
      const chunks = [];
      ur.on('data', (c) => chunks.push(c));
      ur.on('end', () => {
        const body = Buffer.from(Buffer.concat(chunks).toString('utf8').replace(LOOPBACK_ORIGIN_RE, PUBLIC_ORIGIN), 'utf8');
        out['content-length'] = String(body.length);
        res.writeHead(ur.statusCode ?? 502, out);
        res.end(req.method === 'HEAD' ? undefined : body);
      });
    });
    up.on('error', () => (res.headersSent ? res.destroy() : refuse(res, 502, 'mailbox unreachable')));
    req.pipe(up);
  });
}

/**
 * The join host's front: the stack's invitation site at JOIN_PUBLIC_ORIGIN, with the same request rewrites as the app
 * (Host, an Origin and Referer of exactly the public origin, the Access token dropped, the caller's own address).
 */
export function frontJoin({
  upstream = JOIN.upstream,
  dir = LIVE_DIR,
  /** The invite list: a removed tester is refused here as on the app (refusalFrom). */
  invitedFile = path.join(dir, 'invited.json'),
  cacheMs = 1000,
} = {}) {
  refuseLiveFilesUnderTest({ invitedFile });
  const refusalOf = refusalFrom(statusReader(invitedFile, cacheMs));
  return http.createServer((req, res) => {
    if (!JOIN_HOSTS.has(req.headers.host ?? '')) return refuse(res, 403, 'forbidden host');
    const refused = refusalOf(req);
    if (refused) {
      req.resume();
      return send(res, ...refused);
    }
    const headers = appRequestHeaders(req.headers, { peer: req.socket.remoteAddress, site: JOIN, publicOrigin: JOIN_PUBLIC_ORIGIN });
    const up = http.request({ host: '127.0.0.1', port: upstream, method: req.method, path: req.url, headers }, (ur) => {
      res.writeHead(ur.statusCode ?? 502, responseHeaders(ur, JOIN_LOOPBACK_ORIGINS, JOIN_PUBLIC_ORIGIN));
      ur.pipe(res);
    });
    up.on('error', () => (res.headersSent ? res.destroy() : refuse(res, 502, 'the join site is not up')));
    req.pipe(up);
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const app = frontApp();
  const mail = frontMail();
  const join = frontJoin();
  for (const [s, name] of [
    [app, 'app'],
    [mail, 'mailbox'],
    [join, 'join'],
  ]) {
    s.on('error', (err) => {
      console.error(`front ${name}: ${err.message}`);
      process.exit(1);
    });
  }
  app.listen(APP.listen, '127.0.0.1', () => console.error(`front: app on 127.0.0.1:${APP.listen} -> ${APP.upstream}`));
  mail.listen(MAIL.listen, '127.0.0.1', () => console.error(`front: mailbox on 127.0.0.1:${MAIL.listen} -> ${MAIL.upstream}`));
  join.listen(JOIN.listen, '127.0.0.1', () => console.error(`front: join on 127.0.0.1:${JOIN.listen} -> ${JOIN.upstream}`));
}
