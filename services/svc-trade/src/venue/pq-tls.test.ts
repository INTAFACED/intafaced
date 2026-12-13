import { readFileSync } from 'node:fs';
import tls from 'node:tls';
import { afterEach, describe, expect, it } from 'vitest';

const PSK = Buffer.alloc(32, 7);
const SUITE = 'TLS_AES_128_GCM_SHA256';
const servers: tls.Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

async function serverWith(ecdhCurve: string): Promise<number> {
  const server = tls.createServer({ pskCallback: () => PSK, ecdhCurve, minVersion: 'TLSv1.3', ciphers: SUITE }, (s) => s.end());
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return (server.address() as { port: number }).port;
}

function groupOf(info: tls.EphemeralKeyInfo | object | null): string | undefined {
  return info && 'name' in info ? info.name : undefined;
}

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
});
