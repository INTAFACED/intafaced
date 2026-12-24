import { expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import type { KeyRateLimit } from '@intafaced/contracts/api-rate-limits';
import { decideGateway } from './gateway-plane.js';
import { KeyBuckets } from './rate-bucket.js';

const HOST = 'sandbox.example';
const PERSON = '11111111-1111-4111-8111-111111111111';
const limit: KeyRateLimit = { tier: 'base', burst: 5, refillPerMinute: 60, user: { burst: 5, refillPerMinute: 60 } };

function call(keyEnv: 'live' | 'sandbox', host: string, keyRateLimit: KeyRateLimit | null = limit) {
  const principal: Principal = {
    userId: PERSON,
    sub: PERSON,
    sid: PERSON,
    kid: 'key-1',
    scopes: ['pay:read'],
    key_env: keyEnv,
    tier: 'none',
    mfa: false,
    expiresAt: new Date(2_000_000),
  };
  return decideGateway({
    pathname: '/api/pay/payments',
    method: 'GET',
    principal,
    buckets: new KeyBuckets(),
    keyRateLimit,
    costs: [{ route: '* /api/pay/*', cost: 1 }] as never,
    now: 1_000_000,
    host,
    sandboxHosts: new Set([HOST]),
  });
}

// Catches: a test key that works on the live address, or a live key on the test one; only a browser walk sent a key to the wrong address.
it('a key works only on the address of its own environment', async () => {
  expect(await call('live', 'api.example')).toMatchObject({ allow: true, sandbox: false });
  expect(await call('sandbox', HOST)).toMatchObject({ allow: true, sandbox: true });
  for (const refused of [await call('sandbox', 'api.example'), await call('live', HOST)]) {
    expect(refused).toMatchObject({ allow: false, status: 403, body: { error: { data: { intafacedCode: 'env.mismatch' } } } });
  }
});

// Catches: a key running without any limit while its limit is not set.
it('a key whose limit is not set is refused, never unlimited', async () => {
  expect(await call('live', 'api.example', null)).toMatchObject({ allow: false, status: 503, body: { code: 'edge.limits_unset' } });
});
