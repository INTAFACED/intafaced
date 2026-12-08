import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadEdgeEnv } from './testing/env-load-fixture.js';

/**
 * Blast-radius pin: the internet-facing process must not accept secrets that
 * would let a compromised edge call the money plane or open a data store.
 *
 * Nothing used to assert this. The property held only because a human reading
 * `env.ts` noticed the omissions — and a future merge could silently add
 * `INTERNAL_SERVICE_SECRET` without a failing suite (audit 2026-08-08).
 *
 * Each test loads the real `env.ts` the way the process does, with the host env
 * it names, and reads what the process would hold.
 */

const FORBIDDEN = {
  DATABASE_URL: 'postgres://edge:edge@127.0.0.1:5432/edge',
  NATS_URL: 'nats://127.0.0.1:4222',
  INTERNAL_SERVICE_SECRET: 'internal-service-secret-the-edge-must-not-hold',
};
const OWNERSHIP = 'identity-ownership-secret-at-least-32-chars';

afterEach(() => vi.unstubAllEnvs());

describe('svc-edge env schema blast radius', () => {
  it('does not accept DATABASE_URL, NATS_URL, or INTERNAL_SERVICE_SECRET', async () => {
    // Set in the host env, none of them reaches the process: the schema has no key for them.
    const env = await loadEdgeEnv(FORBIDDEN);
    for (const key of Object.keys(FORBIDDEN)) expect(env, key).not.toHaveProperty(key);
    expect(Object.values(env)).not.toContain(FORBIDDEN.INTERNAL_SERVICE_SECRET);
  });

  it('may hold IDENTITY_OWNERSHIP_SECRET for session live-check, never INTERNAL_SERVICE_SECRET', async () => {
    const env = await loadEdgeEnv({ ...FORBIDDEN, IDENTITY_OWNERSHIP_SECRET: OWNERSHIP });
    expect(env.IDENTITY_OWNERSHIP_SECRET).toBe(OWNERSHIP);
    expect(env).not.toHaveProperty('INTERNAL_SERVICE_SECRET');
    expect((await loadEdgeEnv()).IDENTITY_OWNERSHIP_SECRET).toBeUndefined();
    await expect(loadEdgeEnv({ IDENTITY_OWNERSHIP_SECRET: 'too-short' })).rejects.toThrow(/IDENTITY_OWNERSHIP_SECRET/);
  });

  it('may hold MATCHING_URL for halt-all consume, never INTERNAL_SERVICE_SECRET', async () => {
    const env = await loadEdgeEnv({ ...FORBIDDEN, MATCHING_URL: 'http://svc-matching:4020' });
    expect(env.MATCHING_URL).toBe('http://svc-matching:4020');
    expect(env).not.toHaveProperty('INTERNAL_SERVICE_SECRET');
    expect((await loadEdgeEnv()).MATCHING_URL).toBeUndefined();
  });
});
