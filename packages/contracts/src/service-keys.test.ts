import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createNonceCache, createServiceSigner, createServiceVerifier, type Keyring } from './service-keys.js';

describe('createNonceCache', () => {
  it('rejects active replays, evicts expired entries (even out of order), and enforces maxEntries', () => {
    const cache = createNonceCache({ maxEntries: 3 });
    expect(cache.add('k1', 120, 100)).toBe('ok');
    expect(cache.add('k2', 110, 100)).toBe('ok');
    expect(cache.add('k3', 130, 100)).toBe('ok');
    expect(cache.size()).toBe(3);

    expect(cache.add('k1', 150, 105)).toBe('replay');
    expect(cache.add('k4', 150, 105)).toBe('full');

    // k2 expires at 110; k1 and k3 remain active
    expect(cache.add('k4', 150, 110)).toBe('ok');
    expect(cache.size()).toBe(3);
    expect(cache.add('k2', 160, 110)).toBe('full');

    // k1 expires at 120; k2 can be re-inserted cleanly once room opens
    expect(cache.add('k2', 160, 120)).toBe('ok');
    expect(cache.size()).toBe(3);
    expect(cache.add('k2', 170, 125)).toBe('replay');

    // After all expire, size drops to 1 on next insert
    expect(cache.add('fresh', 500, 200)).toBe('ok');
    expect(cache.size()).toBe(1);
  });
});

describe('createServiceVerifier', () => {
  // Catches: a region or a name said twice, which is signed as none and read as the first one.
  it('refuses a call that says one of its signed headers twice', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const x = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
    const keyring: Keyring = [{ kid: 'svc-trade.a', svc: 'svc-trade', use: 's2s', x }];
    const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
    const signer = createServiceSigner({ service: 'svc-trade', kid: 'svc-trade.a', privateKey: pkcs8, keyring });
    const url = new URL('http://svc-identity:4001/internal/x');
    const verify = (more: Record<string, string[]>) =>
      createServiceVerifier({ self: 'svc-identity', keyring, bootSecond: 0 }).verify({
        method: 'POST',
        url: url.pathname,
        headers: { ...signer.headers({ audience: 'svc-identity', method: 'POST', url, body: '{}' }), ...more },
        rawBody: { retained: true, bytes: Buffer.from('{}') },
      });
    expect(verify({})).toMatchObject({ status: 'accepted', service: 'svc-trade' });
    expect(verify({ 'x-intafaced-region': ['DE', 'FR'] })).toEqual({ status: 'rejected', reason: 'malformed' });
  });
});
