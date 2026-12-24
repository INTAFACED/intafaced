#!/usr/bin/env node
/**
 * RULER (branch only, never merged). The test stack's page over HTTP/2 and TLS, as the beta gives it: every request of an opening goes out at once, not six at a time.
 *   h2.mjs        serves until it is stopped, at the address `h2.mjs --where` prints
 */
import http from 'node:http';
import http2 from 'node:http2';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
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
const agent = new http.Agent({ keepAlive: true, maxSockets: 256 });
const server = http2.createSecureServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert), allowHTTP1: true }, (req, res) => {
  const up = http.request(
    { host: to.hostname, port: to.port, method: req.method, path: req.url, headers: asked(req.headers), agent },
    (got) => {
      const headers = Object.fromEntries(Object.entries(got.headers).filter(([name]) => !OLD.has(name)));
      if (typeof headers.location === 'string') headers.location = headers.location.replace(to.origin, own.origin);
      res.writeHead(got.statusCode, headers);
      got.pipe(res);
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
