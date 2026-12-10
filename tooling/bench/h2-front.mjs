/**
 * THE BENCH'S HTTP/2 FRONT (project-state#4570): the desk open bench's phone reaches the Customer app the way the beta's
 * testers do. The beta is served through Cloudflare, which speaks HTTP/2 (and offers HTTP/3) over TLS to the browser;
 * the LOCAL TEST stack's Customer server speaks plain HTTP/1.1, where Chromium opens at most six connections to the host
 * and queues every other request behind them. This front terminates TLS with a throwaway certificate, speaks HTTP/2 to
 * the browser and passes each request to the stack's Customer server unchanged, as Cloudflare passes it to the beta's.
 *
 * The browser must trust the certificate, not merely ignore its error: Chromium keeps nothing in its HTTP cache from a
 * host whose certificate it ignored, which would make every warm open a cold one. So the front gives the SPKI hash for
 * Chromium's `--ignore-certificate-errors-spki-list`, the switch Chromium's own page-replay tooling uses for this.
 *
 * WebSockets: Chromium opens a WebSocket over its own HTTP/1.1 connection unless the server offers RFC 8441's extended
 * CONNECT, which this front does not, so `allowHTTP1` takes the upgrade and pipes it to the stack, as a tunnel does.
 *
 * Requests reach the stack with its own host and origin (the edge's allowed origins name the stack's Customer address),
 * so the stack sees what it sees without the front. Loopback only; TEST stack only.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/** Headers HTTP/2 forbids or that name one hop's connection; never passed either way. */
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'http2-settings', 'te']);

/** The request headers passed to the stack: the browser's, less the pseudo and hop headers, with the stack's host and origin. */
export function upstreamHeaders(headers, upstream, front) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (k.startsWith(':') || HOP.has(k)) continue;
    out[k] = v;
  }
  out.host = upstream.host;
  if (typeof out.origin === 'string' && out.origin === front.origin) out.origin = upstream.origin;
  if (typeof out.referer === 'string' && out.referer.startsWith(`${front.origin}/`))
    out.referer = upstream.origin + out.referer.slice(front.origin.length);
  return out;
}

/** The response headers passed to the browser: the stack's, less the hop headers, a Location on the stack's host moved to the front. */
export function downstreamHeaders(headers, upstream, front) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (HOP.has(k)) continue;
    out[k] = v;
  }
  if (typeof out.location === 'string' && out.location.startsWith(upstream.origin))
    out.location = front.origin + out.location.slice(upstream.origin.length);
  return out;
}

/** A throwaway self-signed certificate for 127.0.0.1 and localhost, and its SPKI hash as Chromium reads it. */
export function throwawayCertificate() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-bench-h2-'));
  try {
    const keyFile = path.join(dir, 'key.pem');
    const certFile = path.join(dir, 'cert.pem');
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-days',
        '2',
        '-subj',
        '/CN=127.0.0.1',
        '-addext',
        'subjectAltName=IP:127.0.0.1,DNS:localhost',
        '-keyout',
        keyFile,
        '-out',
        certFile,
      ],
      { stdio: 'ignore' },
    );
    const key = fs.readFileSync(keyFile);
    const cert = fs.readFileSync(certFile);
    const spki = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
    return { key, cert, spki: crypto.createHash('sha256').update(spki).digest('base64') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Starts the front on a free loopback port before `upstreamOrigin` (the stack's Customer address, http://host:port).
 * Returns its origin, the SPKI hash for Chromium and `close()`.
 */
export async function startH2Front(upstreamOrigin) {
  const up = new URL(upstreamOrigin);
  if (up.protocol !== 'http:') throw new Error(`the HTTP/2 front passes to an http:// stack, not ${upstreamOrigin}`);
  const upstream = { origin: up.origin, host: up.host, hostname: up.hostname, port: Number(up.port || 80) };
  const { key, cert, spki } = throwawayCertificate();
  const front = { origin: '' };
  const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });

  const server = http2.createSecureServer({ key, cert, allowHTTP1: true });
  server.on('request', (req, res) => {
    const pass = http.request(
      {
        agent,
        hostname: upstream.hostname,
        port: upstream.port,
        method: req.method,
        path: req.url,
        headers: upstreamHeaders(req.headers, upstream, front),
      },
      (ur) => {
        res.writeHead(ur.statusCode ?? 502, downstreamHeaders(ur.headers, upstream, front));
        ur.pipe(res);
      },
    );
    pass.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('the bench front could not reach the stack');
      } else res.destroy();
    });
    req.pipe(pass);
  });
  // A WebSocket's upgrade (HTTP/1.1 through allowHTTP1): the request line and headers go to the stack as they came, then
  // both sockets are joined.
  server.on('upgrade', (req, socket, head) => {
    const s = net.connect(upstream.port, upstream.hostname, () => {
      const headers = { ...req.headers, host: upstream.host };
      if (headers.origin === front.origin) headers.origin = upstream.origin;
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (const [k, v] of Object.entries(headers)) for (const one of [v].flat()) lines.push(`${k}: ${one}`);
      s.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head?.length) s.write(head);
      s.pipe(socket);
      socket.pipe(s);
    });
    const end = () => {
      s.destroy();
      socket.destroy();
    };
    s.on('error', end);
    socket.on('error', end);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, upstream.hostname, resolve);
  });
  front.origin = `https://${upstream.hostname}:${server.address().port}`;
  return {
    origin: front.origin,
    spki,
    close: () =>
      new Promise((resolve) => {
        agent.destroy();
        server.close(() => resolve());
        // Open HTTP/2 sessions and tunnels hold close() until they end; the bench is done with them.
        setTimeout(resolve, 2_000).unref();
      }),
  };
}
