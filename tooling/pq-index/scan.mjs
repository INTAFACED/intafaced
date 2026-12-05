#!/usr/bin/env node
/**
 * The post-quantum exposure index of trading venues (#12995): one scan of every venue in venues.json, written as one JSON
 * result. How each measure is read and scored is tooling/pq-index/METHOD.md.
 *
 * Every fact carries its source and the time it was read. A measure that can't be read is `not read` with the reason,
 * never a pass or a fail, and a venue with no scored measure read has no score.
 *
 * Usage:
 *   node tooling/pq-index/scan.mjs [--venues <file>] [--out <file>] [--min-read <n>]
 *     --venues    the venue list (default tooling/pq-index/venues.json)
 *     --out       where the result goes (default tooling/pq-index/results/<YYYY-MM-DD>.json, not committed)
 *     --min-read  exit 1 when fewer venues than this had at least one host read (default 0)
 *     --summary   also append a Markdown table of the result to this file (a workflow's $GITHUB_STEP_SUMMARY)
 *
 * The scan speaks TLS from this process (Node's own OpenSSL), so it needs a Node whose OpenSSL offers X25519MLKEM768
 * (OpenSSL 3.5 or later; Node 22.20+ bundles it). It refuses to start on one that doesn't, rather than report every venue
 * as refusing a group the client never offered. It trusts only the public root store bundled with Node: a path whose TLS
 * is intercepted (a corporate or sandbox egress gateway) fails verification and reads as `not read`, not as the venue.
 */
import tls from 'node:tls';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** The hybrid post-quantum key-exchange group (ML-KEM-768 with X25519), as OpenSSL names it. */
export const HYBRID_GROUP = 'X25519MLKEM768';
/** How long one handshake or one options read may take. */
export const TIMEOUT_MS = 10_000;

/** COSE algorithm ids of ML-DSA (draft-ietf-cose-dilithium): a passkey with one of them is post-quantum. */
export const PQ_COSE_ALGS = new Map([
  [-48, 'ML-DSA-44'],
  [-49, 'ML-DSA-65'],
  [-50, 'ML-DSA-87'],
]);

/** Certificate signature algorithm OIDs, and whether each is post-quantum (ML-DSA, FIPS 204; SLH-DSA, FIPS 205). */
export const SIGNATURE_OIDS = new Map([
  ['1.2.840.113549.1.1.5', { name: 'sha1WithRSAEncryption', postQuantum: false }],
  ['1.2.840.113549.1.1.10', { name: 'RSASSA-PSS', postQuantum: false }],
  ['1.2.840.113549.1.1.11', { name: 'sha256WithRSAEncryption', postQuantum: false }],
  ['1.2.840.113549.1.1.12', { name: 'sha384WithRSAEncryption', postQuantum: false }],
  ['1.2.840.113549.1.1.13', { name: 'sha512WithRSAEncryption', postQuantum: false }],
  ['1.2.840.10045.4.3.2', { name: 'ecdsa-with-SHA256', postQuantum: false }],
  ['1.2.840.10045.4.3.3', { name: 'ecdsa-with-SHA384', postQuantum: false }],
  ['1.2.840.10045.4.3.4', { name: 'ecdsa-with-SHA512', postQuantum: false }],
  ['1.3.101.112', { name: 'Ed25519', postQuantum: false }],
  ['1.3.101.113', { name: 'Ed448', postQuantum: false }],
  ['2.16.840.1.101.3.4.3.17', { name: 'ML-DSA-44', postQuantum: true }],
  ['2.16.840.1.101.3.4.3.18', { name: 'ML-DSA-65', postQuantum: true }],
  ['2.16.840.1.101.3.4.3.19', { name: 'ML-DSA-87', postQuantum: true }],
  ...[20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31].map((n) => [
    `2.16.840.1.101.3.4.3.${n}`,
    { name: `SLH-DSA (${n})`, postQuantum: true },
  ]),
]);

// --- DER: just enough to read a certificate's outer signatureAlgorithm ---------------------------------------------------

function derItem(buf, at) {
  const tag = buf[at];
  let len = buf[at + 1];
  let head = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n < 1 || n > 4) throw new Error('DER length out of range');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[at + 2 + i];
    head += n;
  }
  const start = at + head;
  if (tag === undefined || start + len > buf.length) throw new Error('DER item runs past the end');
  return { tag, start, end: start + len };
}

