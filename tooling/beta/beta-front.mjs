#!/usr/bin/env node
/**
 * The beta's public front: what the Cloudflare Tunnel reaches, behind Cloudflare Access.
 * No dependencies.
 *
 *   127.0.0.1:6211 -> 127.0.0.1:6210  the Customer app, served to https://beta.intafaced.com
 *   127.0.0.1:6291 -> 127.0.0.1:6290  the TEST mailbox, served to https://beta-mail.intafaced.com
 *   127.0.0.1:6221 -> 127.0.0.1:6220  the invitation site (the join host), served to https://join.intafaced.com
 *   and the pages of beta-rooms-list.mjs, each under its own name, for the same guests
 *   127.0.0.1:6215 -> this front      an entrance without the outer login, switched off (beta-door.mjs)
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
 * While the beta switches to a new version (`pause` is there), this front holds what the app asks, for seconds, and sends it
 * once the new version answers: nothing is lost, and nothing is sent twice, because nothing held was ever sent. Whoever hangs up
 * meanwhile is forgotten, and a call that would wait longer than the app does is answered with "not sent" and never sent (#17295). When the switch fails (beta-host.mjs writes `updating` to its status file) or the beta is
 * down, a page load gets a short "updating" page instead of the app, and an open app tab, which
 * reads /__beta/state every 15 s through a script this front adds to the app's page, reloads onto it (#10299). While it is
 * only updating, a tab where something is filled in or a sheet is open stays as it is, or an unsent order was gone. The same
 * read names when the viewer's account was last approved or funded (`changed`), and the tab reloads once when that
 * moves and edited fields have left the page, so a tester sees their new level and TEST funds with no sign-out (#11217).
 *
 * What a tester's trouble leaves behind (#12399), all on this machine, private: every identity call that answers 400 or
 * more, signed out included (the edge's own line names only a signed-in account), and the front's own refusals, is one
 * line in front-events.log by viewer, call name and typed code, never an address or a body; the same script sends each
 * uncaught error and rejected promise of the app's own code to BEACON_PATH, logged there by viewer with its words (any
 * address in them blanked) and the room it happened in. beta-testers.mjs reads that file and beta-reports.mjs files
 * what has to be repaired, in the private repository.
 *
 * What people ask the app's search and it can't answer leaves one more file, asked.log, by ASKED_PATH: the words alone, no
 * amount, address or name in them (the page takes those out, and so does this front), and not whose they were.
 * beta-asked.mjs prints them as a list.
 *
 * What people tell us: the app's top bar has a Feedback button on every page a person opens (beta-tell-page.js, by TELL_SCRIPT_PATH), and what they type, say or add goes to
 * TELL_PATH and lies in a quiet inbox on this machine (beta-tell.mjs). "Weird: …" in Search ends in the same place. Nothing starts by itself.
 *
 * The tour (#14350): a viewer who only wants to click through the beta turns it on for their own browser with
 * TOUR_ON_PATH (a first-party cookie, TOUR_COOKIE) and off with TOUR_OFF_PATH. With it on, the app's page also gets
 * TOUR_SCRIPT_PATH, which types into empty, visible fields what a tester would: one of the viewer's own TEST addresses,
 * the About you answers, a generated password, the Full verification request, and each mailed code, read from
 * TOUR_CODE_PATH: the mailbox's own `/code` (beta-host.mjs tourCode), so it answers only the viewer's own newest code,
 * behind every gate the mailbox page has. It presses nothing; every check runs as it does for anyone. Without the
 * cookie the front serves exactly what it did before, and the cookie never reaches the stack.
 *
 * A change before it is merged (beta-try.mjs; project-state decision PR #5549): whoever opens `/?try=<name>` gets that build of the screens on this same
 * address, so with their own sign-in and the beta's services, for two days. Nothing on the screen says so: the name stays in the page's address, and
 * on <html data-try>. The address alone decides, so the beta's own address always opens the beta, also beside or after a preview. The cookie
 * (TRY_COOKIE) only opens the preview's files, and speaks for a browser that doesn't say where a page was opened from, as our testers' own.
 * Its files go out under the headers the beta gives its own, which keep the page from any real exchange, and what fails in it is never logged as
 * a fault of the beta.
 *
 * The one click (project-state decision PR #5549, point 6): when the app asks `auth.outerLogin`, the front checks the
 * Access token's own signature, audience and end (outerLoginReader) and answers for the visitor with a ticket svc-identity
 * takes as their sign-in. The same check stands where a request comes in (`onlyProven`): an unproven token is taken out there. A token
 * that doesn't pass, a service token or a browser that asked for the full way (FULL_WAY_PATH) gets the ordinary sign-in.
 */
import fs from 'node:fs';
import http from 'node:http';
import { createHash, createHmac, createPublicKey, verify } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { brotliDecompressSync, createGzip, gunzipSync } from 'node:zlib';
import { voiceSecurityHeaders } from '../../apps/customer/deployment/render-security-headers.mjs';
import { outerLoginKey } from '../scripts/short-way-in.mjs';
import { createDoor, DOOR_LISTEN, doorClaims, isGuest } from './beta-door.mjs';
import { FILM_PATH, filmFile, sendFilm } from './beta-film.mjs';
import { AGAIN_MS, feltEvent, feltFile, withoutLogins } from './beta-felt.mjs';
import { REWIND_INGEST_PATH, REWIND_PROBE_PATH, REWIND_PROBE_SCRIPT, withRewindProbe } from './beta-rewind-probe.mjs';
import { actorHash, classifyHttpPath } from './beta-rewind-scrub.mjs';
import { isRewindAllowed, loadOrCreateSalt, rewindOptedIn } from './beta-rewind-store.mjs';
import { createRewindWorker } from './beta-rewind-worker.mjs';
import { ROOMS } from './beta-rooms-list.mjs';
import { startWork, TELL_PATH, TELL_SCRIPT, TELL_SCRIPT_PATH, tellDoor } from './beta-tell.mjs';

export const PUBLIC_ORIGIN = 'https://beta.intafaced.com';
const MAIL_PUBLIC_HOST = 'beta-mail.intafaced.com';
export const MAILBOX_URL = `https://${MAIL_PUBLIC_HOST}/`;
const APP = { listen: 6211, upstream: 6210, upstreamHost: 'localhost:6210', upstreamOrigin: 'http://localhost:6210' };
const MAIL = { listen: 6291, upstream: 6290, upstreamHost: 'localhost:6290' };
const SITE_ORIGIN = 'https://intafaced.com';
const LOOPBACK_ORIGINS = ['http://localhost:6210', 'http://127.0.0.1:6210'];
export const JOIN_PUBLIC_ORIGIN = 'https://join.intafaced.com';
const JOIN = { listen: 6221, upstream: 6220, upstreamHost: 'localhost:6220', upstreamOrigin: 'http://localhost:6220' };
const JOIN_LOOPBACK_ORIGINS = ['http://localhost:6220', 'http://127.0.0.1:6220'];
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade']);

const servedHosts = (publicHost, port) => new Set([publicHost, `localhost:${port}`, `127.0.0.1:${port}`]);
const APP_PUBLIC_HOST = new URL(PUBLIC_ORIGIN).host;
const APP_HOSTS = servedHosts(APP_PUBLIC_HOST, APP.listen);
const MAIL_HOSTS = servedHosts(MAIL_PUBLIC_HOST, MAIL.listen);
const JOIN_HOSTS = servedHosts(new URL(JOIN_PUBLIC_ORIGIN).host, JOIN.listen);

export const VIEWER_HEADER = 'x-beta-viewer';
export const OWN_EMAIL_HEADER = 'x-beta-viewer-email';

export function viewerToken(email) {
  const e = String(email ?? '')
    .trim()
    .toLowerCase();
  if (!e.includes('@')) return null;
  const readable = e.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${readable}-${createHash('sha256').update(e).digest('hex').slice(0, 10)}`;
}

const SERVICE_VIEWER = `zenyoda-service-walk-${createHash('sha256').update('beta-front service token').digest('hex').slice(0, 10)}`;

export function viewerFromAccess(headers) {
  const claims = accessClaims(headers);
  if (claims?.email) return viewerToken(claims.email);
  return typeof claims?.common_name === 'string' && claims.common_name.trim() ? SERVICE_VIEWER : null;
}

const viewerEmailFromAccess = (headers) => personIn(accessClaims(headers));

function accessToken(headers) {
  const fromCookie = /(?:^|;\s*)CF_Authorization=([^;]+)/i.exec(String(headers.cookie ?? ''))?.[1];
  return String(headers['cf-access-jwt-assertion'] ?? fromCookie ?? '');
}

/** What the token says about itself. Its signature is checked where a request comes in (`onlyProven`), not here. */
function accessClaims(headers) {
  const payload = accessToken(headers).split('.')[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return claims && typeof claims === 'object' ? claims : null;
  } catch {
    return null;
  }
}

/** The Access application in front of `host`, as cloudflared's own settings name it. Null: this machine has none. */
export function accessAppOf(text, host = APP_PUBLIC_HOST) {
  for (const rule of String(text)
    .split(/^\s*-\s+hostname:\s*/m)
    .slice(1)) {
    const team = /^\s*teamName:\s*["']?([a-z0-9-]+)["']?\s*$/m.exec(rule)?.[1];
    const audiences = /^\s*audTag:(.*(?:\n\s*-\s.*)*)/m.exec(rule)?.[1]?.match(/[0-9a-f]{64}/g);
    if (rule.split(/\s/)[0] === host && team && audiences) return { issuer: `https://${team}.cloudflareaccess.com`, audiences };
  }
  return null;
}

const CERTS_KEPT_MS = 60 * 60_000;
const CERTS_AGAIN_MS = 60_000;
/** The login's keys change every few weeks. While its own page doesn't answer, the ones read today still tell who somebody is. */
const CERTS_HELD_MS = 24 * 60 * 60_000;
const CERTS_RETRY_MS = 5000;
const CLOCK_SLACK_S = 60;

