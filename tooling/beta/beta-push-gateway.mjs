#!/usr/bin/env node
/**
 * Beta-only local Web Push (RFC 8030 / 8291 / 8292) gateway speaking svc-notify's HTTP push contract.
 * Approved by owner for closed-app urgent warnings (project-state decision PR #5728).
 *
 * Security invariants:
 * - Listens ONLY on 127.0.0.1 (never exposed off-box). `--inside` is for a container on a host (tooling/host/host.yml): it listens on that
 *   container's own network, which has no published port, and still wants the bearer token.
 * - Uses maintained `web-push` for RFC 8291 AES-128-GCM encryption and RFC 8292 VAPID ES256 signing.
 * - Generates its VAPID keypair + bearer token once on disk with mode 0600; never prints or logs secrets.
 * - Closed allowlist of browser push hosts (Google, Mozilla, Apple, Microsoft) over HTTPS:443 only,
 *   plus public-IP DNS verification and zero redirect following (prevents SSRF & DNS rebinding).
 * - Deduplicates on Idempotency-Key across retries and restarts so the same key never sends twice.
 * - Encrypts the text a screen shows and nothing else ({ title, body, href, full, calm, tag }); never user or account metadata.
 * - Returns HTTP 410 on upstream 404/410 so svc-notify deletes dead subscriptions automatically.
 */
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PUSH_GATEWAY_PORT = 6295;
const LOOPBACK_HOST = '127.0.0.1';
const MAX_BODY_BYTES = 16 * 1024;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 8_000;
const VAPID_SUBJECT = 'mailto:beta-push@intafaced.com';

let webPushModulePromise = null;
function loadWebPush() {
  webPushModulePromise ??= import('web-push');
  return webPushModulePromise;
}
const IDEMPOTENCY_KEY_RE = /^[\x21-\x7e]{1,256}$/;
const B64URL_KEY_RE = /^[A-Za-z0-9_-]{16,256}$/;
const RELATIVE_HREF_RE = /^\/(?!\/|\\)/;

/** So long a push service keeps a message for a phone that is off or without net. A code is no use any more once it has run out. */
const KEPT_FOR_S = 3 * 86_400;
const CODE_KEPT_FOR_S = 15 * 60;

/** What a phone is told: the same list as `PHONE_KINDS` in `services/svc-notify/src/channels/channel.ts`, and the test compares the two. */
export const ALLOWED_PUSH_KINDS = new Set([
  'notify.channel.verify',
  'trade.urgent.forced_close',
  'trade.urgent.no_stop',
  'trade.urgent.part_stop',
  'trade.urgent.late_stop',
  'trade.urgent.unwatched',
  'trade.urgent.walk_away',
  'trade.urgent.loan',
  'trade.urgent.loan_sold',
  'trade.urgent.order_stays',
  'trade.exit_failed.stop_loss',
  'trade.exit_failed.take_profit',
  'trade.position.liquidated',
  'trade.risk.margin',
  'trade.risk.margin_call',
  'trade.risk.liquidation',
  // Urgent and about their own account (project-state decision PR #6092).
  'bank.bill.missed',
  'bank.bill.new_payee',
  'bank.shop.other_number',
  'bank.shop.refund_asked',
  'money.card_asks',
  'money.guard.higher_limit',
  // Where a seller's sales go, only to that seller (project-state decision PR #6092).
  'money.guard.paid_into_asked',
  'money.guard.paid_into_counts',
  // Only to the owner of the account (project-state decision PR #6092). A friend's or an heir's warning has another name and is refused here (project-state#5944).
  'protocol.protected_account.own.payment_asked',
  'protocol.protected_account.own.leave_asked',
  'protocol.protected_account.own.change_asked',
  'protocol.protected_account.own.friend_agreed',
  'protocol.protected_account.own.daily_changed',
  'protocol.protected_account.own.allowance_given',
  'protocol.protected_account.own.all_stopped',
  'protocol.protected_account.own.owner_named',
  'protocol.protected_account.own.owner_overruled',
  'protocol.protected_account.own.claim_stopped',
  'protocol.protected_account.own.owner_changed',
  'protocol.protected_account.own.heir_waits',
  'protocol.protected_account.own.unfollowed',
  'protocol.protected_account.own.own_account',
  'trade.fill',
  'trade.wait.ready',
  'trade.wait.ended',
  'alert.price.crossed',
  'alert.funding.crossed',
  'alert.watch.crossed',
  'alert.scan.matched',
]);