function oidText(bytes) {
  const parts = [];
  let v = 0;
  for (const b of bytes) {
    v = v * 128 + (b & 0x7f);
    if (!(b & 0x80)) {
      parts.push(v);
      v = 0;
    }
  }
  const first = parts.shift();
  const a = first < 80 ? Math.floor(first / 40) : 2;
  return [a, first - a * 40, ...parts].join('.');
}

/** The signatureAlgorithm of a DER certificate (RFC 5280: SEQUENCE { tbsCertificate, signatureAlgorithm, signature }). */
export function certSignatureAlgorithm(der) {
  const cert = derItem(der, 0);
  if (cert.tag !== 0x30) throw new Error('not a certificate: no outer SEQUENCE');
  const tbs = derItem(der, cert.start);
  const alg = derItem(der, tbs.end);
  if (alg.tag !== 0x30) throw new Error('not a certificate: no signatureAlgorithm SEQUENCE');
  const oid = derItem(der, alg.start);
  if (oid.tag !== 0x06) throw new Error('not a certificate: signatureAlgorithm holds no OID');
  const text = oidText(der.subarray(oid.start, oid.end));
  const known = SIGNATURE_OIDS.get(text);
  return { oid: text, name: known?.name ?? `unknown (${text})`, postQuantum: known?.postQuantum ?? false };
}

// --- TLS -------------------------------------------------------------------------------------------------------------------

/** Whether this process's OpenSSL can offer the hybrid group at all. */
export function clientOffersHybrid() {
  try {
    tls.createSecureContext({ ecdhCurve: HYBRID_GROUP });
    return true;
  } catch {
    return false;
  }
}

/**
 * One TLS handshake to host:port. Resolves { ok: true, socket facts } or { ok: false, code, message }; never rejects.
 * `opts.ca` defaults to Node's bundled public roots only; a test passes its own.
 */
export function handshake(host, { port = 443, groups, ca = tls.rootCertificates, timeoutMs = TIMEOUT_MS, connectHost } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r, s) => {
      if (settled) return;
      settled = true;
      s?.destroy();
      resolve(r);
    };
    const socket = tls.connect({
      host: connectHost ?? host,
      port,
      servername: host,
      ca,
      rejectUnauthorized: true,
      minVersion: groups === HYBRID_GROUP ? 'TLSv1.3' : undefined,
      ...(groups ? { ecdhCurve: groups } : {}),
      ALPNProtocols: ['http/1.1'],
    });
    socket.setTimeout(timeoutMs, () => done({ ok: false, code: 'TIMEOUT', message: `no handshake within ${timeoutMs} ms` }, socket));
    socket.once('secureConnect', () => {
      const peer = socket.getPeerCertificate(false);
      done(
        { ok: true, protocol: socket.getProtocol(), raw: peer?.raw ?? null, issuer: peer?.issuer?.O ?? peer?.issuer?.CN ?? null },
        socket,
      );
    });
    socket.once('error', (e) => done({ ok: false, code: e.code ?? 'ERROR', message: String(e.message).split('\n')[0] }, socket));
  });
}

/** A failed hybrid-only handshake that ended in a TLS alert or a TLS-layer error is the server refusing the group. */
export const isTlsRefusal = (r) => !r.ok && String(r.code).startsWith('ERR_SSL_');

/**
 * One host: a default handshake (does it answer, and with which certificate), then one offering the hybrid group alone.
 * `opts` reach handshake() (a test points them at its own server).
 */
export async function scanHost(host, role, opts = {}) {
  const at = new Date().toISOString();
  const source = `TLS handshake to ${host}:${opts.port ?? 443}`;
  const base = await handshake(host, opts);
  if (!base.ok) {
    return {
      host,
      role,
      at,
      source,
      read: false,
      reason: `${base.code}: ${base.message}`,
      keyExchange: { hybrid: 'not read' },
      certificate: null,
    };
  }
  let certificate;
  try {
    certificate = { ...certSignatureAlgorithm(base.raw), issuer: base.issuer };
  } catch (e) {
    certificate = { notRead: `certificate unreadable: ${e.message}` };
  }
  const hybrid = await handshake(host, { ...opts, groups: HYBRID_GROUP });
  const keyExchange = hybrid.ok
    ? { hybrid: 'accepts', group: HYBRID_GROUP, protocol: hybrid.protocol }
    : isTlsRefusal(hybrid)
      ? { hybrid: 'refuses', detail: `${hybrid.code}: ${hybrid.message}` }
      : { hybrid: 'not read', detail: `${hybrid.code}: ${hybrid.message}` };
  return { host, role, at, source, read: true, protocol: base.protocol, keyExchange, certificate };
}