async function fetchCerts(issuer) {
  const res = await fetch(`${issuer}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!res.ok) throw new Error(`the outer login's keys answered ${res.status}`);
  return (await res.json()).keys;
}

/** What a token says, proven: signed by the login's published key, made for this app, not over. Null for anything else, unread keys too. */
function provenClaims({ app, certs = fetchCerts, now = () => Date.now() }) {
  let kept = { at: 0, keys: new Map() };
  let asking = null;
  let tried = -Infinity;
  const ask = () =>
    (asking ??= certs(app().issuer)
      .then((keys) => {
        const rsa = keys.filter((key) => key.kty === 'RSA' && typeof key.kid === 'string');
        kept = { at: now(), keys: new Map(rsa.map((key) => [key.kid, createPublicKey({ key, format: 'jwk' })])) };
      })
      .catch((error) => console.error(`front: the outer login's keys couldn't be read: ${error?.message}`))
      .finally(() => (asking = null)));
  const held = (kid) => (now() - kept.at < CERTS_HELD_MS ? kept.keys.get(kid) : undefined);
  const keyOf = async (kid) => {
    const age = now() - kept.at;
    if (age > CERTS_KEPT_MS || (!kept.keys.has(kid) && age > CERTS_AGAIN_MS)) {
      if (!asking && now() - tried >= CERTS_RETRY_MS) tried = now();
      else if (!asking) return held(kid);
      await ask();
    }
    return held(kid);
  };
  return async (headers) => {
    const [head, body, signature, more] = accessToken(headers).split('.');
    if (!head || !body || !signature || more !== undefined || !app()) return null;
    try {
      const { alg, kid } = JSON.parse(Buffer.from(head, 'base64url').toString('utf8'));
      const key = alg === 'RS256' && typeof kid === 'string' ? await keyOf(kid) : undefined;
      if (!key || !verify('RSA-SHA256', Buffer.from(`${head}.${body}`), key, Buffer.from(signature, 'base64url'))) return null;
      const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      const at = now() / 1000;
      const ours = claims.iss === app().issuer && [].concat(claims.aud).some((one) => app().audiences.includes(one));
      const inTime = Number.isFinite(claims.exp) && claims.exp > at && !(claims.nbf > at + CLOCK_SLACK_S);
      return ours && inTime ? claims : null;
    } catch {
      return null;
    }
  };
}

/**
 * Takes a login that nobody signed out of a request, before anything reads who it is from. What is left in it is proven, so the readers above
 * may take it at its word. It hangs on nothing the tunnel does or leaves out.
 */
async function onlyProven(claimsOf, req) {
  if (!accessToken(req.headers) || (await claimsOf(req.headers))) return;
  delete req.headers['cf-access-jwt-assertion'];
  if (req.headers.cookie === undefined) return;
  const rest = String(req.headers.cookie)
    .split(';')
    .filter((one) => !/^\s*CF_Authorization=/i.test(one));
  if (rest.length > 0) req.headers.cookie = rest.join(';');
  else delete req.headers.cookie;
}

const personIn = (claims) => (typeof claims?.email === 'string' && viewerToken(claims.email) ? claims.email.trim().toLowerCase() : null);

/** The address that passed the outer login, proven. Null for anything else, a login whose keys can't be read among it. */
export function outerLoginReader(login) {
  const claimsOf = provenClaims(login);
  return async (headers) => personIn(await claimsOf(headers));
}

const OUTER_LOGIN_CALL = 'auth.outerLogin';
/** A new address behind the same login: the front adds the ticket, and nothing about the person is asked. */
const SHORT_SIGN_UP_CALL = 'auth.signUpShort';
const TICKET_SECONDS = 30;

/** What svc-identity's outer-login.ts reads. */
export function outerLoginTicket(key, email, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ email, exp: Math.floor(now / 1000) + TICKET_SECONDS })).toString('base64url');
  return `${body}.${createHmac('sha256', key).update(`outer-login:${body}`).digest('base64url')}`;
}