/** Closed allowlist of official browser push vendor hosts (Google, Mozilla, Apple, Microsoft). */
const EXACT_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'jmt17.google.com', // Google's official FCM Web Push host used by Brave/Chromium
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
  'api.push.apple.com',
]);

const SUBDOMAIN_PUSH_PATTERNS = [
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.push\.services\.mozilla\.com$/,
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.push\.apple\.com$/,
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.notify\.windows\.com$/,
];

export function isAllowedPushHostname(rawHostname) {
  if (typeof rawHostname !== 'string' || rawHostname.length === 0 || rawHostname.length > 253) return false;
  if (rawHostname.endsWith('.') || rawHostname.startsWith('.') || rawHostname.includes('..')) return false;
  const host = rawHostname.toLowerCase();
  if (net.isIP(host) !== 0) return false;
  if (EXACT_PUSH_HOSTS.has(host)) return true;
  return SUBDOMAIN_PUSH_PATTERNS.some((re) => re.test(host));
}

export function parsePushEndpoint(rawEndpoint) {
  if (typeof rawEndpoint !== 'string' || rawEndpoint.length < 12 || rawEndpoint.length > 2048) return null;
  let url;
  try {
    url = new URL(rawEndpoint);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.port !== '') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (!isAllowedPushHostname(url.hostname)) return null;
  if (!url.pathname || url.pathname === '/') return null;
  return url;
}

export function parsePushSubscription(rawTo) {
  if (typeof rawTo !== 'string' || rawTo.length < 20 || rawTo.length > 4096) return null;
  let parsed;
  try {
    parsed = JSON.parse(rawTo);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const url = parsePushEndpoint(parsed.endpoint);
  if (!url) return null;
  const keys = parsed.keys;
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return null;
  if (typeof keys.p256dh !== 'string' || !B64URL_KEY_RE.test(keys.p256dh)) return null;
  if (typeof keys.auth !== 'string' || !B64URL_KEY_RE.test(keys.auth)) return null;
  return {
    endpoint: url.href,
    url,
    keys: {
      p256dh: keys.p256dh,
      auth: keys.auth,
    },
  };
}

function isPublicIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT RFC 6598
  if (a === 169 && b === 254) return false; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // Private RFC 1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF / TEST-NET-1
  if (a === 192 && b === 168) return false; // Private RFC 1918
  if (a === 198 && (b === 18 || b === 19)) return false; // Benchmarking RFC 2544
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // Multicast + reserved + broadcast
  return true;
}

function expandIpv6(ip) {
  const lower = ip.toLowerCase().split('%')[0];
  if (lower.includes('.')) {
    const lastColon = lower.lastIndexOf(':');
    const v4 = lower.slice(lastColon + 1);
    const octets = v4.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    return expandIpv6(`${lower.slice(0, lastColon)}:${hi}:${lo}`);
  }
  const halves = lower.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = halves.length === 2 ? 8 - left.length - right.length : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const groups = [...left, ...Array(missing).fill('0'), ...right];
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : -1));
  return nums.some((n) => n < 0) ? null : nums;
}