// --- WebAuthn registration options -------------------------------------------------------------------------------------

/** Whether a WebAuthn registration options answer lists an ML-DSA algorithm in pubKeyCredParams. */
export function passkeyFromOptions(options) {
  const params = options?.publicKey?.pubKeyCredParams ?? options?.pubKeyCredParams;
  if (!Array.isArray(params)) return { status: 'not read', reason: 'the answer holds no pubKeyCredParams' };
  const algs = params.map((p) => Number(p?.alg)).filter(Number.isInteger);
  const pq = algs.filter((a) => PQ_COSE_ALGS.has(a));
  return {
    status: pq.length ? 'pass' : 'fail',
    value: pq.length
      ? `accepts ${pq.map((a) => `${PQ_COSE_ALGS.get(a)} (${a})`).join(', ')}`
      : `no ML-DSA algorithm offered (COSE ${algs.join(', ')})`,
    algs,
  };
}

async function readPasskeyOptions(url, fetchImpl = fetch) {
  const at = new Date().toISOString();
  if (!url)
    return { status: 'not read', reason: 'no public WebAuthn registration options endpoint is configured for this venue', date: at };
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
    if (!res.ok) return { status: 'not read', reason: `HTTP ${res.status}`, source: url, date: at };
    return { ...passkeyFromOptions(await res.json()), source: url, date: at };
  } catch (e) {
    return { status: 'not read', reason: String(e.message), source: url, date: at };
  }
}

// --- docs facts and scoring --------------------------------------------------------------------------------------------

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A fact from a venue's public docs: null is not read; anything else must carry a URL source and a YYYY-MM-DD date. */
export function docsFact(venueId, name, fact) {
  if (fact == null) return { status: 'not read', reason: "not yet read from the venue's public docs" };
  if (typeof fact.source !== 'string' || !fact.source.startsWith('https://') || !DATE.test(String(fact.date))) {
    throw new Error(`venues.json: ${venueId}.facts.${name} needs an https source and a YYYY-MM-DD date`);
  }
  if (name === 'accountSignature') {
    if (typeof fact.scheme !== 'string' || typeof fact.postQuantum !== 'boolean') {
      throw new Error(`venues.json: ${venueId}.facts.accountSignature needs scheme (text) and postQuantum (true or false)`);
    }
    return { status: fact.postQuantum ? 'pass' : 'fail', value: fact.scheme, source: fact.source, date: fact.date };
  }
  if (typeof fact.published !== 'boolean' || (fact.published && typeof fact.link !== 'string')) {
    throw new Error(`venues.json: ${venueId}.facts.roadmap needs published (true or false) and, when published, its link`);
  }
  return {
    status: fact.published ? 'pass' : 'fail',
    value: fact.published
      ? `published: ${fact.link}${fact.roadmapDate ? ` (dated ${fact.roadmapDate})` : ''}`
      : 'no published post-quantum roadmap found',
    source: fact.source,
    date: fact.date,
  };
}

/** The certificate measure over a venue's hosts: pass only when every host read signs post-quantum. */
export function certificateMeasure(hosts) {
  const read = hosts.filter((h) => h.read && h.certificate && !h.certificate.notRead);
  if (!read.length) return { status: 'not read', reason: "no host's certificate was read" };
  const algs = [...new Set(read.map((h) => h.certificate.name))];
  return {
    status: read.every((h) => h.certificate.postQuantum) ? 'pass' : 'fail',
    value: algs.join(', '),
    source: read.map((h) => h.source).join('; '),
    date: read[0].at,
  };
}

/** Key exchange is reported, not scored (every venue scanned on 4 Dec 2026 accepted the hybrid group). */
export function keyExchangeReport(hosts) {
  const read = hosts.filter((h) => h.keyExchange.hybrid !== 'not read');
  if (!read.length) return { status: 'not read', scored: false, reason: "no host's key exchange was read" };
  const accepts = read.filter((h) => h.keyExchange.hybrid === 'accepts').length;
  return { status: 'reported', scored: false, value: `${accepts} of ${read.length} hosts read accept ${HYBRID_GROUP}`, date: read[0].at };
}

export const SCORED = ['certificate', 'passkey', 'accountSignature', 'roadmap'];

/** The venue's score: passes over the scored measures read; `not read` (never a number) when none was read. */
export function score(measures) {
  const read = SCORED.filter((m) => measures[m].status === 'pass' || measures[m].status === 'fail');
  if (!read.length) return 'not read';
  return { passed: read.filter((m) => measures[m].status === 'pass').length, read: read.length, of: SCORED.length };
}

