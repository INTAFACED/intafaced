#!/usr/bin/env node
/**
 * Slim static-site and reverse-proxy server for the local test stack's Customer,
 * invitation and apex sites. Kept dependency-free of the stack orchestrator so
 * the standalone Customer process runs in ~18 MB PSS instead of importing
 * service definitions, chain/venue helpers and build tooling.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  apiSecurityHeaders,
  lookSecurityHeaders,
  securityHeaders,
  voiceSecurityHeaders,
} from '../../apps/customer/deployment/render-security-headers.mjs';
import { withTestBanner } from '../../apps/customer/deployment/test-banner.mjs';
import { defaultVoiceAssetsDir } from '../voice/prepare-assets.mjs';
import { localStackState, STACK_PORTS } from './local-test-facts.mjs';
import { olderFiles } from './older-files.mjs';
import { apiEncoding, encodedFiles, hasAtHand, nextVersions, sendEncoded } from './static-encoding.mjs';

const SITE_SCRIPT = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(SITE_SCRIPT), '..', '..');
const STATE = localStackState();
const PORTS = STACK_PORTS;
const HOST = '127.0.0.1';
const CUSTOMER_ORIGIN = `http://${HOST}:${PORTS.customer}`;
const INVITATION_ORIGIN = `http://${HOST}:${PORTS.invitation}`;
const APEX_ORIGIN = `http://${HOST}:${PORTS.apex}`;
const TEST_WALLET_PROVIDER_CLIENT_PATH = '/__test-wallet-provider';

const SITE_PATHS = {
  customerDist: path.join(REPO, 'apps', 'customer', 'dist'),
  invitationDist: path.join(REPO, 'apps', 'invitation', 'dist'),
  customerDistFile: path.join(STATE, 'customer-dist.json'),
  hostReceipt: path.join(STATE, 'host-dispatch.json'),
  apexDist: path.join(STATE, 'apex-test'),
  older: path.join(STATE, 'older-files'),
  cspViolations: path.join(STATE, 'csp-violations.jsonl'),
};

export const CUSTOMER_DIST_ENV = 'LOCAL_STACK_CUSTOMER_DIST';
export const HOST_RECEIPT_PATH = '/host-dispatch.json';
export const WS_UPSTREAM_REFUSAL = {
  code: 'ws.upstream_unset',
  key: 'CUSTOMER_WS_URL',
  message: 'CUSTOMER_WS_URL is not wired. The Customer server has no WebSocket upstream.',
};

export const insideDir = (dir, file) => file === dir || file.startsWith(dir + path.sep);

export function publicOrigin(env = process.env) {
  const raw = env.LOCAL_STACK_PUBLIC_ORIGIN?.trim();
  if (!raw) return null;
  let url = null;
  try {
    url = new URL(raw);
  } catch {}
  if (!url || url.protocol !== 'https:' || url.origin !== raw)
    throw new Error(`LOCAL_STACK_PUBLIC_ORIGIN must be one https origin like https://beta.example.com, not "${raw}"`);
  return url.origin;
}

export function checkCustomerDist(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return { error: 'no folder given' };
  if (!path.isAbsolute(raw)) return { error: `the folder must be an absolute path starting with "/" (got "${raw}")` };
  const dir = path.resolve(raw);
  let real;
  try {
    real = fs.realpathSync(dir);
    if (!fs.statSync(real).isDirectory()) return { error: `${dir} is not a folder` };
  } catch {
    return { error: `${dir} does not exist` };
  }
  let home = os.homedir();
  try {
    home = fs.realpathSync(home);
  } catch {}
  if (!real.startsWith(home + path.sep))
    return { error: `${dir} is not inside your home folder (${home}); only folders under it are allowed` };
  const hidden = path
    .relative(home, real)
    .split(path.sep)
    .find((seg) => seg.startsWith('.'));
  if (hidden) return { error: `${dir} is inside a hidden folder (${hidden}); those are never served` };
  try {
    if (!fs.statSync(path.join(real, 'index.html')).isFile()) throw new Error('not a file');
    if (!insideDir(real, fs.realpathSync(path.join(real, 'index.html')))) throw new Error('index.html points outside');
  } catch {
    return { error: `${dir} has no index.html, so it is not a built Customer app` };
  }
  if (fs.existsSync(path.join(real, 'package.json')))
    return { error: `${dir} contains package.json, so it looks like a source folder, not a build output` };
  return { dir: real };
}

export function customerDistChoice() {
  const env = process.env[CUSTOMER_DIST_ENV];
  if (env !== undefined && env !== '') return { source: 'env', raw: env };
  try {
    return { source: 'saved', raw: JSON.parse(fs.readFileSync(SITE_PATHS.customerDistFile, 'utf8')).path };
  } catch (e) {
    if (e?.code === 'ENOENT') return { source: 'own' };
    return { source: 'saved', raw: undefined };
  }
}

export function activeCustomerDist() {
  const c = customerDistChoice();
  if (c.source === 'own') return { source: 'own', dir: SITE_PATHS.customerDist };
  const v = checkCustomerDist(c.raw);
  return v.error ? { source: c.source, error: v.error } : { source: c.source, dir: v.dir };
}

export function describeCustomerDist() {
  const a = activeCustomerDist();
  if (a.source === 'own') return `customer app: this checkout's own build (${SITE_PATHS.customerDist})`;
  const from = a.source === 'env' ? `${CUSTOMER_DIST_ENV} in your shell` : 'saved by "customer-dist"';
  if (a.error) return `customer app: OVERRIDE UNUSABLE (${from}): ${a.error}. Fix it or run: pnpm local:stack customer-dist --clear`;
  return `customer app: ${a.dir}  (override, ${from}; never rebuilt or overwritten)`;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json',
};

function indexWithBanner(dist, site) {
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  return site === SITES.customer ? html : withTestBanner(html, {});
}

/** /walk-away as nginx.conf serves it: the page by its one name, a 404 for any other, and never the app. */
function serveWalkAwayPage(dist, rel, req, res) {
  const file = path.join(dist, 'walk-away.html');
  if (rel !== 'walk-away' || !fs.existsSync(file)) {
    res.writeHead(404, lookSecurityHeaders());
    return void res.end();
  }
  const html = fs.readFileSync(file);
  res.writeHead(200, { ...lookSecurityHeaders(), 'content-type': MIME['.html'], 'content-length': html.length });
  res.end(req.method === 'HEAD' ? undefined : html);
}

