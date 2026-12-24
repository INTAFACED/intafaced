#!/usr/bin/env node
/**
 * RULER (branch only, never merged). The test stack's page over HTTP/2 and TLS, as the beta gives it: every request of an opening goes out at once, not six at a time.
 *   h2.mjs        serves until it is stopped, at the address `h2.mjs --where` prints
 */
import { createHash } from 'node:crypto';
import http from 'node:http';
import http2 from 'node:http2';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { localStackState, stackUrl } from '../scripts/local-test-facts.mjs';

const to = new URL(stackUrl('customer'));
const own = new URL(`https://${to.hostname}:${Number(to.port) + 7}`);
if (process.argv.includes('--where')) {
  console.log(own.origin);
  process.exit(0);
}
const folder = path.join(localStackState(), 'ruler-h2');
const [key, cert] = ['key.pem', 'cert.pem'].map((name) => path.join(folder, name));
if (!fs.existsSync(cert)) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'], { stdio: 'ignore' }); // prettier-ignore
}
// With this the browser trusts it. A page it doesn't trust keeps no files, and every opening would be a first one.
if (process.argv.includes('--key')) {
  const der = execFileSync('openssl', ['pkey', '-pubin', '-outform', 'der'], { input: execFileSync('openssl', ['x509', '-in', cert, '-pubkey', '-noout']) }); // prettier-ignore
  console.log(createHash('sha256').update(der).digest('base64'));
  process.exit(0);
}
const back = (value) => value?.replace(own.origin, to.origin);
const asked = (headers) => {
  const out = Object.fromEntries(Object.entries(headers).filter(([name]) => !name.startsWith(':')));
  out.host = to.host;
  if (out.origin) out.origin = back(out.origin);
  if (out.referer) out.referer = back(out.referer);
  return out;
};
/** What HTTP/2 doesn't know. */
const OLD = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection']);
/** Files go out packed, as the beta's do. */
const packed = new Map();
const PACKS = /javascript|css|html|json|svg/;
const server = http2.createSecureServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert), allowHTTP1: true }, (req, res) => {
  const up = http.request(
    { host: to.hostname, port: to.port, method: req.method, path: req.url, headers: asked(req.headers), agent: false },
    (got) => {
      const headers = Object.fromEntries(Object.entries(got.headers).filter(([name]) => !OLD.has(name)));
      if (typeof headers.location === 'string') headers.location = headers.location.replace(to.origin, own.origin);
      const packs = PACKS.test(headers['content-type'] ?? '') && !headers['content-encoding'] && /gzip/.test(req.headers['accept-encoding'] ?? '') && got.statusCode === 200 && req.method === 'GET'; // prettier-ignore
      if (!packs || /event-stream/.test(headers['content-type'])) return (res.writeHead(got.statusCode, headers), void got.pipe(res));
      delete headers['content-length'];
      headers['content-encoding'] = 'gzip';
      const file = req.url.startsWith('/assets/') ? req.url : null,
        kept = file && packed.get(file);
      if (kept) return (got.resume(), res.writeHead(200, headers), void res.end(kept));
      const parts = [];
      got.on('data', (part) => parts.push(part));
      got.on('end', () => {
        // beside the others: packing one answer must not hold back the next
        zlib.gzip(Buffer.concat(parts), { level: 5 }, (failed, all) => {
          if (failed || res.destroyed) return void res.destroy();
          if (file) packed.set(file, all);
          res.writeHead(200, headers);
          res.end(all);
        });
      });
    },
  );
  up.on('error', () => (res.headersSent ? res.end() : (res.writeHead(502), res.end())));
  res.on('close', () => up.destroy());
  req.pipe(up);
});
// the live prices: a WebSocket, passed on as it is
server.on('upgrade', (req, socket, head) => {
  const up = net.connect(Number(to.port), to.hostname, () => {
    const lines = Object.entries(asked(req.headers)).map(([name, value]) => `${name}: ${value}`);
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
    up.write(head);
    socket.pipe(up).pipe(socket);
  });
  for (const one of [up, socket]) one.on('error', () => (up.destroy(), socket.destroy()));
});
server.on('sessionError', () => undefined);
server.listen(Number(own.port), own.hostname, () => console.log(own.origin));