const TEST_DOMAIN = 'local-test.invalid';
const IDENTITY_TRPC = '/api/identity/trpc/';
export const ADDRESS_CALLS = Object.freeze({
  'auth.signUpFinish': 'sign-up',
  [SHORT_SIGN_UP_CALL]: 'sign-up',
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
export const REFUSED_CALLS = Object.freeze(['auth.register']);
const REGISTER_REFUSAL = JSON.stringify({
  error: {
    message: `On the beta, sign up on the sign-up page: its code arrives in your mailbox, ${MAILBOX_URL}`,
    code: -32600,
    data: { code: 'beta.register_refused', httpStatus: 400 },
  },
});

function normalPath(url) {
  const raw = String(url ?? '').split(/[?#]/)[0];
  if (!raw.startsWith('/')) return false;
  try {
    return new URL(raw, 'http://front.invalid').pathname === raw;
  } catch {
    return false;
  }
}

export const ADDRESS_FIELDS = Object.freeze(['email', 'newEmail', 'identifier']);
const ADDRESS_CALL_MAX_BYTES = 16 * 1024;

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

function addressCallsOf(method, url) {
  if (method !== 'POST') return [];
  return identityCallsOf(url).filter((name) => name === 'unreadable' || Object.hasOwn(ADDRESS_CALLS, name));
}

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

const refusedCall = (url) => identityCallsOf(url).some((name) => REFUSED_CALLS.includes(name));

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

const OWN_FIRST = 'your beta login email. The app fills in the code automatically.';
const mailboxHelp = (token) =>
  `For ${token}.1@${TEST_DOMAIN} or another alias, check ${MAILBOX_URL} for codes and links. Other addresses won’t work.`;
const REFUSAL_COPY = {
  'sign-up': (token) => `Sign up with ${OWN_FIRST} ${mailboxHelp(token)}`,
  code: (token) => `Sign in or sign up with ${OWN_FIRST} ${mailboxHelp(token)}`,
  'sign-in': (token) => `Sign in with your handle or your beta login email. ${mailboxHelp(token)}`,
  other: (token) => `Use your beta login email. ${mailboxHelp(token)}`,
};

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
    .filter(
      (p) => p && !/^CF_Authorization=/i.test(p) && ![TOUR_COOKIE, TRY_COOKIE, FULL_WAY_COOKIE].some((own) => p.startsWith(`${own}=`)),
    );
  return kept.length ? kept.join('; ') : null;
}

const FORWARDING = new Set(['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-port', 'x-real-ip', 'forwarded']);

function callerAddress(headers, peer) {
  const cf = String(headers['cf-connecting-ip'] ?? '').trim();
  if (net.isIP(cf)) return cf;
  return peer && net.isIP(peer) ? peer : null;
}

export function appRequestHeaders(headers, { upgrade = false, peer = null, site = APP, publicOrigin = PUBLIC_ORIGIN } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    const lk = k.toLowerCase();
    if (!upgrade && HOP.has(lk)) continue;
    if (lk === 'cf-access-jwt-assertion') continue;
    if (lk === 'x-beta-rid') continue;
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

function publicLocation(location, loopbacks = LOOPBACK_ORIGINS, publicOrigin = PUBLIC_ORIGIN) {
  for (const o of loopbacks) {
    if (location === o || location.startsWith(`${o}/`)) return publicOrigin + location.slice(o.length);
  }
  return location;
}

function withSecureCookie(line) {
  if (typeof line !== 'string' || !line.trim()) return line;
  const attrs = line.split(';').slice(1);
  if (attrs.some((attr) => attr.trim().toLowerCase() === 'secure')) return line;
  return `${line}; Secure`;
}

function publicSetCookie(value) {
  return Array.isArray(value) ? value.map(withSecureCookie) : withSecureCookie(value);
}

function responseHeaders(ur, loopbacks = LOOPBACK_ORIGINS, publicOrigin = PUBLIC_ORIGIN, { secureCookies = false } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(ur.headers)) {
    if (HOP.has(k)) continue;
    out[k] =
      k === 'location' && typeof v === 'string'
        ? publicLocation(v, loopbacks, publicOrigin)
        : k === 'set-cookie' && secureCookies
          ? publicSetCookie(v)
          : v;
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

const LIVE_DIR = path.join(os.homedir(), '.intafaced', 'beta');
const STATE_PATH = '/__beta/state';
export const OWN_CODE_PATH = '/__beta/code';
const WATCH_PATH = '/__beta/watch.js';
export const BEACON_PATH = '/__beta/error';
export const ASKED_PATH = '/__beta/asked';
/** One sentence somebody has to tell us, from the app's search. It lands in the quiet inbox, as what they say behind the Feedback button does: beta-tell.mjs. */
export const FELT_PATH = '/__beta/felt';
const FELT_PER_MINUTE = 10;
const ANSWER_PATH = '/__beta/answer';
const ANSWERS_FILE = path.join(LIVE_DIR, 'answers.json');
export const MOVE_ANSWERS = Object.freeze(['yes', 'not-yet', 'no']);
const WHY_MAX = 1000;
export const FRONT_EVENT = Object.freeze({ identity: 'front.identity_failure', client: 'front.client_error' });
const EVENTS_MAX_BYTES = 5 * 1024 * 1024;
const BEACON_MAX_BYTES = 4 * 1024;
const BEACONS_PER_MINUTE = 20;
const WORDS_MAX = 300;

function writePrivate(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function eventLogger(file) {
  return (event) => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > EVENTS_MAX_BYTES) fs.renameSync(file, `${file}.1`);
      fs.appendFileSync(file, `${JSON.stringify({ time: Date.now(), ...event })}\n`, { mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  };
}

const blanked = (text) =>
  String(text ?? '')
    .replace(/[^\s@<>"'`]+@[^\s@<>"'`]+/g, '<address>')
    .replace(/(?=[A-Za-z+/_=-]*\d)[A-Za-z0-9+/_=-]{16,}/g, '<secret>')
    .replace(/\d{6,}/g, '<code>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, WORDS_MAX);

const ASKED_MAX = 120;
/** One request the search couldn't answer. The page already took out who, where to and how much; what still looks like it goes here. Null: nothing is left. */
export function askedEvent(text) {
  let words;
  try {
    words = JSON.parse(text)?.words;
  } catch {
    return null;
  }
  if (typeof words !== 'string' || words.length > 4 * ASKED_MAX) return null;
  const said = withoutLogins(words)
    .toLowerCase()
    .replace(/https?:\S+|\S*@\S*|\b0x[0-9a-f]+/g, '(address)')
    .replace(/[\p{L}\p{N}]{18,}/gu, '(address)')
    .replace(/[$€£¥]?\d[\d.,:/-]*/g, '#')
    .replace(/[^\p{L}#()%'’?+ -]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Twelve words can be the ones that open a wallet, and no request is that long.
  if (said.split(/[ +'’-]+/).length > 11 || !/\p{L}{2}/u.test(said.replace(/\((?:name|address)\)/g, ''))) return null;
  return { words: said.slice(0, ASKED_MAX) };
}

const roomOf = (where) =>
  `/${
    String(where ?? '')
      .split(/[?#]/)[0]
      .split('/')
      .filter(Boolean)[0] ?? ''
  }`;

function errorCodeOfItem(one) {
  const data = one?.error?.data ?? one?.error?.json?.data;
  return (
    [data?.cause?.code, data?.intafacedCode, data?.appCode, data?.code, one?.code].find(
      (c) => typeof c === 'string' && /^[\w.-]{1,80}$/.test(c),
    ) ?? null
  );
}

function errorCodeOf(text) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  for (const one of [].concat(body)) {
    const code = errorCodeOfItem(one);
    if (code) return code;
  }
  return null;
}

function decodeResponseText(buf, encoding, maxOutputLength) {
  const kind = String(encoding ?? '')
    .trim()
    .toLowerCase();
  try {
    if (kind === 'br') return brotliDecompressSync(buf, { maxOutputLength }).toString('utf8');
    if (kind === 'gzip') return gunzipSync(buf, { maxOutputLength }).toString('utf8');
    if (kind === '' || kind === 'identity') return buf.toString('utf8');
  } catch {
    return '';
  }
  return '';
}

function batchFailuresOf(url, statusCode, text) {
  const procs = identityCallsOf(url);
  if (procs.length <= 1) return null;
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(body) || body.length !== procs.length) return null;
  const failures = [];
  for (let i = 0; i < procs.length; i += 1) {
    const item = body[i];
    if (!item || typeof item !== 'object' || !('error' in item)) continue;
    const data = item.error?.data ?? item.error?.json?.data;
    const itemStatus =
      typeof data?.httpStatus === 'number' && data.httpStatus >= 400 && data.httpStatus <= 599
        ? data.httpStatus
        : statusCode >= 400
          ? statusCode
          : 500;
    if (itemStatus >= 400) failures.push({ call: procs[i].slice(0, 200), status: itemStatus, code: errorCodeOfItem(item) });
  }
  return failures;
}

function identityCallOf(url) {
  const [pathname] = String(url ?? '').split('?');
  if (!pathname.startsWith(IDENTITY_TRPC)) return null;
  try {
    return decodeURIComponent(pathname.slice(IDENTITY_TRPC.length)).slice(0, 200);
  } catch {
    return 'unreadable';
  }
}

export function holdOf(status) {
  const state = status?.state;
  if (state === 'updating') return 'updating';
  if (state === 'down' || state === 'refused' || state === 'blocked') return 'closed';
  return null;
}

/** The version the beta is held on while main goes on (`beta-host.mjs hold`). */
const heldOn = (status) => (status?.held?.pinned ? { heldOn: status.held.sha } : {});

const HOLD_RECHECK_S = 20;

const HOLD_COPY = {
  updating: { title: 'Updating the beta', line: 'A newer build is going live. This page comes back by itself.', icon: 'refresh' },
  closed: { title: 'The beta is resting', line: 'The beta is not answering right now. This page comes back by itself.', icon: 'alert' },
};

const HOLD_ICONS = {
  refresh: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4',
  alert: 'M12 3.2a8.8 8.8 0 1 1 0 17.6 8.8 8.8 0 0 1 0-17.6zM12 7.5v5.5M12 16v.5',
  pulse: 'M3 12h4l2.2-5.5 4.6 11 2.2-5.5h5',
  help: 'M12 3.2a8.8 8.8 0 1 1 0 17.6 8.8 8.8 0 0 1 0-17.6zM9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6M12 17v.01',
  chev: 'm9.5 6 6 6-6 6',
};
const icon = (name, cls = 'ic') =>
  `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${HOLD_ICONS[name]}"/></svg>`;

const LOCKUP = (() => {
  try {
    const svg = fs.readFileSync(new URL('../../apps/customer/public/brand/lockup-topbar.svg', import.meta.url), 'utf8');
    return svg
      .replace(/<\?xml[^>]*>\s*/, '')
      .replace(/<title>[^<]*<\/title>/, '')
      .replace('<svg ', '<svg class="lockup" aria-hidden="true" focusable="false" ')
      .replace(/ width="[^"]*" height="[^"]*"/, '');
  } catch {
    return '';
  }
})();

const MANROPE = new URL(
  '../../packages/ui/node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2',
  import.meta.url,
);
let holdFace = '';
function manropeOnceInstalled() {
  if (holdFace) return holdFace;
  try {
    const woff2 = fs.readFileSync(MANROPE).toString('base64');
    holdFace = `@font-face{font-family:'Manrope Variable';font-weight:200 800;src:url(data:font/woff2;base64,${woff2}) format('woff2')}`;
  } catch {}
  return holdFace;
}

const instant = (text) => {
  const at = typeof text === 'string' ? Date.parse(text) : NaN;
  return Number.isFinite(at) ? new Date(at) : null;
};
const hhmm = (at) => `${String(at.getUTCHours()).padStart(2, '0')}:${String(at.getUTCMinutes()).padStart(2, '0')} UTC`;

function usuallyTakes(took) {
  if (!Number.isFinite(took) || took <= 0) return null;
  const minutes = Math.round(took / 60);
  return minutes <= 1 ? 'About a minute' : `About ${minutes} minutes`;
}

function holdSteps(status) {
  const live = status?.phase === 'going-live';
  return [
    { name: 'Built', step: live ? 'done' : 'now' },
    { name: 'Going live', step: live ? 'now' : 'todo' },
    { name: 'Back', step: 'todo' },
  ];
}

const HOLD_SCRIPT =
  "(()=>{const n=document.querySelector('[data-count]');if(n){let s=Number(n.textContent);const t=setInterval(()=>{s=Math.max(0,s-1);n.textContent=String(s);if(s===0){clearInterval(t);location.reload()}},1000)}" +
  "for(const el of document.querySelectorAll('time[data-local]')){try{el.textContent=new Date(el.dateTime).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZoneName:'short'})}catch{}}})();";
const HOLD_SCRIPT_HASH = `sha256-${createHash('sha256').update(HOLD_SCRIPT).digest('base64')}`;

const HOLD_STYLE = `:root{color-scheme:dark;--page:#07080a;--panel:#101114;--raised:#1c1e22;--line:#24262a;--text-1:#f6f7f8;--text-2:#c3c6cb;--text-3:#a2a7b0;--warn:#f4c477;--key:#e4e7eb;
--rim:color-mix(in srgb,var(--text-1) 6%,transparent);--rim-hi:color-mix(in srgb,var(--text-1) 10%,transparent);--edge:color-mix(in srgb,var(--text-1) 3.5%,transparent);--shade:color-mix(in srgb,black 55%,transparent);--shade-2:color-mix(in srgb,black 80%,transparent);
--line-2:#383b41;--ease:cubic-bezier(0.2,0.8,0.2,1);--font:'Manrope Variable',Manrope,ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif}
*{box-sizing:border-box}html{background:var(--page)}body{margin:0;min-block-size:100vh;color:var(--text-1);font:400 15px/20px var(--font);font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;
background:radial-gradient(120% 280px at 50% 0,color-mix(in srgb,var(--key) 9%,var(--page)),transparent) no-repeat var(--page)}
.brand{display:flex;justify-content:center;padding:24px 16px 8px;color:var(--text-1)}.lockup{block-size:16px;inline-size:auto}
main{display:grid;padding:0 16px 48px}
.panel{inline-size:100%;max-inline-size:684px;margin-inline:auto;background:var(--panel);border-radius:12px;overflow:hidden;
box-shadow:inset 0 1px 0 var(--rim),0 0 0 1px var(--edge),0 1px 2px var(--shade),0 12px 28px -18px var(--shade-2)}
.card{display:grid;justify-items:center;gap:8px;text-align:center;padding:32px 16px 24px}
.mark{display:grid;place-items:center;inline-size:56px;block-size:56px;border-radius:999px;margin-block-end:8px;background:var(--raised);box-shadow:inset 0 1px 0 var(--rim-hi),0 1px 2px var(--shade)}
.ic{inline-size:20px;block-size:20px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;flex:none}.ic.s{inline-size:16px;block-size:16px}
h1{margin:0;font-size:24px;line-height:30px;font-weight:400;max-inline-size:22ch}
.line{margin:0;color:var(--text-2);max-inline-size:34ch}
.track{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;inline-size:100%;max-inline-size:320px;margin:12px 0 0;padding:0;list-style:none;text-align:start}
.track li{display:grid;gap:6px;font-size:13px;line-height:18px;font-weight:400;color:var(--text-2)}
.track li::before{content:'';block-size:4px;border-radius:999px;background:var(--line-2)}
.track .done::before{background:var(--text-1)}
.track .now::before{background:linear-gradient(90deg,var(--text-1) 0 40%,var(--line-2) 40%) 100% 0/250% 100%;animation:fill 2.4s var(--ease) infinite}
.track .done,.track .now{color:var(--text-1)}@keyframes fill{to{background-position:0 0}}
.live{display:inline-flex;align-items:center;gap:6px;margin-block-start:12px;font-size:13px;line-height:18px;font-weight:400;color:var(--text-1)}
.live i{inline-size:6px;block-size:6px;border-radius:999px;background:var(--text-1);animation:live 2s var(--ease) infinite}@keyframes live{50%{opacity:.35}}
.lines{margin:0;padding:4px 16px;border-block-start:1px solid var(--line)}
.lines div{display:flex;justify-content:space-between;align-items:center;gap:16px;min-block-size:40px}
.lines dt{color:var(--text-2);font-size:13px;line-height:18px;font-weight:400}.lines dd{margin:0;text-align:end;font-weight:400}
.rows{margin:0;padding:0 16px;list-style:none;border-block-start:1px solid var(--line)}
.rows li+li{box-shadow:inset 0 1px 0 var(--line)}
.rows a{display:flex;align-items:center;gap:12px;min-block-size:52px;color:var(--text-1);text-decoration:none}
.rows a:hover .name{color:var(--text-1)}.rows a:focus-visible{outline:2px solid var(--text-1);outline-offset:2px;border-radius:8px}
.lead{display:grid;place-items:center;inline-size:32px;block-size:32px;border-radius:999px;background:var(--raised);color:var(--text-2)}
.name{flex:1;font-weight:500}.chev{display:grid;color:var(--text-3)}.mark .ic{inline-size:28px;block-size:28px;stroke-width:2}
@media (min-width:1024px){.brand{padding-block-end:32px}main{padding-block-end:64px}.card{padding:48px 32px 32px}}
@media (prefers-reduced-motion:reduce){.track .now::before{animation:none;background-position:32% 0}.live i{animation:none}}`;

function holdPage(kind, status = null) {
  const copy = HOLD_COPY[kind] ?? HOLD_COPY.closed;
  const updating = kind === 'updating';
  const since = instant(updating ? status?.since : holdOf(status) === 'closed' ? status?.at : null);
  const usual = usuallyTakes(status?.took);
  const steps = updating
    ? `<ol class="track" aria-label="Steps">${holdSteps(status)
        .map((s) => `<li class="${s.step}"${s.step === 'now' ? ' aria-current="step"' : ''}>${s.name}</li>`)
        .join('')}</ol>`
    : '';
  const lines = [
    ['Your orders', 'Stay on the venue, untouched'],
    ...(updating ? [['Usually takes', usual ?? 'Not timed yet']] : []),
    ...(since ? [[updating ? 'Started' : 'Since', `<time datetime="${since.toISOString()}" data-local>${hhmm(since)}</time>`]] : []),
  ];
  const row = (href, lead, name) =>
    `<li><a href="${href}"><span class="lead">${icon(lead, 'ic s')}</span><span class="name">${name}</span><span class="chev">${icon('chev', 'ic s')}</span></a></li>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="refresh" content="${HOLD_RECHECK_S}"><meta name="color-scheme" content="dark"><title>${copy.title} · INTAFACED</title><style>${manropeOnceInstalled()}${HOLD_STYLE}</style></head>
<body data-system="app"><div id="local-test-stack-banner" hidden aria-hidden="true" data-money-mode="test"></div>
<div class="brand">${LOCKUP || '<b>INTAFACED</b>'}</div>
<main><section class="panel" data-hold="${updating ? 'updating' : 'closed'}" aria-labelledby="hold-title">
<div class="card"><span class="mark">${icon(copy.icon)}</span><h1 id="hold-title">${copy.title}</h1><p class="line">${copy.line}</p>${steps}
<span class="live" role="status"><i aria-hidden="true"></i>Checking again in <span data-count>${HOLD_RECHECK_S}</span> s</span></div>
<dl class="lines">${lines.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
<ul class="rows">${row('/status', 'pulse', 'Status, every component')}${row('/help', 'help', 'Help')}</ul>
</section></main><script>${HOLD_SCRIPT}</script></body></html>`;
}

/** What we keep of whoever comes in, said where it is switched on. The app has the same words at its own door (apps/customer/src/next/base/felt-here.ts). */
export const TOLD =
  'Something off, or an idea? Press “Feedback” at the top and tell us. So that we can look at that moment, we keep what you press and see here for seven days, and longer with what you send us. Never a password or a code.';
export const WATCH_SCRIPT =
  `(()=>{let seen;const edits=new WeakSet();if(typeof addEventListener==='function')addEventListener('input',e=>edits.add(e.target),true);
` +
  // Whoever is just telling us something is not reloaded away from it.
  `const telling=()=>typeof document!=='undefined'&&document.getElementById?.('beta-tell')?.dataset.busy!==undefined;
` +
  `const editing=()=>typeof document!=='undefined'&&Array.from(document.querySelectorAll('input,textarea,select,[contenteditable]')).some(el=>edits.has(el));
` +
  // What is half done the app knows itself (`next/base/renewing.ts`): a review on the desk is no dialog, and an order may still wait for its answer.
  `const free=()=>typeof CustomEvent!=='function'||dispatchEvent(new CustomEvent('intafaced:may-load-anew',{cancelable:true}));
` +
  `const look=async()=>{try{const s=await(await fetch('${STATE_PATH}',{cache:'no-store'})).json();if(telling())return;if(s.hold){if(s.hold==='updating'&&(editing()||document.querySelector('[role=dialog]')||!free()))return;clearInterval(t);location.reload();return}if(seen===undefined)seen=s.changed??null;else if((s.changed??null)!==seen&&!editing()&&free()){clearInterval(t);location.reload()}}catch{}};const t=setInterval(look,15000);look()})();\n` +
  `(()=>{if(typeof addEventListener!=='function')return;let sent=0;const report=(kind,message)=>{if(sent>=5)return;sent++;try{navigator.sendBeacon('${BEACON_PATH}',JSON.stringify({kind,message:String(message).slice(0,${WORDS_MAX}),where:location.pathname}))}catch{}};` +
  `addEventListener('error',(e)=>{const f=String(e.filename||'');if(f&&!f.startsWith(location.origin+'/'))return;if(/^ResizeObserver loop /.test(String(e.message)))return;report('error',e.message+(f?' ('+f.split('/').pop()+':'+e.lineno+':'+e.colno+')':''))});` +
  `addEventListener('unhandledrejection',(e)=>{const r=e.reason;report('rejection',r&&r.message!==undefined?(r.name||'Error')+': '+r.message:String(r))})})();\n` +
  `(()=>{if(typeof addEventListener!=='function')return;let sent=0;addEventListener('intafaced:unanswered',(e)=>{if(sent>=40)return;sent++;try{navigator.sendBeacon('${ASKED_PATH}',JSON.stringify({words:String(e.detail).slice(0,${ASKED_MAX})}))}catch{}})})();\n` +
  `(()=>{if(typeof addEventListener!=='function')return;addEventListener('intafaced:felt',(e)=>{const{answer,...d}=e.detail;fetch('${FELT_PATH}',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(d)}).then((r)=>answer(r.status===204),()=>answer(false))})})();\n` +
  // Whoever is recorded is told so once in this browser, beside whatever stands there. It goes by itself. Its name in their storage begins otherwise than the
  // app's own, or the app would take somebody new for somebody who has been here.
  `(()=>{if(typeof document==='undefined'||document.documentElement?.dataset?.felt!=='seen')return;const K='beta-told-it-is-kept-3';try{if(localStorage.getItem(K))return}catch{return}` +
  `const show=()=>{const p=document.createElement('p'),x=document.createElement('button'),small=innerWidth<720;p.setAttribute('role','note');p.append(${JSON.stringify(TOLD)});x.type='button';x.textContent='OK';p.append(x);` +
  `Object.assign(p.style,{position:'fixed',left:'50%',transform:'translateX(-50%)',zIndex:'2147483000',boxSizing:'border-box',margin:'0',width:small?'calc(100vw - 20px)':'min(760px,92vw)',display:'flex',gap:'14px',alignItems:'center',padding:'10px 10px 10px 16px',fontFamily:'inherit',fontSize:'12.5px',lineHeight:'1.45',color:'#d5dcd9',background:'#151918',border:'1px solid #2c3331',borderRadius:'10px',boxShadow:'0 8px 30px #0008',[small?'top':'bottom']:small?'calc(env(safe-area-inset-top, 0px) + 66px)':'36px'});` +
  `Object.assign(x.style,{flex:'none',minWidth:'44px',minHeight:small?'44px':'30px',font:'inherit',color:'#fff',background:'#262d2b',border:'1px solid #3a4340',borderRadius:'7px',cursor:'pointer'});` +
  `const gone=()=>{p.remove();try{localStorage.setItem(K,'1')}catch{}};x.addEventListener('click',gone);document.body.append(p);setTimeout(gone,30000)};` +
  `if(document.body)show();else addEventListener('DOMContentLoaded',show,{once:true})})();\n` +
  `(()=>{if(typeof document==='undefined'||typeof addEventListener!=='function')return;const K='intafaced-own-address';let typed='';let used=[];try{typed=sessionStorage.getItem(K)||'';used=JSON.parse(sessionStorage.getItem(K+'-used')||'[]')}catch{}let asking=false;` +
  `addEventListener('input',(e)=>{const t=e.target;if(t&&(t.name==='identifier'||t.name==='codeIdentifier')){typed=String(t.value||'').trim();try{sessionStorage.setItem(K,typed)}catch{}}},true);` +
  `const tick=()=>{if(asking)return;const el=[...document.querySelectorAll('input[name="code"],input[name="loginCode"],input[name="deviceCode"],input[autocomplete="one-time-code"]')].find((x)=>!x.disabled&&!x.readOnly&&x.value===''&&x.getClientRects().length>0);if(!el)return;` +
  // The new front's field has no name. It says above it which address the code went to, and sends itself with the last digit.
  `const to=el.name?typed:String(el.form?.querySelector('b')?.textContent??'').trim();if(!to.includes('@'))return;asking=true;const purpose=!el.name?'signup-code,login-code,new-device-code':el.name==='deviceCode'?'new-device-code':'signup-code,login-code';` +
  `fetch('${OWN_CODE_PATH}?for='+encodeURIComponent(to)+'&purpose='+purpose,{cache:'no-store',credentials:'same-origin'}).then((r)=>r.ok?r.json():null).then((m)=>{if(!m||!m.code||used.includes(m.code)||el.value!==''||el.disabled)return;used=[m.code,...used].slice(0,20);try{sessionStorage.setItem(K+'-used',JSON.stringify(used))}catch{}const d=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value');d.set.call(el,m.code);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));const f=el.name&&el.form;if(f&&typeof f.requestSubmit==='function')setTimeout(()=>f.requestSubmit(),0)}).catch(()=>{}).finally(()=>{asking=false})};setInterval(tick,1500)})();\n`;

/** The Feedback button's script, before the page's own: no key pressed while somebody types to us is heard by the page. What records or opens a preview comes first. */
const withTell = (html) =>
  html
    .replace(/<html(?: data-felt="\w+")?(?=[\s>])/i, '$& data-feedback=""')
    .replace(
      /<head[^>]*>(?:<script src="\/__beta\/[^"]*"><\/script>)*/i,
      (head) => `${head}<script src="${TELL_SCRIPT_PATH}" defer></script>`,
    );

function withWatch(html, tour = false, tell = false) {
  const at = html.indexOf('</head>');
  const tourTag = tour ? `<script src="${TOUR_SCRIPT_PATH}" defer></script>` : '';
  // The app offers to tell us something only where the page says that somebody takes it, and tells people that they are recorded only where they are.
  if (at < 0) return null;
  const watched = `${html.slice(0, at)}<script src="${WATCH_PATH}" defer></script>${tourTag}${html.slice(at)}`.replace(
    /<html(?=[\s>])/i,
    `<html data-felt="${html.includes(REWIND_PROBE_PATH) ? 'seen' : 'on'}"`,
  );
  return tell ? withTell(watched) : watched;
}

const TOUR_COOKIE = 'intafaced_tour';
const TOUR_ON_PATH = '/__tour/on';
const TOUR_OFF_PATH = '/__tour/off';
const TOUR_SCRIPT_PATH = '/__tour/tour.js';
const TOUR_CODE_PATH = '/__tour/code';
const TOUR_DAYS = 7;
const FULL_WAY_COOKIE = 'intafaced_full_way';
/** Brings the full way in back for this browser: e-mail code, About you, passkey. SHORT_WAY_PATH ends it. */
export const FULL_WAY_PATH = '/__beta/full-way';
export const SHORT_WAY_PATH = '/__beta/short-way';

const cookieOn = (headers, name) =>
  String(headers.cookie ?? '')
    .split(';')
    .some((p) => p.trim() === `${name}=1`);
const tourOn = (headers) => cookieOn(headers, TOUR_COOKIE);

function tourNext(url) {
  const next = new URL(String(url ?? '/'), 'http://front.invalid').searchParams.get('next');
  if (next && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') && normalPath(next.split(/[?#]/)[0]))
    return PUBLIC_ORIGIN + next;
  return `${SITE_ORIGIN}/`;
}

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
+'<div role="status" aria-label="Tour"><b>Tour on</b><br>Address <code id="a"></code><br>Password <code id="p"></code><br><button id="again" type="button">Start over</button><button id="off" type="button">Turn off</button></div>';
root.getElementById('a').textContent=address();root.getElementById('p').textContent=s.pw;
root.getElementById('off').onclick=()=>{location.href='${TOUR_OFF_PATH}';};
root.getElementById('again').onclick=()=>{s.was=[s.id,...s.was.filter((w)=>w!==s.id)].slice(0,200);s.id=stamp();save();fetch('/api/identity/trpc/auth.logout',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'{}'}).catch(()=>{}).finally(()=>{location.href='/';});};
document.body.appendChild(host);};
const start=()=>{chip();tick();setInterval(tick,1000);};
if(document.body)start();else addEventListener('DOMContentLoaded',start);
})();
`;
}

const TRY_COOKIE = 'intafaced_try';
const TRY_SCRIPT_PATH = '/__beta/try.js';
/** An empty sheet that comes late, as `apps/customer/nginx.conf` sends it: whoever comes from the film sees its last picture until the app's own stands. */
const HOLD_SHEET_PATH = '/hold.css';
const HOLD_SHEET_MS = 3_000;
export const TRY_DAYS = 2;
const TRY_FILE = /^(?:\/[\w-][\w.-]*)+\.(\w+)$/;
const TRY_TYPES = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  webmanifest: 'application/manifest+json',
  svg: 'image/svg+xml',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  woff2: 'font/woff2',
  wasm: 'application/wasm',
  bin: 'application/octet-stream',
};
const TRY_ENDED = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>INTAFACED</title>
<body style="font:18px/1.5 system-ui;padding:2rem"><h1>This link is no longer open</h1><p><a href="/?try=off">Open INTAFACED</a></p></body></html>`;

/** The preview of this name in the beta's folder, or null when there is none or its days are over. */
export function readTry(dir, name) {
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(name ?? '')) return null;
  const root = path.join(dir, 'tries', name);
  try {
    const made = JSON.parse(fs.readFileSync(path.join(root, 'try.json'), 'utf8'));
    return Date.now() - Date.parse(made.at) < TRY_DAYS * 86_400_000 ? { ...made, name, site: path.join(root, 'site') } : null;
  } catch {
    return null;
  }
}

/** Runs before the page's first script. It keeps the preview's name in every address the app writes or opens, so a reload or a new tab stays in it. */
const tryScript = ({ name }) =>
  `(()=>{const named=(to)=>{try{const u=new URL(to,location.href);if(u.origin===location.origin&&!u.searchParams.has('try'))u.search+=(u.search?'&':'?')+'try=${name}';return u.href}catch{return to}};` +
  `for(const k of ['pushState','replaceState']){const was=history[k];history[k]=function(state,title,to){return was.call(this,state,title,named(to??location.href))}}` +
  `const open=window.open;window.open=function(to,...rest){return open.call(this,to?named(to):to,...rest)};` +
  `history.replaceState(history.state,'')})();`;

const nameIn = (address) => {
  try {
    return new URL(address).searchParams.get('try');
  } catch {
    return null;
  }
};
/** Which preview a request belongs to: the one its page has in its address. `files`: the one whose files this browser may have. */
function triesOf(dir, headers, wanted) {
  const [, kept] = /(?:^|;\s*)intafaced_try=([^;.]+)/.exec(String(headers.cookie ?? '')) ?? [];
  const files = readTry(dir, kept);
  const from = String(headers.referer ?? '').startsWith(`${PUBLIC_ORIGIN}/`) ? nameIn(headers.referer) : null;
  const says = headers['sec-fetch-site'] !== undefined && headers['sec-fetch-dest'] !== 'report';
  return { files, tried: wanted || from ? readTry(dir, wanted || from) : says ? null : files };
}

function tryPage({ name, site }, pathname = '/') {
  try {
    return fs
      .readFileSync(path.join(site, pathname.startsWith('/pay/') ? 'pay.html' : 'index.html'), 'utf8')
      .replace(/<html/i, (html) => `${html} data-try="${name}"`)
      .replace(/<head[^>]*>/i, (head) => `${head}<script src="${TRY_SCRIPT_PATH}?try=${name}"></script>`);
  } catch {
    return null;
  }
}

export function tryCacheControl(pathname) {
  if (pathname.startsWith('/assets/')) return 'private, max-age=31536000, immutable';
  if (pathname.startsWith('/voice/')) return 'private, max-age=86400';
  if (pathname.startsWith('/coins/') || pathname.startsWith('/brand/') || pathname === '/manifest.webmanifest')
    return 'private, max-age=3600';
  return 'private, no-store';
}

/** The preview's own file for this address; null for a page, a call and whatever only the beta has. */
function tryFile({ site }, pathname) {
  const type = TRY_TYPES[TRY_FILE.exec(pathname)?.[1]];
  const file = path.join(site, pathname);
  return type && fs.statSync(file, { throwIfNoEntry: false })?.isFile()
    ? { file, type, cacheControl: tryCacheControl(pathname), voice: pathname.startsWith('/voice/') }
    : null;
}

const VOICE_HEADERS = Object.fromEntries(Object.entries(voiceSecurityHeaders()).map(([k, v]) => [k.toLowerCase(), v]));

/** What says something about the policy of a page, without what says something about this one page. */
const strip = (headers) =>
  Object.fromEntries(
    Object.entries(headers).filter(
      ([k]) => !/^(?:content-(?:length|type|encoding)|cache-control|date|etag|last-modified|set-cookie|vary)$/.test(k),
    ),
  );

function sendTryFile(req, res, { file, type, cacheControl, voice }, upstream) {
  const up = http.request({ host: '127.0.0.1', port: upstream, method: 'HEAD', path: '/', headers: { host: APP.upstreamHost } }, (ur) => {
    ur.resume();
    const zip = /\bgzip\b/.test(String(req.headers['accept-encoding'])) && !/^(?:image\/(?!svg)|font|application\/octet-stream)/.test(type);
    const out = { ...responseHeaders(ur), ...(voice ? VOICE_HEADERS : {}), 'content-type': type, vary: 'Accept-Encoding' };
    out['cache-control'] = cacheControl;
    delete out['content-length'];
    if (zip) out['content-encoding'] = 'gzip';
    res.writeHead(200, out);
    if (req.method === 'HEAD') return res.end();
    pipeline([fs.createReadStream(file), ...(zip ? [createGzip()] : []), res], () => {});
  });
  up.on('error', () => refuse(res, 502, 'beta app unreachable'));
  up.end();
}

const wantsPage = (req) => (req.method === 'GET' || req.method === 'HEAD') && /\btext\/html\b/i.test(String(req.headers.accept ?? ''));

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store', ...extra });
  res.end(body);
}

const sendHold = (req, res, kind, status = null) =>
  send(res, 503, 'text/html; charset=utf-8', req.method === 'HEAD' ? '' : holdPage(kind, status), {
    'retry-after': String(HOLD_RECHECK_S),
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; font-src data:; script-src '${HOLD_SCRIPT_HASH}'; frame-ancestors 'none'`,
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

/** Which login stands before the app, read again when cloudflared's settings change. */
function accessAppReader(file, host) {
  let read = { at: null, app: null };
  return () => {
    const at = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? null;
    if (at !== read.at) read = { at, app: at === null ? null : accessAppOf(fs.readFileSync(file, 'utf8'), host) };
    return read.app;
  };
}

// A pause left behind by a crash must not hold the beta for ever.
const PAUSE_MOST_MS = 60_000;

/**
 * How long a call may be held. The app gives up on most answers after 15 s (`shared/api.ts`), on a few after 10 s and on renewing a
 * sign-in after 5 s (`session-restore.ts`), so it is answered well before that. A page and its files have a browser that waits.
 */
export function heldAtMost(url) {
  if (!String(url ?? '').startsWith('/api/')) return Infinity;
  return identityCallsOf(url).includes('auth.refresh') ? 3_500 : 8_000;
}
/** The app reads `sent: false` as proof that nothing went out, and knows the code (`NOT_SENT` in `shared/api.ts`). */
const NOT_SENT = JSON.stringify({
  code: 'edge.not_sent',
  message: 'A new version is just starting, so this was not sent. Try again in a moment.',
  sent: false,
});

/** Waits while the beta switches versions. What is `gone` (whoever asked hung up) or `late` is never sent, also when the door opens just then. */
async function doorOpen(file, gone, mostMs = Infinity, pollMs = 50) {
  const since = performance.now();
  for (;;) {
    if (gone()) return 'gone';
    if (performance.now() - since >= mostMs) return 'late';
    const shut = fs.statSync(file, { throwIfNoEntry: false });
    if (!shut || Date.now() - shut.mtimeMs > PAUSE_MOST_MS) return 'open';
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

export function readAnswers(file = ANSWERS_FILE) {
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (doc && typeof doc.viewers === 'object' && doc.viewers !== null) return doc;
  } catch {}
  return { kind: 'intafaced-beta-answers', label: 'TEST beta: each viewer\'s answer to "Would you move your trading here?"', viewers: {} };
}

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

function refuseLiveFilesUnderTest(files) {
  if (!process.env.NODE_TEST_CONTEXT && !process.execArgv.includes('--test')) return;
  const live = path.resolve(LIVE_DIR) + path.sep;
  const hit = Object.entries(files).filter(([, f]) => path.resolve(f).startsWith(live));
  if (hit.length > 0)
    throw new Error(
      `frontApp under node --test would use the live beta's ${hit.map(([k]) => k).join(', ')} in ${LIVE_DIR}: pass dir: fs.mkdtempSync(...) (#13727)`,
    );
}

const refusalFrom = (invited) => (req) => {
  const viewer = viewerFromAccess(req.headers);
  if (viewer && Object.hasOwn(invited()?.revoked ?? {}, viewer)) return [403, 'text/plain; charset=utf-8', REVOKED_COPY];
  if (!normalPath(req.url)) return [400, 'text/plain; charset=utf-8', ODD_PATH_COPY];
  if (refusedCall(req.url)) return [400, 'application/json; charset=utf-8', REGISTER_REFUSAL];
  return null;
};

const REWIND_MAX_BODY_BYTES = 256 * 1024;
const REWIND_RATE_PER_MINUTE = 120;
const REWIND_SESSION_ID_RE = /^[0-9a-f]{16,32}$/;
const REWIND_RID_RE = /^([0-9a-f]{16,32})\.(\d{1,7})$/;
const REWIND_SESSION_OWNERS_MAX = 4096;
const REWIND_RES_MAX_BYTES = 1024 * 1024;
const REWIND_REQ_MAX_BYTES = 256 * 1024;
const REWIND_PRUNE_MS = 30 * 60_000;
const PAGE_NOTE_MS = 10 * 60_000;

function parseRewindViewers(raw) {
  const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  const out = new Set();
  for (const item of items) {
    const s = String(item ?? '').trim();
    if (!s) continue;
    const mapped = s.includes('@') ? viewerToken(s) : s.toLowerCase();
    if (mapped) out.add(mapped);
  }
  return out.size > 0 ? out : null;
}

function textReader(file, cacheMs) {
  let at = 0;
  let last = null;
  return () => {
    if (Date.now() - at < cacheMs) return last;
    at = Date.now();
    try {
      last = fs.readFileSync(file, 'utf8');
    } catch {
      last = null;
    }
    return last;
  };
}

export function frontApp({
  upstream = APP.upstream,
  dir = LIVE_DIR,
  statusFile = path.join(dir, 'status.json'),
  changedFile = path.join(dir, 'changed.json'),
  invitedFile = path.join(dir, 'invited.json'),
  cacheMs = 1000,
  eventsFile = path.join(dir, 'front-events.log'),
  answersFile = path.join(dir, 'answers.json'),
  pauseFile = path.join(dir, 'pause'),
  heldMost = heldAtMost,
  mailUpstream = MAIL.upstream,
  secretsFile = path.join(dir, 'state', 'secrets.json'),
  tunnelFile = path.join(os.homedir(), '.cloudflared', 'intafaced-beta.yml'),
  certs = fetchCerts,
  rewindDir = path.join(dir, 'rewind'),
  servedFile = path.join(dir, 'served.json'),
  settingsFile = path.join(dir, 'stack-settings'),
  rewindEnabled = rewindOptedIn(),
  rewindWorker = undefined,
  rewindViewers = undefined,
  onTold = () => {},
} = {}) {
  refuseLiveFilesUnderTest({ statusFile, changedFile, invitedFile, eventsFile, answersFile, secretsFile });
  if (!rewindWorker) refuseLiveFilesUnderTest({ rewindDir });
  const status = statusReader(statusFile, cacheMs);
  const served = statusReader(servedFile, cacheMs);
  const settingsText = textReader(settingsFile, cacheMs);
  const changes = statusReader(changedFile, cacheMs);
  const invited = statusReader(invitedFile, cacheMs);
  const record = eventLogger(eventsFile);
  /**
   * Who opened a page, by viewer, once in ten minutes. Somebody who looks around signed out, at the film or a try link, leaves no other
   * trace. It has a file of its own: the other one is what the beta reports as trouble.
   */
  const recordAsked = eventLogger(path.join(path.dirname(eventsFile), 'asked.log'));
  const recordVisit = eventLogger(path.join(path.dirname(eventsFile), 'front-visits.log'));
  const lastPage = new Map();
  const notePage = (who) => {
    if (!who || who === SERVICE_VIEWER || Date.now() - (lastPage.get(who) ?? 0) < PAGE_NOTE_MS) return;
    lastPage.set(who, Date.now());
    recordVisit({ viewer: who });
  };
  const recordFelt = eventLogger(feltFile(path.dirname(eventsFile)));
  const felt = new Map();
  /** The page hands over its last steps with a message. They are written down before the message is worked on. */
  const tell = tellDoor({
    root: path.dirname(eventsFile),
    arrived: () => void setTimeout(() => void Promise.resolve(activeWorker?.flush?.()).then(onTold, onTold), 500),
  });
  /** Whether it is one of our own testers. The list of what people asked leaves those out, and says of nobody else who it was. */
  const isOurs = async (who) => (await import('./beta-invited.mjs')).agentsInvite(who);
  const beacons = new Map();
  const rewindRate = new Map();
  const sessionOwner = new Map();
  let activeWorker = rewindWorker ?? null;
  let ownedWorker = null;
  let rewindSalt = null;
  let pruneTimer = null;

  const servedCommitOf = () => {
    const commit = served()?.good ?? status()?.sha ?? null;
    return typeof commit === 'string' && commit.trim() ? commit.trim() : null;
  };

  const settingsDisallowRewind = () => {
    const text = settingsText();
    if (!text) return false;
    return (
      /\bINTAFACED_MONEY_MODE=real\b/i.test(text) || /\bAPP_ENV=production\b/i.test(text) || /\bBETA_REWIND=(?:0|off|false)\b/i.test(text)
    );
  };

  const rewindActiveFor = (who, { tried = false, tour = false, html } = {}) => {
    if (rewindEnabled !== true) return false;
    if (process.env.BETA_REWIND === '0') return false;
    if (!who || who === SERVICE_VIEWER || isGuest(who)) return false;
    if (settingsDisallowRewind()) return false;
    if (
      !isRewindAllowed({
        env: process.env,
        disabled: false,
        isTry: Boolean(tried),
        isTour: Boolean(tour),
        isServiceWalker: who === SERVICE_VIEWER,
        hasViewer: Boolean(who),
        ...(html !== undefined ? { html } : {}),
      })
    ) {
      return false;
    }
    const allow = parseRewindViewers(rewindViewers !== undefined ? rewindViewers : process.env.BETA_REWIND_VIEWERS);
    if (allow && !allow.has(who)) return false;
    return true;
  };

  const bindSessionOwner = (sessionId, who) => {
    const existing = sessionOwner.get(sessionId);
    if (existing !== undefined) {
      if (existing !== who) return false;
      sessionOwner.delete(sessionId);
      sessionOwner.set(sessionId, existing);
      return true;
    }
    if (sessionOwner.size >= REWIND_SESSION_OWNERS_MAX) {
      const oldest = sessionOwner.keys().next().value;
      if (oldest !== undefined) sessionOwner.delete(oldest);
    }
    sessionOwner.set(sessionId, who);
    return true;
  };

  const canaryContextFor = (headers, who) => {
    const accessEmail = viewerEmailFromAccess(headers);
    const testAddresses = [`${who}@${TEST_DOMAIN}`, `${who}.1@${TEST_DOMAIN}`];
    return {
      ...(accessEmail ? { viewerEmail: accessEmail, accessEmail } : {}),
      viewerToken: who,
      testAddresses,
      testEmails: testAddresses,
    };
  };

  const ensureRewindSalt = () => {
    if (!rewindSalt) rewindSalt = loadOrCreateSalt(rewindDir);
    return rewindSalt;
  };

  const ensureRewindWorker = () => {
    if (activeWorker) return activeWorker;
    ownedWorker = createRewindWorker({
      dir: rewindDir,
      onAlarm: (alarm) =>
        record({
          msg: 'front.rewind_alarm',
          kind: alarm?.kind ?? 'alarm',
          categories: Array.isArray(alarm?.categories) ? alarm.categories : [],
        }),
    });
    activeWorker = ownedWorker;
    pruneTimer = setInterval(() => {
      try {
        activeWorker?.prune();
      } catch {}
    }, REWIND_PRUNE_MS);
    pruneTimer.unref();
    return activeWorker;
  };

  const stopRewindTimers = () => {
    if (pruneTimer) {
      clearInterval(pruneTimer);
      pruneTimer = null;
    }
  };
  const refusalOf = refusalFrom(invited);
  const secrets = statusReader(secretsFile, cacheMs);
  const accessApp = accessAppReader(tunnelFile);
  const byLogin = provenClaims({ app: accessApp, certs });
  // Our own entrance says who asks too, to the app alone. The mailbox and the pages beside the app know only the outer login.
  const claimsOf = async (headers) => doorClaims(accessToken(headers)) ?? (await byLogin(headers));
  const outerLogin = async (headers) => personIn(await claimsOf(headers));
  const passedBy = async (req) => {
    const email = cookieOn(req.headers, FULL_WAY_COOKIE) ? null : await outerLogin(req.headers);
    return email && secrets()?.internal ? { email, ticket: outerLoginTicket(outerLoginKey(secrets()), email) } : null;
  };
  /** The body `auth.outerLogin` is asked with. Whatever the visitor wrote there is dropped. */
  const outerLoginBody = async (req) => {
    const passed = await passedBy(req);
    if (!passed) return Buffer.from('{}');
    const { recordInvited } = await import('./beta-invited.mjs');
    recordInvited(invitedFile, viewerToken(passed.email), new Date(), passed.email);
    return Buffer.from(JSON.stringify({ ticket: passed.ticket }));
  };
  /** The body `auth.signUpShort` is asked with: the visitor's own, and the ticket in place of whatever they wrote there. */
  const shortSignUpBody = async (req, body) => {
    const { passed: _dropped, ...asked } = Object(JSON.parse(body.toString('utf8').replace(/^\uFEFF/, '')));
    const passed = await passedBy(req);
    return Buffer.from(JSON.stringify({ ...asked, ...(passed ? { passed: passed.ticket } : {}) }));
  };
  let lastPageHeaders = null;
  /** The headers of the app's own page, as they are now. While the app changes to a new version, those it had a moment ago. */
  const appPageHeaders = () =>
    new Promise((take, fail) => {
      const up = http.request(
        { host: '127.0.0.1', port: upstream, method: 'HEAD', path: '/', headers: { host: APP.upstreamHost }, timeout: 1_000 },
        (ur) => {
          ur.resume();
          const own = responseHeaders(ur);
          if (ur.statusCode === 200 && own['content-security-policy']) lastPageHeaders = own;
          up.emit('told');
        },
      );
      const tell = () => (lastPageHeaders ? take(strip(lastPageHeaders)) : fail(new Error('the app has told no headers yet')));
      up.on('told', tell)
        .on('error', tell)
        .on('timeout', () => up.destroy(new Error('late')));
      up.end();
    });
  const server = http.createServer(async (req, res) => {
    if (!APP_HOSTS.has(req.headers.host ?? '')) return refuse(res, 403, 'forbidden host');
    await onlyProven(claimsOf, req);
    if (res.destroyed) return;
    const refused = refusalOf(req);
    if (refused) {
      req.resume();
      return send(res, ...refused);
    }
    const pathname = String(req.url ?? '').split('?')[0];
    const who = viewerFromAccess(req.headers);
    const asked = wantsPage(req) ? new URL(req.url, PUBLIC_ORIGIN) : null;
    if (asked) notePage(who);
    const wanted = asked?.searchParams.get('try');
    const tryCookie = (name) => `${TRY_COOKIE}=${name}; Path=/; Max-Age=${name ? TRY_DAYS * 86400 : 0}; HttpOnly; SameSite=Lax; Secure`;
    if (wanted === 'off') {
      asked.searchParams.delete('try');
      return send(res, 302, 'text/plain; charset=utf-8', '', { location: asked.pathname + asked.search, 'set-cookie': tryCookie('') });
    }
    const { tried, files } = triesOf(dir, req.headers, wanted);
    if (wanted && !tried) return send(res, 404, 'text/html; charset=utf-8', TRY_ENDED);
    if (asked && tried && tried.name !== files?.name) res.setHeader('set-cookie', tryCookie(tried.name));
    if (tried && req.method === 'POST' && [BEACON_PATH, ASKED_PATH, '/__csp-report'].includes(pathname)) {
      req.resume();
      res.writeHead(204, { 'cache-control': 'no-store' });
      return res.end();
    }
    const film = ['GET', 'HEAD'].includes(req.method) ? filmFile(dir, pathname) : null;
    if (film) {
      req.resume();
      if (pathname === FILM_PATH.slice(0, -1)) return send(res, 302, 'text/plain; charset=utf-8', '', { location: FILM_PATH });
      return void sendFilm(req, res, film, appPageHeaders).catch(() => refuse(res, 502, 'beta app unreachable'));
    }
    if (pathname === HOLD_SHEET_PATH) {
      req.resume();
      const late = setTimeout(() => send(res, 200, TRY_TYPES.css, ''), HOLD_SHEET_MS);
      return void res.on('close', () => clearTimeout(late));
    }
    if (pathname === TRY_SCRIPT_PATH) {
      const of = readTry(dir, new URL(req.url, PUBLIC_ORIGIN).searchParams.get('try'));
      return of ? send(res, 200, TRY_TYPES.js, tryScript(of)) : refuse(res, 404, 'no such build');
    }
    if (pathname === TOUR_ON_PATH || pathname === TOUR_OFF_PATH) {
      req.resume();
      const on = pathname === TOUR_ON_PATH;
      const cookie = `${TOUR_COOKIE}=${on ? '1' : ''}; Path=/; Max-Age=${on ? TOUR_DAYS * 86400 : 0}; SameSite=Lax; Secure`;
      return send(res, 302, 'text/plain; charset=utf-8', '', {
        location: on ? tourNext(req.url) : `${PUBLIC_ORIGIN}/`,
        'set-cookie': cookie,
      });
    }
    if (pathname === FULL_WAY_PATH || pathname === SHORT_WAY_PATH) {
      req.resume();
      const full = pathname === FULL_WAY_PATH;
      return send(res, 302, 'text/plain; charset=utf-8', '', {
        location: `${PUBLIC_ORIGIN}/`,
        'set-cookie': `${FULL_WAY_COOKIE}=${full ? '1' : ''}; Path=/; Max-Age=${full ? TOUR_DAYS * 86400 : 0}; SameSite=Lax; Secure`,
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
    if ((pathname === BEACON_PATH || pathname === ASKED_PATH) && req.method === 'POST') {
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
        const text = Buffer.concat(chunks).toString('utf8');
        const event = pathname === ASKED_PATH ? askedEvent(text) : beaconEvent(text, who);
        if (!event) return refuse(res, 400, 'not a report');
        if (pathname === ASKED_PATH) void isOurs(who).then((ours) => recordAsked({ ...event, ...(ours ? { ours } : {}) }));
        else record(event);
        res.writeHead(204, { 'cache-control': 'no-store' });
        res.end();
      });
    }
    if (pathname === FELT_PATH) {
      if (!who || who === SERVICE_VIEWER) return void (req.resume(), refuse(res, 403, 'no viewer'));
      if (req.method !== 'POST') return void (req.resume(), refuse(res, 405, 'POST'));
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size <= BEACON_MAX_BYTES) chunks.push(c);
      });
      return void req.on('end', () => {
        if (size > BEACON_MAX_BYTES) return refuse(res, 413, 'request too large');
        const event = feltEvent(Buffer.concat(chunks).toString('utf8'), {
          viewer: who,
          version: servedCommitOf(),
          tried: tried?.name ?? null,
        });
        if (!event) return refuse(res, 400, 'not a sentence');
        const now = Date.now(),
          theirs = (felt.get(who) ?? []).filter((f) => now - f.at < AGAIN_MS),
          again = theirs.some((f) => f.words === event.words && f.where === event.where);
        if (!again && theirs.filter((f) => now - f.at < 60_000).length >= FELT_PER_MINUTE) return refuse(res, 429, 'too many');
        if (!again) {
          // They read "Sent" only once it is on this machine's disk.
          if (!recordFelt(event) || !tell.felt(event, { email: viewerEmailFromAccess(req.headers), agent: req.headers['user-agent'] }))
            return refuse(res, 500, 'not kept');
          felt.set(who, [...theirs, { at: now, words: event.words, where: event.where }]);
        }
        res.writeHead(204, { 'cache-control': 'no-store' });
        res.end();
      });
    }
    if (pathname === TELL_SCRIPT_PATH) {
      req.resume();
      return send(res, 200, 'text/javascript; charset=utf-8', TELL_SCRIPT, { 'cache-control': 'public, max-age=31536000, immutable' });
    }
    if (pathname === TELL_PATH || pathname.startsWith(`${TELL_PATH}/`)) {
      if (!who || who === SERVICE_VIEWER) return void (req.resume(), refuse(res, 403, 'no viewer'));
      return void tell.handle(req, res, {
        viewer: who,
        email: viewerEmailFromAccess(req.headers),
        version: servedCommitOf(),
        tried: tried?.name ?? null,
        origins: [PUBLIC_ORIGIN, ...LOOPBACK_ORIGINS, `http://localhost:${APP.listen}`, `http://127.0.0.1:${APP.listen}`],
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
      const moved = (viewer && changes()?.tokens?.[viewer]) || null;
      // A preview built again, or over, reloads its open page too: the files that page would ask for next are gone.
      const changed = tried ? `${moved} ${tried.at}` : moved;
      return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ hold: holdOf(status()), changed, ...heldOn(status()) }));
    }
    if (pathname === WATCH_PATH) return send(res, 200, 'text/javascript; charset=utf-8', WATCH_SCRIPT);
    if (pathname === REWIND_PROBE_PATH) {
      req.resume();
      if (rewindEnabled !== true) return refuse(res, 404, 'not found');
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return send(res, 405, 'text/plain; charset=utf-8', 'GET only', { allow: 'GET, HEAD' });
      }
      return send(res, 200, 'text/javascript; charset=utf-8', req.method === 'HEAD' ? '' : REWIND_PROBE_SCRIPT, {
        'cache-control': 'public, max-age=31536000, immutable',
        'content-length': String(Buffer.byteLength(REWIND_PROBE_SCRIPT)),
      });
    }
    if (pathname === REWIND_INGEST_PATH || pathname.startsWith('/__beta/rewind')) {
      if (req.method !== 'POST') {
        req.resume();
        return send(res, 405, 'text/plain; charset=utf-8', 'POST only', { allow: 'POST' });
      }
      if (pathname !== REWIND_INGEST_PATH) {
        req.resume();
        return refuse(res, 404, 'not found');
      }
      if (!who || who === SERVICE_VIEWER) {
        req.resume();
        return refuse(res, 403, 'no viewer');
      }
      if (tried || !rewindActiveFor(who, { tried, tour })) {
        req.resume();
        res.writeHead(204, { 'cache-control': 'no-store' });
        return res.end();
      }
      const minute = Math.floor(Date.now() / 60_000);
      if (rewindRate.size > REWIND_SESSION_OWNERS_MAX) {
        for (const [k, v] of rewindRate) {
          if (v.minute !== minute) rewindRate.delete(k);
        }
      }
      const prev = rewindRate.get(who);
      const count = prev?.minute === minute ? prev.count + 1 : 1;
      rewindRate.set(who, { minute, count });
      if (count > REWIND_RATE_PER_MINUTE) return void (req.resume(), refuse(res, 429, 'too many'));
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size <= REWIND_MAX_BODY_BYTES) chunks.push(c);
      });
      return void req.on('end', () => {
        if (size > REWIND_MAX_BODY_BYTES) return refuse(res, 413, 'request too large');
        let body;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return refuse(res, 400, 'invalid json');
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return refuse(res, 400, 'invalid payload');
        const sessionId = body.sessionId;
        if (typeof sessionId !== 'string' || !REWIND_SESSION_ID_RE.test(sessionId)) return refuse(res, 400, 'invalid sessionId');
        if (!bindSessionOwner(sessionId, who)) return refuse(res, 403, 'session owned by another viewer');
        const events = Array.isArray(body.events) ? body.events : [];
        const rawHeader = body.header && typeof body.header === 'object' && !Array.isArray(body.header) ? body.header : null;
        const servedCommit = servedCommitOf();
        const header = rawHeader ? { ...rawHeader, ...(servedCommit ? { servedCommit } : {}) } : null;
        try {
          const salt = ensureRewindSalt();
          const actor = actorHash(salt, who);
          if (actor) {
            ensureRewindWorker().appendEvents({
              approxBytes: size,
              sessionId,
              actor,
              header,
              events,
              ts: Date.now(),
              canaryContext: canaryContextFor(req.headers, who),
            });
          }
        } catch {}
        res.writeHead(204, { 'cache-control': 'no-store' });
        res.end();
      });
    }
    const door = await doorOpen(pauseFile, () => res.destroyed, heldMost(req.url));
    if (door === 'gone') return;
    const read = status();
    const hold = holdOf(read);
    // A stack that is stopped or half started answers nobody, so nothing is sent to it.
    if (door === 'late' || (hold === 'updating' && pathname.startsWith('/api/'))) {
      req.resume();
      return send(res, 503, 'application/json; charset=utf-8', NOT_SENT, { 'retry-after': '5' });
    }
    const page = wantsPage(req);
    if (page && hold) return sendHold(req, res, hold, read);
    // A script asks for the next one in its own name, not in its page's. What it is named after is its content, so it can't be the wrong one.
    const of = tried ?? (pathname.startsWith('/assets/') ? files : null);
    const own = of && ['GET', 'HEAD'].includes(req.method) ? tryFile(of, pathname) : null;
    if (own) return sendTryFile(req, res, own, upstream);
    const calls = addressCallsOf(req.method, req.url);
    const viewer = calls.length > 0 ? who : null;
    const identityCall = who ? identityCallOf(req.url) : null;
    const failed = (status, code, call = identityCall) => !tried && record({ msg: FRONT_EVENT.identity, viewer: who, call, status, code });
    let tap = null;
    if (!tried && rewindActiveFor(who, { tried, tour })) {
      const rawRid = Array.isArray(req.headers['x-beta-rid']) ? req.headers['x-beta-rid'][0] : req.headers['x-beta-rid'];
      const match = typeof rawRid === 'string' ? REWIND_RID_RE.exec(rawRid.trim()) : null;
      if (match) {
        const sessionId = match[1];
        const cls = classifyHttpPath(req.url);
        if (cls.mode !== 'ignore' && cls.mode !== 'omit' && bindSessionOwner(sessionId, who)) {
          tap = {
            sessionId,
            rid: rawRid.trim(),
            cls,
            method: req.method,
            rawUrl: req.url,
            reqChunks: null,
            reqTooLarge: false,
            reqContentEncoding: String(req.headers['content-encoding'] ?? ''),
            canaryContext: canaryContextFor(req.headers, who),
          };
        }
      }
    }
    const headers = appRequestHeaders(req.headers, { peer: req.socket.remoteAddress });
    if (page) delete headers['accept-encoding'];
    const forward = () => {
      const up = http.request({ host: '127.0.0.1', port: upstream, method: req.method, path: req.url, headers }, (ur) => {
        const out = responseHeaders(ur, LOOPBACK_ORIGINS, PUBLIC_ORIGIN, { secureCookies: req.headers.host === APP_PUBLIC_HOST });
        const html =
          page &&
          ur.statusCode === 200 &&
          /^text\/html\b/i.test(String(ur.headers['content-type'] ?? '')) &&
          !ur.headers['content-encoding'];
        const statusCode = ur.statusCode ?? 502;
        if (identityCall && (statusCode >= 400 || statusCode === 207)) {
          const seenBytes = [];
          let size = 0;
          const maxBytes = statusCode === 207 ? ADDRESS_CALL_MAX_BYTES * 8 : ADDRESS_CALL_MAX_BYTES;
          ur.on('data', (c) => {
            size += c.length;
            if (size <= maxBytes) seenBytes.push(c);
          });
          ur.on('end', () => {
            const text = size <= maxBytes ? decodeResponseText(Buffer.concat(seenBytes), ur.headers['content-encoding'], maxBytes * 4) : '';
            const batchFailures = text ? batchFailuresOf(req.url, statusCode, text) : null;
            if (batchFailures !== null) {
              for (const item of batchFailures) failed(item.status, item.code, item.call);
            } else {
              failed(statusCode, text ? errorCodeOf(text) : null);
            }
          });
        }
        if (!html) {
          res.writeHead(ur.statusCode ?? 502, out);
          ur.pipe(res);
          if (tap) {
            const wantResBody = tap.cls.mode !== 'meta_only';
            let resChunks = wantResBody ? [] : null;
            let resSize = 0;
            let resTooLarge = false;
            if (wantResBody) {
              ur.on('data', (chunk) => {
                if (resTooLarge) return;
                resSize += chunk.length;
                if (resSize > REWIND_RES_MAX_BYTES) {
                  resTooLarge = true;
                  resChunks = null;
                  return;
                }
                resChunks.push(chunk);
              });
            }
            ur.on('end', () => {
              try {
                const salt = ensureRewindSalt();
                const actor = actorHash(salt, who);
                if (!actor) return;
                const rawBodyBuffer = wantResBody && !resTooLarge && resChunks ? Buffer.concat(resChunks) : null;
                const reqBodyBuffer =
                  tap.cls.allowReqBody && tap.method === 'POST' && !tap.reqTooLarge && tap.reqChunks ? Buffer.concat(tap.reqChunks) : null;
                ensureRewindWorker().storeHttpBody({
                  sessionId: tap.sessionId,
                  actor,
                  rid: tap.rid,
                  method: tap.method,
                  rawUrl: tap.rawUrl,
                  status: statusCode,
                  ok: statusCode >= 200 && statusCode < 400,
                  contentType: String(ur.headers['content-type'] ?? ''),
                  contentEncoding: String(ur.headers['content-encoding'] ?? ''),
                  rawBodyBuffer,
                  reqBodyBuffer,
                  reqContentEncoding: tap.reqContentEncoding,
                  ts: Date.now(),
                  servedCommit: servedCommitOf(),
                  canaryContext: tap.canaryContext,
                });
              } catch {}
            });
          }
          return;
        }
        const chunks = [];
        ur.on('data', (c) => chunks.push(c));
        ur.on('error', () => res.destroy());
        ur.on('end', () => {
          // /walk-away reads the real exchange, so it stays the beta's own.
          const shown = tried && !pathname.startsWith('/walk-away') ? tryPage(tried, pathname) : null;
          const text = shown ?? Buffer.concat(chunks).toString('utf8');
          const withProbe =
            !tried && rewindActiveFor(who, { tried, tour, html: text }) && text.includes('data-money-mode="test"')
              ? withRewindProbe(text, true)
              : text;
          // /walk-away keeps its own strict policy, which lets a page reach the exchange and nothing else: the button could neither be drawn nor send there.
          const tells = Boolean(who) && who !== SERVICE_VIEWER && !pathname.startsWith('/walk-away');
          const body = Buffer.from(withWatch(withProbe, tour && Boolean(who), tells) ?? withProbe, 'utf8');
          if (req.method !== 'HEAD') out['content-length'] = String(body.length);
          res.writeHead(200, out);
          res.end(req.method === 'HEAD' ? undefined : body);
        });
      });
      up.on('error', () => {
        if (identityCall && !hold) failed(502, 'beta.app_unreachable');
        if (res.headersSent) return res.destroy();
        return page ? sendHold(req, res, 'closed', status()) : refuse(res, 502, 'beta app unreachable');
      });
      return up;
    };
    if (req.method === 'POST' && identityCallsOf(req.url).includes(OUTER_LOGIN_CALL)) {
      req.resume();
      const body = await outerLoginBody(req);
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(body.length);
      return void forward().end(body);
    }
    if (!viewer) {
      const up = forward();
      if (tap && tap.cls.allowReqBody && tap.method === 'POST') {
        tap.reqChunks = [];
        let reqSize = 0;
        req.on('data', (chunk) => {
          if (tap.reqTooLarge) return;
          reqSize += chunk.length;
          if (reqSize > REWIND_REQ_MAX_BYTES) {
            tap.reqTooLarge = true;
            tap.reqChunks = null;
            return;
          }
          tap.reqChunks.push(chunk);
        });
      }
      return void req.pipe(up);
    }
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
      if (!refusal && calls.length === 1 && calls[0] === SHORT_SIGN_UP_CALL)
        return void shortSignUpBody(req, body).then((asked) => {
          headers['content-length'] = String(asked.length);
          forward().end(asked);
        });
      if (!refusal) return void forward().end(body);
      failed(400, errorCodeOf(refusal));
      send(res, 400, 'application/json; charset=utf-8', refusal);
    });
  });
  server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    if (!APP_HOSTS.has(req.headers.host ?? ''))
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    await onlyProven(claimsOf, req);
    if (refusalOf(req)) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    if ((await doorOpen(pauseFile, () => socket.destroyed)) !== 'open') return;
    const upSocket = net.connect(upstream, '127.0.0.1', () => {
      const headers = appRequestHeaders(req.headers, { upgrade: true, peer: req.socket.remoteAddress });
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (const [k, v] of Object.entries(headers)) for (const one of [].concat(v)) lines.push(`${k}: ${one}`);
      upSocket.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) upSocket.write(head);
      upSocket.pipe(socket).pipe(upSocket);
    });
    upSocket.on('error', () => socket.destroy());
    socket.on('close', () => upSocket.destroy());
  });
  server.closeRewind = async () => {
    stopRewindTimers();
    if (activeWorker?.close) await activeWorker.close();
  };
  server.flushRewind = async () => {
    if (activeWorker?.flush) return activeWorker.flush();
    return { ok: true };
  };
  server.on('close', () => {
    stopRewindTimers();
    if (ownedWorker?.close) void ownedWorker.close();
  });
  return server;
}

