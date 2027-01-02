import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv, redactEnv, authEnvSchema, edgeEnvSchema, edgeTrustFromEnv, internalServiceEnvSchema } from './env.js';

describe('loadEnv', () => {
  it('refuses a weak JWT signing key', () => {
    expect(() => loadEnv(authEnvSchema, { JWT_ACCESS_SECRET: 'short' })).toThrow(EnvError);
    expect(() => loadEnv(authEnvSchema, { JWT_ACCESS_SECRET: 'a'.repeat(32) })).not.toThrow();
  });

  it('refuses a missing or short EDGE_PRINCIPAL_SECRET', () => {
    for (const source of [{}, { EDGE_PRINCIPAL_SECRET: 'short' }]) {
      try {
        loadEnv(edgeEnvSchema, source);
        expect.unreachable('should have thrown');
      } catch (e) {
        expect(e).toBeInstanceOf(EnvError);
        expect((e as EnvError).issues.some((i) => i.startsWith('EDGE_PRINCIPAL_SECRET'))).toBe(true);
      }
    }
    expect(() => loadEnv(edgeEnvSchema, { EDGE_PRINCIPAL_SECRET: 'a'.repeat(32) })).not.toThrow();
  });

  it('refuses a missing or short INTERNAL_SERVICE_SECRET', () => {
    for (const source of [{}, { INTERNAL_SERVICE_SECRET: 'short' }]) {
      try {
        loadEnv(internalServiceEnvSchema, source);
        expect.unreachable('should have thrown');
      } catch (e) {
        expect(e).toBeInstanceOf(EnvError);
        expect((e as EnvError).issues.some((i) => i.startsWith('INTERNAL_SERVICE_SECRET'))).toBe(true);
      }
    }
    expect(() => loadEnv(internalServiceEnvSchema, { INTERNAL_SERVICE_SECRET: 'a'.repeat(32) })).not.toThrow();
  });

  it('with keys of their own, each start makes a word that nobody else knows', () => {
    const word = (source: Record<string, unknown>) => loadEnv(internalServiceEnvSchema, source).INTERNAL_SERVICE_SECRET;
    const keyed = { S2S_AUTH_MODE: 'keypair', INTERNAL_SERVICE_SECRET: '' };
    expect(word(keyed)).toMatch(/^[0-9a-f]{64}$/);
    expect(word(keyed)).not.toBe(word(keyed));
    for (const mode of ['off', 'dual', undefined]) expect(() => word({ S2S_AUTH_MODE: mode })).toThrow(EnvError);
  });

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