export function isPublicIp(rawAddress) {
  if (typeof rawAddress !== 'string') return false;
  const family = net.isIP(rawAddress);
  if (family === 4) return isPublicIpv4(rawAddress);
  if (family !== 6) return false;
  const g = expandIpv6(rawAddress);
  if (!g) return false;
  // :: (unspecified) and ::1 (loopback)
  if (g.slice(0, 7).every((x) => x === 0) && (g[7] === 0 || g[7] === 1)) return false;
  // IPv4-mapped ::ffff:0:0/96 or NAT64 well-known prefix 64:ff9b::/96
  const isV4Mapped = g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff;
  const isNat64 = g[0] === 0x0064 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0);
  if (isV4Mapped || isNat64) {
    const v4 = `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
    return isPublicIpv4(v4);
  }
  // ULA fc00::/7
  if ((g[0] & 0xfe00) === 0xfc00) return false;
  // Link-local fe80::/10
  if ((g[0] & 0xffc0) === 0xfe80) return false;
  // Multicast ff00::/8
  if ((g[0] & 0xff00) === 0xff00) return false;
  // Documentation 2001:db8::/32, Teredo 2001::/32, Benchmarking 2001:2::/48, 6to4 2002::/16
  if (g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] === 0x0000 || (g[1] === 0x0002 && g[2] === 0x0000))) return false;
  if (g[0] === 0x2002) return false;
  // Only allow global unicast 2000::/3
  return (g[0] & 0xe000) === 0x2000;
}

function hasControlChar(value) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

const textOf = ({ title, body }) => ({
  title: typeof title === 'string' ? title.trim().slice(0, 200) : '',
  body: typeof body === 'string' ? body.trim().slice(0, 500) : '',
});

const isMoment = (at) => Number.isSafeInteger(at) && at > 0;

/**
 * What the device gets: the text, a safe address in our own app, and whether it can wait while somebody is looking at the app (`calm`).
 * A message with amounts carries them only in `full`: a device shows that one when it knows that its owner shows amounts (`push-sw.js`),
 * and in every doubt the text without them.
 */
export function buildWirePayload({ title, body, quiet, calm, tag, at, moment, data }) {
  const full = textOf({ title, body });
  const without = quiet && typeof quiet === 'object' ? textOf(quiet) : null;
  const rawHref = data && typeof data === 'object' ? data.href : null;
  const safeHref =
    typeof rawHref === 'string' && RELATIVE_HREF_RE.test(rawHref) && !hasControlChar(rawHref) && rawHref.length <= 512 ? rawHref : null;
  return {
    ...(without ?? full),
    ...(safeHref ? { href: safeHref } : {}),
    ...(without ? { full } : {}),
    ...(calm === true ? { calm: true } : {}),
    // A phone that was off shows it later, and then says when it happened (`push-sw.js`).
    ...(isMoment(at) ? { at } : {}),
    // A time that the text names in UTC. The device writes its own there. Only words that stand in the text already travel, so it can't say anything new.
    ...(isMoment(moment?.at) && typeof moment.text === 'string' && moment.text && full.body.includes(moment.text)
      ? { moment: { text: moment.text, at: moment.at } }
      : {}),
    ...(typeof tag === 'string' &&
    /^(?:order:[0-9a-f]{16}|forced(?::[23])?|unprotected|unwatched:\d{1,9}|away:\d{1,9}|one-line:loan:near(?::[23])?|loan-sold:\d{1,9})$/.test(
      tag,
    )
      ? { tag }
      : {}),
  };
}

function writeFile0600(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, filePath);
  fs.chmodSync(filePath, 0o600);
}

export async function ensurePushSecrets(
  filePath,
  {
    generateKeys = async () => (await loadWebPush()).generateVAPIDKeys(),
    mintToken = () => crypto.randomBytes(32).toString('base64url'),
    subject = VAPID_SUBJECT,
  } = {},
) {
  let existing = null;
  try {
    existing = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {}
  if (
    existing &&
    typeof existing === 'object' &&
    typeof existing.publicKey === 'string' &&
    B64URL_KEY_RE.test(existing.publicKey) &&
    typeof existing.privateKey === 'string' &&
    B64URL_KEY_RE.test(existing.privateKey) &&
    typeof existing.token === 'string' &&
    existing.token.length >= 32
  ) {
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {}
    return {
      publicKey: existing.publicKey,
      privateKey: existing.privateKey,
      token: existing.token,
      subject: typeof existing.subject === 'string' && existing.subject.startsWith('mailto:') ? existing.subject : subject,
    };
  }
  const { publicKey, privateKey } = await generateKeys();
  const next = {
    publicKey,
    privateKey,
    token: mintToken(),
    subject,
    createdAt: new Date().toISOString(),
  };
  writeFile0600(filePath, `${JSON.stringify(next, null, 2)}\n`);
  return {
    publicKey: next.publicKey,
    privateKey: next.privateKey,
    token: next.token,
    subject: next.subject,
  };
}

export class PushIdempotencyStore {
  constructor(filePath = null, { now = () => Date.now() } = {}) {
    this.filePath = filePath;
    this.now = now;
    // Key -> { id, state: 'pending' | 'accepted', at }. Never expires so a key never sends twice.
    this.records = new Map();
    this.inFlight = new Map();
    if (filePath) this.#load();
  }

  #load() {
    let rawBuf;
    try {
      rawBuf = fs.readFileSync(this.filePath);
    } catch (err) {
      if (err && typeof err === 'object' && err.code === 'ENOENT') return;
      // Fail closed on journal permission/IO errors so we never start empty and duplicate sends.
      throw err;
    }
    if (rawBuf.length === 0) return;

    // Repair any torn final line (without trailing newline) from an interrupted crash before appending again.
    let validLen = rawBuf.length;
    if (rawBuf[rawBuf.length - 1] !== 0x0a) {
      const lastNl = rawBuf.lastIndexOf(0x0a);
      validLen = lastNl >= 0 ? lastNl + 1 : 0;
      const fd = fs.openSync(this.filePath, 'r+');
      try {
        fs.ftruncateSync(fd, validLen);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      rawBuf = rawBuf.subarray(0, validLen);
    }

    const lines = rawBuf.toString('utf8').split('\n');
    for (let i = 0; i < lines.length - 1; i++) {
      const line = lines[i];
      if (!line) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch (err) {
        throw new Error(`corrupt push idempotency journal line ${i + 1}: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (!entry || typeof entry !== 'object' || typeof entry.key !== 'string' || entry.key.length === 0) {
        throw new Error(`invalid push idempotency journal record on line ${i + 1}`);
      }
      if (entry.state === 'failed') {
        this.records.delete(entry.key);
      } else if (
        (entry.state === 'pending' || entry.state === 'accepted' || entry.state === undefined) &&
        typeof entry.id === 'string' &&
        typeof entry.at === 'number'
      ) {
        this.records.set(entry.key, {
          id: entry.id,
          state: entry.state === 'pending' ? 'pending' : 'accepted',
          at: entry.at,
        });
      } else {
        throw new Error(`unrecognized push idempotency journal state on line ${i + 1}`);
      }
    }
  }

  #appendDurable(entry) {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const buf = Buffer.from(`${JSON.stringify(entry)}\n`, 'utf8');
    const fd = fs.openSync(this.filePath, 'a', 0o600);
    try {
      let offset = 0;
      while (offset < buf.length) {
        const written = fs.writeSync(fd, buf, offset, buf.length - offset);
        if (written <= 0) throw new Error('short write to push idempotency journal');
        offset += written;
      }
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {}
  }

  getAccepted(key) {
    const hit = this.records.get(key);
    return hit && hit.state === 'accepted' ? hit.id : null;
  }

  async runOnce(key, work) {
    const active = this.inFlight.get(key);
    if (active) return active;

    const prior = this.records.get(key);
    if (prior) {
      if (prior.state === 'accepted') {
        return { status: 200, body: { id: prior.id, deduplicated: true } };
      }
      // Delivery outcome of the prior attempt was indeterminate (timeout / 5xx / crash): never send a second push,
      // and never falsely claim confirmed acceptance. 409 is terminal (non-retryable) in svc-notify.
      return { status: 409, body: { error: 'delivery_outcome_unknown', id: prior.id } };
    }

    // Durably reserve BEFORE calling the browser push host so a crash mid-send never duplicates.
    const reservationId = crypto.randomUUID();
    const at = this.now();
    this.records.set(key, { id: reservationId, state: 'pending', at });
    this.#appendDurable({ key, id: reservationId, state: 'pending', at });

    const promise = (async () => {
      try {
        const result = await work(reservationId);
        if (result.accepted) {
          const finalId = result.id ?? reservationId;
          const acceptedAt = this.now();
          this.records.set(key, { id: finalId, state: 'accepted', at: acceptedAt });
          this.#appendDurable({ key, id: finalId, state: 'accepted', at: acceptedAt });
        } else if (result.definitelyUnsent) {
          // Upstream explicitly refused before accepting (4xx client/gone/rate-limit or pre-connect DNS/validation error).
          this.records.delete(key);
          this.#appendDurable({ key, state: 'failed', at: this.now() });
        }
        // Ambiguous outcomes (5xx / timeout / socket drop / process crash) stay `pending` so retries never send twice.
        return result.response;
      } finally {
        this.inFlight.delete(key);
      }
    })();
    this.inFlight.set(key, promise);
    return promise;
  }
}

