/**
 * A Node service's outgoing TLS agrees the hybrid post-quantum key exchange X25519MLKEM768 where the far end has it,
 * and a classical group exactly as before where it does not (intafaced#12935). svc-trade's calls to the venue go out
 * through Node's own TLS with its defaults (`fetch`, undici), so these connections take the defaults too: no
 * `ecdhCurve` is set on the client.
 *
 * Node 24 reports the group a connection agreed (`getEphemeralKeyInfo`); Node 22 agrees the same group on OpenSSL 3.5 but
 * reports none, so these tests read only on Node 24 or later (`.node-version`).
 *
 * The loopback servers speak TLS 1.3 with a pre-shared key, so no certificate is needed; the key exchange is agreed as
 * on any connection. The last test makes a real handshake with the venue, `api.hyperliquid.xyz`.
 */
import { readFileSync } from 'node:fs';
import tls from 'node:tls';
import { afterEach, describe, expect, it } from 'vitest';

const PSK = Buffer.alloc(32, 7);
const SUITE = 'TLS_AES_128_GCM_SHA256';
const servers: tls.Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

/** A loopback TLS 1.3 server that agrees only the groups `ecdhCurve` names. */
async function serverWith(ecdhCurve: string): Promise<number> {
  const server = tls.createServer({ pskCallback: () => PSK, ecdhCurve, minVersion: 'TLSv1.3', ciphers: SUITE }, (s) => s.end());
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return (server.address() as { port: number }).port;
}

/** The agreed group's name; Node types the reply as `EphemeralKeyInfo | object | null` (`{}` when it has none). */
function groupOf(info: tls.EphemeralKeyInfo | object | null): string | undefined {
  return info && 'name' in info ? info.name : undefined;
}

/** The group a client with Node's default key exchange agrees with the server on `port`. */
function agreedWith(port: number): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: '127.0.0.1', port, ciphers: SUITE, pskCallback: () => ({ psk: PSK, identity: 'test' }) }, () => {
      expect(socket.getProtocol()).toBe('TLSv1.3');
      resolve(groupOf(socket.getEphemeralKeyInfo()));
      socket.end();
    });
    socket.on('error', reject);
  });
}

const repo = (path: string) => readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');

describe('outgoing TLS from a Node service (#12935)', () => {
  it('ships and tests on Node 24 or later, the Node whose TLS these tests read', () => {
    const majors = [
      Number(repo('.node-version').trim().split('.')[0]),
      ...['Dockerfile', 'apps/customer/Dockerfile'].flatMap((f) => [...repo(f).matchAll(/^FROM\s+node:(\d+)/gm)].map((m) => Number(m[1]))),
    ];
    expect(majors.length).toBeGreaterThan(2);
    for (const major of majors) expect(major).toBeGreaterThanOrEqual(24);
  });

  it('runs on an OpenSSL with ML-KEM (3.5 or later)', () => {
    const [major = 0, minor = 0] = process.versions.openssl.split('.').map(Number);
    expect(major * 100 + minor, `OpenSSL ${process.versions.openssl}`).toBeGreaterThanOrEqual(305);
  });

  it('agrees X25519MLKEM768 with a far end that has it', async () => {
    expect(await agreedWith(await serverWith('X25519MLKEM768:X25519'))).toBe('X25519MLKEM768');
  });

  it('agrees X25519, as before, with a far end that has no ML-KEM', async () => {
    expect(await agreedWith(await serverWith('X25519'))).toBe('X25519');
  });

  it('agrees P-256, as before, with a far end that has only P-256', async () => {
    expect(await agreedWith(await serverWith('prime256v1'))).toBe('prime256v1');
  });

  // The group is settled by the server's hello, before its certificate is checked. The certificate must check, except
  // that it reads as expired or not yet valid when the run's clock is moved (CI's "a year ahead" runs this too, with the
  // venue's real certificate). Nothing is sent on the connection.
  it('agrees X25519MLKEM768 with the venue, api.hyperliquid.xyz, over the internet', async () => {
    const { group, authorized, error } = await new Promise<{ group?: string; authorized: boolean; error?: string }>((resolve, reject) => {
      const socket = tls.connect(
        { host: 'api.hyperliquid.xyz', port: 443, servername: 'api.hyperliquid.xyz', rejectUnauthorized: false, timeout: 10_000 },
        () => {
          resolve({
            group: groupOf(socket.getEphemeralKeyInfo()),
            authorized: socket.authorized,
            error: socket.authorizationError?.toString(),
          });
          socket.end();
        },
      );
      socket.on('timeout', () => socket.destroy(new Error('timed out')));
      socket.on('error', reject);
    });
    if (!authorized) expect(error).toMatch(/^(CERT_HAS_EXPIRED|CERT_NOT_YET_VALID)$/);
    expect(group).toBe('X25519MLKEM768');
  }, 20_000);
});
