/**
 * The post-quantum exposure scan (#12995), against TLS servers this test starts on loopback: one that refuses the hybrid
 * group is recorded as refusing it, one that offers it as accepting, an untrusted path as not read; and the readers of
 * certificates, WebAuthn options and docs facts. No outside host is reached.
 * Run: node --test tooling/pq-index/scan.test.mjs   (needs the openssl command, to make the test certificate)
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import tls from 'node:tls';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Loaded, not imported: before #12995 there was no scan, and each test below then fails by its own assertion saying so.
const scan = await import('./scan.mjs').catch(() => null);
function need() {
  assert.ok(scan, 'tooling/pq-index/scan.mjs is missing: there is no post-quantum exposure scan of venues (#12995)');
  return scan;
}

let dir;
let key;
let cert;
const servers = [];

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'pq-index-'));
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-days',
      '1',
      '-keyout',
      join(dir, 'key.pem'),
      '-out',
      join(dir, 'cert.pem'),
      '-subj',
      '/O=PQ index test/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost',
    ],
    { stdio: 'ignore' },
  );
  key = readFileSync(join(dir, 'key.pem'));
  cert = readFileSync(join(dir, 'cert.pem'));
});

after(() => {
  for (const s of servers) s.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A TLS server on loopback offering only `groups`; resolves the options scanHost needs to reach it. */
async function server(groups) {
  const srv = tls.createServer({ key, cert, ecdhCurve: groups }, (s) => s.end());
  servers.push(srv);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { connectHost: '127.0.0.1', port: srv.address().port, ca: [cert], timeoutMs: 5_000 };
}

test("this Node can offer the hybrid group, so a refusal is the server's, never the client's", () => {
  const { clientOffersHybrid } = need();
  assert.equal(clientOffersHybrid(), true);
});

test('a host that refuses X25519MLKEM768 is recorded as refusing it, with its certificate still read', async () => {
  const { scanHost } = need();
  const h = await scanHost('localhost', 'api', await server('X25519'));
  assert.equal(h.read, true);
  assert.equal(h.keyExchange.hybrid, 'refuses');
  assert.match(h.keyExchange.detail, /^ERR_SSL_/);
  assert.equal(h.certificate.name, 'ecdsa-with-SHA256');
  assert.equal(h.certificate.postQuantum, false);
  assert.equal(h.certificate.issuer, 'PQ index test');
  assert.match(h.source, /^TLS handshake to localhost:\d+$/);
  assert.ok(!Number.isNaN(Date.parse(h.at)));
});

test('a host that offers X25519MLKEM768 is recorded as accepting it', async () => {
  const { HYBRID_GROUP, scanHost } = need();
  const h = await scanHost('localhost', 'web', await server(`${HYBRID_GROUP}:X25519`));
  assert.equal(h.keyExchange.hybrid, 'accepts');
  assert.equal(h.keyExchange.group, HYBRID_GROUP);
  assert.equal(h.keyExchange.protocol, 'TLSv1.3');
});

test('a path whose certificate the public roots do not trust is not read, and the venue gets no score', async () => {
  const { HYBRID_GROUP, scanVenue } = need();
  const { ca: _ownCa, ...opts } = await server(`${HYBRID_GROUP}:X25519`);
  const v = await scanVenue(
    { id: 'x', name: 'X', hosts: { web: ['localhost'] }, passkeyOptionsUrl: null, facts: { accountSignature: null, roadmap: null } },
    { hostOpts: opts },
  );
  assert.equal(v.hosts[0].read, false);
  assert.match(v.hosts[0].reason, /SELF_SIGNED|UNABLE_TO_VERIFY|CERT/);
  assert.equal(v.hosts[0].keyExchange.hybrid, 'not read');
  assert.equal(v.measures.keyExchange.status, 'not read');
  assert.equal(v.measures.certificate.status, 'not read');
  assert.equal(v.measures.passkey.status, 'not read');
  assert.equal(v.score, 'not read');
});