/** /pay/<code> as nginx.conf serves it: one page for whoever opens a link, and never the app. */
function servePayPage(dist, security, req, res) {
  const file = path.join(dist, 'pay.html');
  const found = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const headers = { ...security, 'cache-control': 'no-store', 'content-type': MIME['.html'] };
  res.writeHead(found ? 200 : 404, found ? { ...headers, 'content-length': found.length } : headers);
  res.end(found && req.method !== 'HEAD' ? found : undefined);
}

const API_SECURITY = apiSecurityHeaders();
const VOICE_SECURITY = voiceSecurityHeaders();

/** /voice/* as nginx.conf serves it: isolated worker CSP, streaming (no 190 MB RAM buffer), 404 when absent. */
function serveVoiceAsset(dist, rel, req, res) {
  const m = /^voice\/([A-Za-z0-9._-]+)$/.exec(rel);
  if (!m) {
    res.writeHead(404, { ...VOICE_SECURITY, 'cache-control': 'no-store' });
    return void res.end();
  }
  const name = m[1];
  const roots = [path.join(dist, 'voice'), defaultVoiceAssetsDir()];
  let found = null;
  for (const root of roots) {
    const candidate = path.join(root, name);
    try {
      const realRoot = fs.realpathSync(root);
      const realFile = fs.realpathSync(candidate);
      if (insideDir(realRoot, realFile) && fs.statSync(realFile).isFile()) {
        found = realFile;
        break;
      }
    } catch {}
  }
  if (!found) {
    res.writeHead(404, { ...VOICE_SECURITY, 'cache-control': 'no-store' });
    return void res.end();
  }
  const st = fs.statSync(found);
  res.writeHead(200, {
    ...VOICE_SECURITY,
    'content-type': MIME[path.extname(found)] ?? 'application/octet-stream',
    'content-length': st.size,
    'cache-control': staticCacheControl(`/voice/${name}`),
  });
  if (req.method === 'HEAD') return void res.end();
  const stream = fs.createReadStream(found);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}
