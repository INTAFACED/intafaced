import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';

const CERT_DAYS = 30;
const DAY_MS = 24 * 3600 * 1000;

export function certValidUntil(pem) {
  try {
    return Date.parse(new X509Certificate(pem).validTo) || 0;
  } catch {
    return 0;
  }
}

export function ensureTestCert(dir, { now = Date.now(), run = spawnSync } = {}) {
  const key = path.join(dir, 'team-tls.key');
  const cert = path.join(dir, 'team-tls.crt');
  if (fs.existsSync(key) && fs.existsSync(cert) && certValidUntil(fs.readFileSync(cert, 'utf8')) - now > DAY_MS) return { key, cert };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const r = run(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-keyout',
      key,
      '-out',
      cert,
      '-days',
      String(CERT_DAYS),
      '-subj',
      '/CN=LOCAL TEST team console',
      '-addext',
      'subjectAltName=IP:127.0.0.1,DNS:localhost',
    ],
    { encoding: 'utf8' },
  );
  if (r.error || r.status !== 0) throw new Error(`team-tls: openssl could not make the TEST certificate: ${r.error?.message ?? r.stderr}`);
  fs.chmodSync(key, 0o600);
  fs.chmodSync(cert, 0o600);
  return { key, cert };
}

export function serveTeamTls({ host, port, target, key, cert }) {
  const base = new URL(target);
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    const to = new URL(req.url ?? '/', base);
    if (to.origin !== base.origin) return res.writeHead(400, { 'content-type': 'text/plain' }).end('team-tls: path only\n');
    res.writeHead(308, { location: to.href, 'cache-control': 'no-store' }).end();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

export function httpsGetTrusting(url, certPath, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const req = https.get(url, { ca: fs.readFileSync(certPath), timeout: timeoutMs }, (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0, location: res.headers.location });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve({ status: 0 }));
  });
}