export async function sendEncryptedWebPush({
  subscription,
  wirePayload,
  vapid,
  urgency = 'high',
  ttlSeconds = KEPT_FOR_S,
  timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
  lookup = (hostname) => dns.lookup(hostname, { all: true, verbatim: true }),
  requestImpl = https.request,
}) {
  const parsed = typeof subscription === 'string' ? parsePushSubscription(subscription) : subscription;
  if (!parsed || !parsed.url) return { ok: false, code: 'endpoint_not_allowed', status: 422, definitelyUnsent: true };

  let records;
  try {
    records = await lookup(parsed.url.hostname);
  } catch {
    return { ok: false, code: 'dns_failed', status: 502, retryable: true, definitelyUnsent: true };
  }
  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, code: 'dns_failed', status: 502, retryable: true, definitelyUnsent: true };
  }
  for (const rec of records) {
    if (!isPublicIp(rec.address)) {
      return { ok: false, code: 'non_public_ip', status: 422, definitelyUnsent: true };
    }
  }
  const pinned = records[0];

  let details;
  try {
    const { generateRequestDetails } = await loadWebPush();
    details = generateRequestDetails({ endpoint: parsed.endpoint, keys: parsed.keys }, JSON.stringify(wirePayload), {
      vapidDetails: {
        subject: vapid.subject,
        publicKey: vapid.publicKey,
        privateKey: vapid.privateKey,
      },
      TTL: ttlSeconds,
      urgency,
      contentEncoding: 'aes128gcm',
    });
  } catch {
    return { ok: false, code: 'encryption_failed', status: 422, definitelyUnsent: true };
  }

  const endpointUrl = new URL(details.endpoint);
  const pinnedLookup = (_hostname, options, cb) => {
    const callback = typeof options === 'function' ? options : cb;
    if (options && typeof options === 'object' && options.all) {
      callback(null, [{ address: pinned.address, family: pinned.family }]);
    } else {
      callback(null, pinned.address, pinned.family);
    }
  };

  return await new Promise((resolve) => {
    const req = requestImpl(
      {
        protocol: 'https:',
        hostname: endpointUrl.hostname,
        port: 443,
        path: `${endpointUrl.pathname}${endpointUrl.search}`,
        method: details.method || 'POST',
        headers: details.headers,
        servername: endpointUrl.hostname,
        lookup: pinnedLookup,
        timeout: timeoutMs,
      },
      (res) => {
        // Consume response body bounded so sockets close cleanly; never follow redirects or log bodies.
        let bytes = 0;
        res.on('data', (chunk) => {
          bytes += chunk.length;
          if (bytes > 8192) res.destroy();
        });
        res.on('end', () => {
          const status = res.statusCode ?? 502;
          if (status >= 200 && status < 300) {
            const id = crypto.randomUUID();
            resolve({ ok: true, status, id });
          } else if (status === 404 || status === 410) {
            resolve({ ok: false, gone: true, status: 410, upstreamStatus: status, definitelyUnsent: true });
          } else if (status === 429) {
            resolve({ ok: false, retryable: true, status: 429, upstreamStatus: status, definitelyUnsent: true });
          } else if (status >= 500) {
            // 5xx (especially 502/504) is ambiguous: upstream may have already accepted or queued delivery.
            resolve({ ok: false, retryable: true, status: 502, upstreamStatus: status, definitelyUnsent: false });
          } else {
            resolve({ ok: false, retryable: false, status: 422, upstreamStatus: status, definitelyUnsent: true });
          }
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, retryable: true, status: 504, code: 'upstream_timeout' });
    });
    req.on('error', () => {
      resolve({ ok: false, retryable: true, status: 502, code: 'upstream_network_error' });
    });
    if (details.body) req.write(details.body);
    req.end();
  });
}