const LOOPBACK_ORIGIN_RE = /http:\/\/(?:localhost|127\.0\.0\.1):6210/g;

export function frontMail({
  upstream = MAIL.upstream,
  tunnelFile = path.join(os.homedir(), '.cloudflared', 'intafaced-beta.yml'),
  certs = fetchCerts,
} = {}) {
  const claimsOf = provenClaims({ app: accessAppReader(tunnelFile, MAIL_PUBLIC_HOST), certs });
  return http.createServer(async (req, res) => {
    if (!MAIL_HOSTS.has(req.headers.host ?? '')) return refuse(res, 403, 'forbidden host');
    await onlyProven(claimsOf, req);
    if (res.destroyed) return;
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

export function frontJoin({ upstream = JOIN.upstream, dir = LIVE_DIR, invitedFile = path.join(dir, 'invited.json'), cacheMs = 1000 } = {}) {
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

/** The entrance that takes no seat at the outer login, in the look of our own pages. Shut until its file says otherwise. */
export const frontDoor = ({ to = APP.listen, ...options } = {}) =>
  createDoor({
    to,
    as: { host: APP_PUBLIC_HOST, origin: PUBLIC_ORIGIN },
    style: `${manropeOnceInstalled()}${HOLD_STYLE}`,
    mark: LOCKUP || undefined,
    ...options,
  });

/** A room that takes a new version is away for seconds. Away for longer, it is down, and whoever asks is told so at once. */
const ROOM_AWAY_MS = 15_000;
/** Waits before anything is sent until something stands on that port, or until it has been away for too long, or whoever asked is `gone`. */
function waitsForLine(port, awayMs) {
  let since = null;
  const stands = () =>
    new Promise((resolve) => {
      const line = net.connect(port, '127.0.0.1');
      line.once('connect', () => (line.destroy(), resolve(true)));
      line.once('error', () => resolve(false));
    });
  return async (gone) => {
    while (!gone()) {
      if (await stands()) return void (since = null);
      since ??= Date.now();
      if (Date.now() - since >= awayMs) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
}

/**
 * A page beside the app (beta-rooms-list.mjs), for the beta's guests only: whoever the outer login names and nobody has revoked. The login's
 * own signature proves the name here as well, so nothing hangs on how the tunnel is set, and a name its settings don't tie to a login is
 * served to nobody. The service sees the public name, the caller's own address, and nothing of the login.
 *
 * Its pages have the app's Feedback button too, and what is sent from there goes to the same inbox under the page's name. Nothing of it reaches
 * the service.
 */
export function frontRoom(
  room,
  {
    upstream = room.port,
    dir = LIVE_DIR,
    invitedFile = path.join(dir, 'invited.json'),
    tunnelFile = path.join(os.homedir(), '.cloudflared', 'intafaced-beta.yml'),
    cacheMs = 1000,
    awayMs = ROOM_AWAY_MS,
    certs,
    onTold = () => {},
  } = {},
) {
  refuseLiveFilesUnderTest({ invitedFile });
  const refusalOf = refusalFrom(statusReader(invitedFile, cacheMs));
  const tunnel = textReader(tunnelFile, cacheMs);
  const login = () => accessAppOf(tunnel() ?? '', room.host);
  const claimsOf = provenClaims({ app: login, certs });
  const lineStands = waitsForLine(upstream, awayMs);
  const publicOrigin = `https://${room.host}`;
  const site = { upstreamHost: room.host, upstreamOrigin: publicOrigin };
  // The inbox lies where the list of guests does.
  const tell = tellDoor({ root: path.dirname(invitedFile), arrived: () => onTold() });
  return http.createServer(async (req, res) => {
    const no = (status, words) => {
      req.resume();
      refuse(res, status, words);
    };
    if (req.headers.host !== room.host) return no(403, 'forbidden host');
    if (login() === null) return no(503, 'This page has no guest list yet, so it is open to nobody.');
    const refused = refusalOf(req);
    if (refused) {
      req.resume();
      return send(res, ...refused);
    }
    const claims = await claimsOf(req.headers);
    if (res.destroyed) return;
    // A person's address, or the name of one of our own checks that the login let in.
    const who = viewerToken(claims?.email);
    if (!who && !claims?.common_name) return no(403, 'sign in through the beta login first');
    const [pathname] = req.url.split('?');
    if (pathname === TELL_SCRIPT_PATH) {
      req.resume();
      return send(res, 200, 'text/javascript; charset=utf-8', TELL_SCRIPT, { 'cache-control': 'public, max-age=31536000, immutable' });
    }
    if (pathname === TELL_PATH || pathname.startsWith(`${TELL_PATH}/`)) {
      if (!who) return no(403, 'no viewer');
      return void tell.handle(req, res, {
        viewer: who,
        email: personIn(claims),
        version: null,
        beside: room.host,
        origins: [publicOrigin],
      });
    }
    const headers = appRequestHeaders(req.headers, { peer: req.socket.remoteAddress, site, publicOrigin });
    headers['x-forwarded-proto'] = 'https';
    // With these our own services say who they are to each other. Nobody outside may.
    for (const name of Object.keys(headers)) if (name.toLowerCase().startsWith('x-intafaced-')) delete headers[name];
    await lineStands(() => res.destroyed);
    if (res.destroyed) return;
    const up = http.request({ host: '127.0.0.1', port: upstream, method: req.method, path: req.url, headers }, (ur) => {
      const out = responseHeaders(ur, [], publicOrigin, { secureCookies: true });
      ur.on('error', () => res.destroy());
      const isPage = who && req.method === 'GET' && ur.statusCode === 200 && /^text\/html\b/.test(ur.headers['content-type'] ?? '');
      if (!isPage || ur.headers['content-encoding']) {
        res.writeHead(ur.statusCode ?? 502, out);
        return void ur.pipe(res);
      }
      const chunks = [];
      ur.on('data', (c) => chunks.push(c));
      ur.on('end', () => {
        const body = Buffer.from(withTell(Buffer.concat(chunks).toString('utf8')), 'utf8');
        out['content-length'] = String(body.length);
        delete out.etag;
        // The pictures somebody adds are shown to them out of their own browser's memory. Nothing else of the page's own rules is touched.
        const rules = out['content-security-policy'];
        if (typeof rules === 'string') out['content-security-policy'] = rules.replace(/\bimg-src [^;]*/, '$& blob:');
        res.writeHead(200, out);
        res.end(body);
      });
    });
    up.on('error', () => (res.headersSent ? res.destroy() : no(502, `${room.is} isn't up right now. Try again in a minute.`)));
    res.on('close', () => up.destroy());
    req.on('error', () => up.destroy());
    req.pipe(up);
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const app = frontApp({ onTold: () => startWork() });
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
  // Whatever goes wrong with one of these ends here: the app's own front stays up.
  const door = frontDoor();
  door.on('error', (err) => console.error(`front door: ${err.message}`));
  door.listen(DOOR_LISTEN, '127.0.0.1', () => console.error(`front: our own entrance on 127.0.0.1:${DOOR_LISTEN}`));
  for (const room of ROOMS.filter(({ host }) => host)) {
    const page = frontRoom(room, { onTold: () => startWork() });
    page.on('error', (err) => console.error(`front ${room.name}: ${err.message}`));
    page.listen(room.listen, '127.0.0.1', () => console.error(`front: ${room.name} on 127.0.0.1:${room.listen} -> ${room.port}`));
  }
}