const HL_TESTNET_READ_ORIGIN = 'https://api.hyperliquid-testnet.xyz';
const CSP_REPORT_PATH = '/__csp-report';

export function customerSecurityHeaders(env = process.env) {
  const readOrigins = [HL_TESTNET_READ_ORIGIN, HL_TESTNET_READ_ORIGIN.replace('https:', 'wss:')];
  const walletReads = (env.LOCAL_STACK_USER_VENUE ?? '').trim() === 'hl-testnet' ? ` ${readOrigins.join(' ')}` : '';
  return securityHeaders({
    mediaSrc: "'self' blob:",
    connectSrc: `'self' http://localhost:${PORTS.edge}${walletReads}`,
    reportUri: CSP_REPORT_PATH,
  });
}

export const SITES = {
  customer: {
    label: 'Customer',
    origin: CUSTOMER_ORIGIN,
    dist: () => activeCustomerDist(),
    older: path.join(SITE_PATHS.older, 'customer'),
    headers: () => customerSecurityHeaders(),
  },
  invitation: {
    label: 'invitation',
    origin: INVITATION_ORIGIN,
    dist: () => ({ dir: SITE_PATHS.invitationDist, error: null }),
    older: path.join(SITE_PATHS.older, 'invitation'),
    headers: () => ({}),
  },
  apex: { label: 'apex', origin: APEX_ORIGIN, dist: () => ({ dir: SITE_PATHS.apexDist, error: null }), headers: () => ({}), noApi: true },
};

/** An address as our own log may show it: whose server, and which part of it. The rest can open what somebody is asked to pay. */
function loggedAddress(value) {
  const text = String(value ?? '');
  const at = URL.parse(text);
  if (!at?.host) return /^[a-z-]{0,20}:?$/.test(text) ? text : '…'; // "inline", "eval", "data:"
  const parts = at.pathname.split('/').slice(1);
  const ours = ['assets', 'brand', 'coins', 'voice'].includes(parts[0]);
  const path = ours ? parts.join('/') : parts.map((part) => (/^[a-z-]{0,24}$/.test(part) ? part : '…')).join('/');
  return `${at.origin}/${path}`.slice(0, 300);
}

export function cspReportRows(body, at = new Date().toISOString()) {
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed) ? parsed.map((r) => r?.body ?? r) : [parsed?.['csp-report'] ?? parsed];
  return list
    .filter((r) => r && typeof r === 'object')
    .map((r) => ({
      at,
      directive: String(r['effective-directive'] ?? r.effectiveDirective ?? r['violated-directive'] ?? '').slice(0, 80),
      blocked: loggedAddress(r['blocked-uri'] ?? r.blockedURL),
      page: loggedAddress(r['document-uri'] ?? r.documentURL),
      source: loggedAddress(r['source-file'] ?? r.sourceFile),
      line: Number(r['line-number'] ?? r.lineNumber ?? 0) || 0,
      sample: String(r['script-sample'] ?? r.sample ?? '').slice(0, 80),
    }));
}

export function apiCacheControl() {
  return 'no-store';
}

export function staticCacheControl(pathname) {
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  if (pathname.startsWith('/coins/')) return 'public, max-age=86400'; // as apps/customer/nginx.conf says it: else every opening asks for every coin's picture again
  if (pathname.startsWith('/voice/')) return 'public, max-age=86400';
  if (pathname.startsWith('/brand/') || pathname === '/manifest.webmanifest') return 'public, max-age=3600';
  return 'no-store';
}

const CLIENT_SIGNING_HEADERS = new Set(['x-intafaced-request-timestamp', 'x-intafaced-request-nonce', 'x-intafaced-request-signature']);

export function forwardedFor(incoming, peer, behindFront) {
  const prior = (Array.isArray(incoming) ? incoming.join(', ') : String(incoming ?? '')).trim();
  return behindFront && prior ? `${prior}, ${peer}` : peer;
}