function bearerMatches(header, expectedToken) {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice('Bearer '.length), 'utf8');
  const want = Buffer.from(expectedToken, 'utf8');
  if (given.length !== want.length) return false;
  return crypto.timingSafeEqual(given, want);
}

function readBoundedJson(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooBig = true;
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) return resolve({ ok: false, status: 413, error: 'payload_too_large' });
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return resolve({ ok: false, status: 400, error: 'invalid_json' });
        }
        resolve({ ok: true, value: parsed });
      } catch {
        resolve({ ok: false, status: 400, error: 'invalid_json' });
      }
    });
    req.on('error', () => resolve({ ok: false, status: 400, error: 'read_failed' }));
  });
}

export function createPushGatewayServer({
  secrets,
  dedupStore = new PushIdempotencyStore(null),
  sendPush = (args) => sendEncryptedWebPush(args),
  log = () => {},
}) {
  const sendJson = (res, status, payload) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(payload));
  };

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];
    if (req.method === 'GET' && urlPath === '/health') {
      return sendJson(res, 200, { ok: true });
    }
    if (req.method !== 'POST' || urlPath !== '/push') {
      return sendJson(res, 404, { error: 'not_found' });
    }
    if (!bearerMatches(req.headers.authorization, secrets.token)) {
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    const idempotencyKey = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim() : '';
    if (!IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
      return sendJson(res, 400, { error: 'idempotency_key_required' });
    }

    const bodyRes = await readBoundedJson(req);
    if (!bodyRes.ok) return sendJson(res, bodyRes.status, { error: bodyRes.error });

    const { channel, kind, to, title, body, quiet, calm, tag, at, moment, severity, data } = bodyRes.value;
    if (channel !== 'push' || typeof title !== 'string' || typeof body !== 'string') {
      return sendJson(res, 400, { error: 'invalid_push_request' });
    }
    if (typeof kind !== 'string' || !ALLOWED_PUSH_KINDS.has(kind)) {
      log('push rejected=kind_not_allowed');
      return sendJson(res, 422, { error: 'kind_not_allowed' });
    }

    const subscription = parsePushSubscription(to);
    if (!subscription) {
      log('push rejected=endpoint_not_allowed');
      return sendJson(res, 422, { error: 'endpoint_not_allowed' });
    }

    const wirePayload = buildWirePayload({ title, body, quiet, calm, tag, at, moment, data });
    const urgency = severity === 'critical' || severity === 'action' ? 'high' : 'normal';

    const outcome = await dedupStore.runOnce(idempotencyKey, async () => {
      const sent = await sendPush({
        subscription,
        wirePayload,
        vapid: {
          subject: secrets.subject,
          publicKey: secrets.publicKey,
          privateKey: secrets.privateKey,
        },
        urgency,
        ttlSeconds: kind === 'notify.channel.verify' ? CODE_KEPT_FOR_S : KEPT_FOR_S,
      });
      if (sent.ok) {
        log(`push status=${sent.status}`);
        return { accepted: true, id: sent.id, response: { status: 201, body: { id: sent.id } } };
      }
      if (sent.gone) {
        log(`push status=410 upstream=${sent.upstreamStatus ?? 410}`);
        return {
          accepted: false,
          definitelyUnsent: true,
          response: { status: 410, body: { error: 'subscription_gone', upstreamStatus: sent.upstreamStatus ?? 410 } },
        };
      }
      log(`push status=${sent.status} code=${sent.code ?? 'upstream_error'}`);
      return {
        accepted: false,
        definitelyUnsent: sent.definitelyUnsent === true,
        response: { status: sent.status, body: { error: sent.code ?? 'upstream_error' } },
      };
    });

    return sendJson(res, outcome.status, outcome.body);
  });
  server.headersTimeout = 5_000;
  server.requestTimeout = 15_000;
  return server;
}