// --- the run -----------------------------------------------------------------------------------------------------------

export async function scanVenue(venue, { hostOpts = {}, fetchImpl } = {}) {
  const hosts = [];
  for (const role of ['web', 'api', 'ws']) {
    for (const host of venue.hosts?.[role] ?? []) hosts.push(await scanHost(host, role, hostOpts));
  }
  const measures = {
    keyExchange: keyExchangeReport(hosts),
    certificate: certificateMeasure(hosts),
    passkey: await readPasskeyOptions(venue.passkeyOptionsUrl, fetchImpl),
    accountSignature: docsFact(venue.id, 'accountSignature', venue.facts?.accountSignature),
    roadmap: docsFact(venue.id, 'roadmap', venue.facts?.roadmap),
  };
  return { id: venue.id, name: venue.name, hosts, measures, score: score(measures) };
}

export async function runScan(config, opts = {}) {
  if (!clientOffersHybrid()) {
    throw new Error(`this Node's OpenSSL (${process.versions.openssl}) can't offer ${HYBRID_GROUP}: every venue would read as refusing it`);
  }
  // Every docs fact is checked before any host is reached, so a bad entry fails in a second, not after the scan.
  for (const v of config.venues) for (const f of ['accountSignature', 'roadmap']) docsFact(v.id, f, v.facts?.[f]);
  const venues = [];
  for (const v of config.venues) venues.push(await scanVenue(v, opts));
  return {
    index: 'post-quantum exposure of trading venues',
    method: 'tooling/pq-index/METHOD.md',
    ranAt: new Date().toISOString(),
    client: { node: process.version, openssl: process.versions.openssl, hybridGroup: HYBRID_GROUP },
    summary: {
      venues: venues.length,
      venuesRead: venues.filter((v) => v.hosts.some((h) => h.read)).length,
      hostsRead: venues.flatMap((v) => v.hosts).filter((h) => h.read).length,
      hosts: venues.flatMap((v) => v.hosts).length,
    },
    venues,
  };
}

const cell = (m) => (m.status === 'not read' ? `not read (${m.reason})` : `${m.status}: ${m.value}`).replaceAll('|', '/');

/** The result as a Markdown table: one row a venue, every measure with its status and value. */
export function markdown(result) {
  const rows = result.venues.map((v) => {
    const s = v.score === 'not read' ? 'not read' : `${v.score.passed} of ${v.score.read} read (of ${v.score.of})`;
    const m = v.measures;
    return `| ${v.name} | ${s} | ${cell(m.keyExchange)} | ${cell(m.certificate)} | ${cell(m.passkey)} | ${cell(m.accountSignature)} | ${cell(m.roadmap)} |`;
  });
  return [
    `### Post-quantum exposure index, ${result.ranAt}`,
    '',
    `${result.summary.venuesRead} of ${result.summary.venues} venues read (${result.summary.hostsRead} of ${result.summary.hosts} hosts). Method: \`${result.method}\`. Client: Node ${result.client.node}, OpenSSL ${result.client.openssl}.`,
    '',
    '| Venue | Score | Key exchange (not scored) | Certificate signature | PQ passkey | Account signature | PQ roadmap |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const venuesFile = arg('--venues', join(HERE, 'venues.json'));
  const out = arg('--out', join(HERE, 'results', `${new Date().toISOString().slice(0, 10)}.json`));
  const minRead = Number(arg('--min-read', '0'));
  const result = await runScan(JSON.parse(readFileSync(venuesFile, 'utf8')));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  const summary = arg('--summary');
  if (summary) appendFileSync(summary, markdown(result));
  for (const v of result.venues) {
    const s = v.score === 'not read' ? 'not read' : `${v.score.passed}/${v.score.read} read (of ${v.score.of})`;
    const kx = v.measures.keyExchange.value ?? `not read (${v.hosts.find((h) => !h.read)?.reason ?? ''})`;
    console.log(`${v.name.padEnd(12)} score ${s.padEnd(22)} cert ${(v.measures.certificate.value ?? 'not read').padEnd(28)} kx ${kx}`);
  }
  console.log(
    `\n${result.summary.venuesRead} of ${result.summary.venues} venues read (${result.summary.hostsRead} of ${result.summary.hosts} hosts) -> ${relative(process.cwd(), out)}`,
  );
  if (result.summary.venuesRead < minRead) {
    console.error(`pq-index: only ${result.summary.venuesRead} venues read; at least ${minRead} were required`);
    process.exit(1);
  }
}