test('a venue read over TLS is scored on what was read: a classical certificate fails, the rest stay not read', async () => {
  const { HYBRID_GROUP, markdown, scanVenue } = need();
  const opts = await server('X25519');
  const v = await scanVenue(
    {
      id: 'x',
      name: 'X',
      hosts: { web: ['localhost'], api: ['localhost'] },
      passkeyOptionsUrl: null,
      facts: { accountSignature: null, roadmap: null },
    },
    { hostOpts: opts },
  );
  assert.equal(v.measures.keyExchange.scored, false);
  assert.equal(v.measures.keyExchange.value, `0 of 2 hosts read accept ${HYBRID_GROUP}`);
  assert.equal(v.measures.certificate.status, 'fail');
  assert.equal(v.measures.certificate.value, 'ecdsa-with-SHA256');
  assert.deepEqual(v.score, { passed: 0, read: 1, of: 4 });
  const table = markdown({
    ranAt: 'now',
    method: 'METHOD.md',
    client: { node: 'v', openssl: 'o' },
    summary: { venues: 1, venuesRead: 1, hosts: 2, hostsRead: 2 },
    venues: [v],
  });
  assert.match(
    table,
    /\| X \| 0 of 1 read \(of 4\) \| reported: 0 of 2 hosts read accept X25519MLKEM768 \| fail: ecdsa-with-SHA256 \| not read \(/,
  );
});

test('the certificate reader names an ML-DSA signature as post-quantum', () => {
  const { certSignatureAlgorithm } = need();
  // SEQUENCE { SEQUENCE {} (tbs), SEQUENCE { OID 2.16.840.1.101.3.4.3.18 }, BIT STRING {} }
  const oid = [0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x12];
  const der = Buffer.from([0x30, 2 + 2 + oid.length + 2, 0x30, 0x00, 0x30, oid.length, ...oid, 0x03, 0x00]);
  assert.deepEqual(certSignatureAlgorithm(der), { oid: '2.16.840.1.101.3.4.3.18', name: 'ML-DSA-65', postQuantum: true });
  assert.throws(() => certSignatureAlgorithm(Buffer.from([0x04, 0x00])), /no outer SEQUENCE/);
});

test('WebAuthn options pass only when they offer ML-DSA (COSE -48, -49 or -50)', () => {
  const { passkeyFromOptions } = need();
  assert.equal(passkeyFromOptions({ publicKey: { pubKeyCredParams: [{ type: 'public-key', alg: -49 }, { alg: -7 }] } }).status, 'pass');
  const classical = passkeyFromOptions({ pubKeyCredParams: [{ alg: -7 }, { alg: -257 }] });
  assert.equal(classical.status, 'fail');
  assert.equal(classical.value, 'no ML-DSA algorithm offered (COSE -7, -257)');
  assert.equal(passkeyFromOptions({ challenge: 'x' }).status, 'not read');
});

test('a docs fact without a source and date is refused; with them it scores', () => {
  const { docsFact, score } = need();
  assert.equal(docsFact('v', 'roadmap', null).status, 'not read');
  assert.throws(() => docsFact('v', 'accountSignature', { scheme: 'secp256k1 ECDSA', postQuantum: false }), /https source/);
  const sig = docsFact('v', 'accountSignature', {
    scheme: 'secp256k1 ECDSA',
    postQuantum: false,
    source: 'https://example.org/docs',
    date: '2026-12-04',
  });
  assert.deepEqual(sig, { status: 'fail', value: 'secp256k1 ECDSA', source: 'https://example.org/docs', date: '2026-12-04' });
  const road = docsFact('v', 'roadmap', {
    published: true,
    link: 'https://example.org/pq',
    source: 'https://example.org/pq',
    date: '2026-12-04',
  });
  assert.equal(road.status, 'pass');
  assert.deepEqual(score({ certificate: { status: 'fail' }, passkey: { status: 'not read' }, accountSignature: sig, roadmap: road }), {
    passed: 1,
    read: 3,
    of: 4,
  });
});

test('a bad docs fact stops the run before any host is reached', async () => {
  const { runScan } = need();
  await assert.rejects(
    runScan({ venues: [{ id: 'bad', name: 'Bad', hosts: { web: ['unreachable.invalid'] }, facts: { roadmap: { published: true } } }] }),
    /bad\.facts\.roadmap needs an https source/,
  );
});

test('the committed venue list reads: at least 10 venues, each with a host, and every docs fact valid', () => {
  const { docsFact } = need();
  const { venues } = JSON.parse(readFileSync(new URL('./venues.json', import.meta.url), 'utf8'));
  assert.ok(venues.length >= 10, `${venues.length} venues`);
  assert.equal(new Set(venues.map((v) => v.id)).size, venues.length);
  for (const v of venues) {
    assert.ok(
      ['web', 'api', 'ws'].some((r) => v.hosts[r]?.length),
      `${v.id} has no host`,
    );
    for (const f of ['accountSignature', 'roadmap']) docsFact(v.id, f, v.facts[f]);
  }
});
