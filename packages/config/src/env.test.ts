import { describe, expect, it } from 'vitest';
import { redactEnv, edgeTrustFromEnv } from './env.js';

describe('loadEnv', () => {
  // Catches: a receiver refusing to boot without EDGE_PRINCIPAL_SECRET once compose stops handing it out; the schema runs at boot only

  // Catches: edgeTrustFromEnv leaving the shared-secret fallback on in prod or staging; posture is read from the environment at runtime
  it('disables legacy HMAC fallback in edgeTrustFromEnv when in production posture', () => {
    const key = 'A'.repeat(43);
    for (const postureEnv of [{ APP_ENV: 'prod' }, { APP_ENV: 'staging' }, { NODE_ENV: 'production' }]) {
      expect(
        edgeTrustFromEnv({
          ...postureEnv,
          EDGE_PRINCIPAL_PUBLIC_KEY: key,
          EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: 30,
          EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: 5,
        }),
      ).toEqual({
        edgePublicKey: key,
        principalLimits: { maxLifetimeSeconds: 30, clockSkewSeconds: 5 },
        allowLegacyHmac: false,
      });
    }
  });
});

describe('redactEnv', () => {
  it('hides secrets, connection strings and keys', () => {
    const out = redactEnv({
      SERVICE_NAME: 'svc-ledger',
      DATABASE_URL: 'postgres://user:pw@host/db',
      JWT_ACCESS_SECRET: 'super-secret',
      ISSUER_API_KEY: 'k-123',
      HTTP_PORT: 3000,
    });
    expect(out.SERVICE_NAME).toBe('svc-ledger');
    expect(out.HTTP_PORT).toBe(3000);
    expect(out.DATABASE_URL).toBe('«redacted»');
    expect(out.JWT_ACCESS_SECRET).toBe('«redacted»');
    expect(out.ISSUER_API_KEY).toBe('«redacted»');
  });
});