function parseCliArgs(argv) {
  let secretsPath = null;
  let dedupPath = null;
  let port = DEFAULT_PUSH_GATEWAY_PORT;
  let host = LOOPBACK_HOST;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--secrets') secretsPath = argv[++i];
    else if (arg === '--dedup') dedupPath = argv[++i];
    else if (arg === '--port') port = Number(argv[++i]);
    else if (arg === '--inside') host = '0.0.0.0';
  }
  if (!secretsPath) throw new Error('--secrets <path> is required');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`invalid --port ${port}`);
  return { secretsPath: path.resolve(secretsPath), dedupPath: dedupPath ? path.resolve(dedupPath) : null, port, host };
}

const SELF = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  const { secretsPath, dedupPath, port, host } = parseCliArgs(process.argv.slice(2));
  const secrets = await ensurePushSecrets(secretsPath);
  const dedupStore = new PushIdempotencyStore(dedupPath);
  const log = (line) => process.stdout.write(`${new Date().toISOString()} ${line}\n`);
  const server = createPushGatewayServer({ secrets, dedupStore, log });
  server.on('error', (err) => {
    const code = err && typeof err === 'object' && 'code' in err ? err.code : 'listen_error';
    log(`beta-push-gateway failed to listen on ${host}:${port} code=${String(code)}`);
    process.exit(1);
  });
  server.listen(port, host, () => {
    log(`beta-push-gateway listening on ${host}:${port}`);
  });
  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