export function proxyHeaders(req, { upgrade = false } = {}) {
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const lk = k.toLowerCase();
    if (['connection', 'keep-alive', 'transfer-encoding', 'upgrade'].includes(lk) && !upgrade) continue;
    if ((lk.startsWith('x-intafaced-') && !CLIENT_SIGNING_HEADERS.has(lk)) || lk.startsWith('x-service-')) continue;
    headers[k] = v;
  }
  headers['x-forwarded-for'] = forwardedFor(req.headers['x-forwarded-for'], req.socket.remoteAddress ?? HOST, publicOrigin() !== null);
  headers['x-forwarded-proto'] = 'http';
  return headers;
}

export function serveCustomer(port = PORTS.customer, site = SITES.customer) {
  const edge = { host: HOST, port: PORTS.edge };
  const wsRaw = site === SITES.customer ? (process.env.CUSTOMER_WS_URL ?? '').trim() : '';
  const wsUrl = wsRaw ? new URL(wsRaw) : null;
  const wsUpstream = wsUrl ? { host: wsUrl.hostname, port: Number(wsUrl.port) || 80 } : null;
  const security = site.headers();
  const encoded = encodedFiles();
  const older = site.older ? olderFiles(site.older) : null;
  const send = (res, status, type, body, extra = {}) => {
    res.writeHead(status, {
      ...security,
      'content-type': type,
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
      ...extra,
    });
    res.end(body);
  };
  const server = http.createServer((req, res) => {
    const host = req.headers.host ?? '';
    if (host !== `${HOST}:${port}` && host !== `localhost:${port}`) {
      res.writeHead(403);
      return void res.end();
    }
    const url = new URL(req.url, site.origin);
    const p = url.pathname;

    if (p === CSP_REPORT_PATH && site === SITES.customer) {
      if (req.method !== 'POST') return send(res, 405, 'text/plain; charset=utf-8', 'method not allowed');
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 64 * 1024) req.destroy();
      });
      req.on('end', () => {
        const rows = cspReportRows(body);
        try {
          if (rows.length) {
            fs.mkdirSync(path.dirname(SITE_PATHS.cspViolations), { recursive: true });
            fs.appendFileSync(SITE_PATHS.cspViolations, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
          }
        } catch (error) {
          console.error(`CSP report not recorded (${error.message}); csp-report cannot see it`);
        }
        for (const r of rows) console.error(`CSP violation: ${r.directive} blocked ${r.blocked || '(inline)'} on ${r.page}`);
        send(res, 204, 'text/plain; charset=utf-8', '');
      });
      return;
    }
    if (p === '/api' || p === '/ws' || (site.noApi && p.startsWith('/api/')))
      return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    if (p.startsWith('/ws/')) {
      if (!wsUpstream) return send(res, 503, 'application/json', JSON.stringify(WS_UPSTREAM_REFUSAL));
      const up = http.request(
        { ...wsUpstream, method: req.method, path: req.url.slice('/ws'.length), headers: proxyHeaders(req) },
        (ur) => {
          res.writeHead(ur.statusCode ?? 502, { ...ur.headers, ...API_SECURITY, 'cache-control': 'no-store' });
          ur.pipe(res);
        },
      );
      up.on('error', () =>
        res.headersSent ? res.destroy() : send(res, 502, 'application/json', JSON.stringify({ error: 'ws_unreachable' })),
      );
      return void req.pipe(up);
    }
    if (site === SITES.customer && p.startsWith(`${TEST_WALLET_PROVIDER_CLIENT_PATH}/`)) {
      const rest = req.url.slice(TEST_WALLET_PROVIDER_CLIENT_PATH.length);
      if (!/^\/client\/[a-z]+$/.test(rest) || req.method !== 'POST')
        return send(res, 404, 'application/json', JSON.stringify({ error: 'not_found' }));
      const up = http.request(
        { host: HOST, port: PORTS['test-wallet-provider'], method: 'POST', path: rest, headers: { 'content-type': 'application/json' } },
        (ur) => {
          res.writeHead(ur.statusCode ?? 502, { ...API_SECURITY, 'content-type': 'application/json', 'cache-control': 'no-store' });
          ur.pipe(res);
        },
      );
      up.on('error', () =>
        res.headersSent ? res.destroy() : send(res, 502, 'application/json', JSON.stringify({ error: 'provider_unreachable' })),
      );
      return void req.pipe(up);
    }
    if (p.startsWith('/api/')) {
      const up = http.request({ ...edge, method: req.method, path: req.url, headers: proxyHeaders(req) }, (ur) => {
        const status = ur.statusCode ?? 502;
        const { encoding, vary } = apiEncoding(req.method, status, ur.headers, req.headers['accept-encoding']);
        const headers = { ...ur.headers, ...API_SECURITY, 'cache-control': apiCacheControl() };
        if (vary) headers.vary = ur.headers.vary ? `${ur.headers.vary}, Accept-Encoding` : 'Accept-Encoding';
        if (encoding) {
          delete headers['content-length'];
          headers['content-encoding'] = encoding;
        }
        res.writeHead(status, headers);
        if (encoding) sendEncoded(ur, encoding, res);
        else ur.pipe(res);
      });
      up.on('error', () =>
        res.headersSent ? res.destroy() : send(res, 502, 'application/json', JSON.stringify({ error: 'edge_unreachable' })),
      );
      return void req.pipe(up);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain; charset=utf-8', 'method not allowed');

    const active = site.dist();
    if (active.error) {
      return send(
        res,
        503,
        'text/plain; charset=utf-8',
        `The Customer folder override is unusable: ${active.error}\nFix it, or run: pnpm local:stack customer-dist --clear`,
      );
    }
    const dist = active.dir;

    if (site === SITES.customer && p === HOST_RECEIPT_PATH) {
      if (!fs.existsSync(SITE_PATHS.hostReceipt)) return send(res, 404, 'text/plain; charset=utf-8', 'no host dispatch receipt');
      return send(res, 200, MIME['.json'], fs.readFileSync(SITE_PATHS.hostReceipt, 'utf8'));
    }

    let decoded;
    try {
      decoded = decodeURIComponent(p);
    } catch {
      return send(res, 400, 'text/plain; charset=utf-8', 'bad request');
    }
    const rel = path.normalize(decoded).replace(/^([/\\])+/, '');
    const file = path.join(dist, rel);
    if (rel.split(path.sep).some((seg) => seg.startsWith('.'))) return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    if (site === SITES.customer && /^walk-away(?:\.html)?(?:\/|$)/.test(rel)) return serveWalkAwayPage(dist, rel, req, res);
    if (site === SITES.customer && rel.startsWith('pay/')) return servePayPage(dist, security, req, res);
    if (site.label === 'Customer' && (rel === 'voice' || rel.startsWith('voice/'))) return serveVoiceAsset(dist, rel, req, res);
    let target = null;
    if (insideDir(dist, file) && rel !== '' && rel !== 'index.html') {
      try {
        const real = fs.realpathSync(file);
        if (!insideDir(dist, real)) return send(res, 404, 'text/plain; charset=utf-8', 'not found');
        if (fs.statSync(real).isFile()) target = real;
      } catch {}
    }
    if (!target && p.startsWith('/assets/')) target = older?.file(rel.slice('assets/'.length)) ?? null;
    if (target) {
      const versions = older ? nextVersions(p) : null;
      const has = versions ? hasAtHand(req.headers) : null;
      const answer = async () => {
        const whole = await encoded.read(target, req.headers['accept-encoding']);
        const body = has && whole.vary ? await encoded.difference(target, has, older.body, whole.body) : null;
        return body ? { ...whole, body, encoding: 'dcz' } : whole;
      };
      return void answer().then(
        ({ body, encoding, vary }) => {
          res.writeHead(200, {
            ...security,
            'content-type': MIME[path.extname(target)] ?? 'application/octet-stream',
            'content-length': body.length,
            // A difference is for this one browser: whoever hasn't the same older file couldn't read it.
            'cache-control': encoding === 'dcz' ? 'private, max-age=31536000, immutable' : staticCacheControl(p),
            ...(encoding ? { 'content-encoding': encoding } : {}),
            ...(vary ? { vary: versions ? 'Accept-Encoding, Available-Dictionary' : 'Accept-Encoding' } : {}),
            ...(vary && versions ? { 'use-as-dictionary': versions } : {}),
          });
          res.end(req.method === 'HEAD' ? undefined : body);
        },
        () => send(res, 404, 'text/plain; charset=utf-8', 'not found'),
      );
    }
    if (p.startsWith('/assets/')) return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    let html;
    try {
      html = indexWithBanner(dist, site);
    } catch {
      return send(res, 503, 'text/plain; charset=utf-8', `No ${site.label} build found in ${dist}. Run: pnpm local:stack --rebuild`);
    }
    res.writeHead(200, {
      ...security,
      'content-type': MIME['.html'],
      'content-length': Buffer.byteLength(html),
      'cache-control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : html);
  });
  server.on('upgrade', (req, socket, head) => {
    // A browser may hang up while its line is still being opened. With nobody listening, that error ends this whole server, for everybody.
    let up = null;
    socket.on('error', () => up?.destroy());
    const refuse = (status, reason, payload) => {
      const body = JSON.stringify(payload);
      socket.end(
        `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
      );
    };
    const host = req.headers.host ?? '';
    if (host !== `${HOST}:${port}` && host !== `localhost:${port}`) return refuse(403, 'Forbidden', { error: 'foreign_host' });
    if (!wsUpstream) return refuse(503, 'Service Unavailable', WS_UPSTREAM_REFUSAL);
    if (!req.url.startsWith('/ws/')) return refuse(404, 'Not Found', { error: 'not_found' });
    up = http.request({
      ...wsUpstream,
      method: req.method,
      path: req.url.slice('/ws'.length),
      headers: proxyHeaders(req, { upgrade: true }),
    });
    up.on('upgrade', (ur, upSocket, upHead) => {
      const lines = [`HTTP/1.1 ${ur.statusCode} ${ur.statusMessage}`];
      for (let i = 0; i < ur.rawHeaders.length; i += 2) lines.push(`${ur.rawHeaders[i]}: ${ur.rawHeaders[i + 1]}`);
      socket.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (upHead.length) socket.write(upHead);
      if (head.length) upSocket.write(head);
      upSocket.pipe(socket).pipe(upSocket);
      upSocket.on('error', () => socket.destroy());
      socket.on('error', () => upSocket.destroy());
    });
    up.on('response', (ur) => {
      const chunks = [];
      ur.on('data', (chunk) => chunks.push(chunk));
      ur.on('end', () => {
        const body = Buffer.concat(chunks);
        const lines = [`HTTP/1.1 ${ur.statusCode} ${ur.statusMessage}`];
        for (let i = 0; i < ur.rawHeaders.length; i += 2) {
          if (/^(transfer-encoding|content-length|connection)$/i.test(ur.rawHeaders[i])) continue;
          lines.push(`${ur.rawHeaders[i]}: ${ur.rawHeaders[i + 1]}`);
        }
        lines.push(`Content-Length: ${body.length}`, 'Connection: close');
        socket.end(Buffer.concat([Buffer.from(`${lines.join('\r\n')}\r\n\r\n`), body]));
      });
    });
    up.on('error', () => refuse(502, 'Bad Gateway', { error: 'ws_unreachable' }));
    up.end();
  });
  server.listen(port, HOST, () => {
    const active = site.dist();
    const builtAt = fs.statSync(path.join(active.dir ?? '', 'index.html'), { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (!active.error) void encoded.warm(path.join(active.dir, 'assets'), { since: builtAt - 10 * 60_000 });
  });
  return server;
}

function runningAsCli() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(SITE_SCRIPT);
  } catch {
    return false;
  }
}

if (runningAsCli()) {
  const [cmd = '__serve-customer', ...rest] = process.argv.slice(2);
  if (cmd === '__serve-customer') serveCustomer(Number(rest[0]) || PORTS.customer);
  else if (cmd === '__serve-invitation') serveCustomer(PORTS.invitation, SITES.invitation);
  else if (cmd === '__serve-apex') serveCustomer(PORTS.apex, SITES.apex);
  else {
    process.stderr.write(`local-test-site: unknown command "${cmd}"\n`);
    process.exit(2);
  }
}
