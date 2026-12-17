import { describe, expect, it } from 'vitest';
import {
  EnvError,
  loadEnv,
  redactEnv,
  serviceEnvSchema,
  authEnvSchema,
  edgeEnvSchema,
  edgeTrustFromEnv,
  internalServiceEnvSchema,
} from './env.js';

const validServiceEnv = {
  SERVICE_NAME: 'svc-ledger',
  DATABASE_URL: 'postgres://svc_ledger:svc_ledger@localhost:5432/intafaced',
  DATABASE_POOL_MAX: '10',
};

describe('loadEnv', () => {
  it.each(['', ' ', '\t\n'])('refuses an explicitly blank NATS_URL (%j)', (NATS_URL) => {
    expect(() => loadEnv(serviceEnvSchema, { ...validServiceEnv, NATS_URL })).toThrow(EnvError);
  });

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

  it('reads the edge public key and limits, and leaves a missing limit unset', () => {
    const key = 'A'.repeat(43);
    const secret = 'a'.repeat(32);
    expect(edgeTrustFromEnv(loadEnv(edgeEnvSchema, { EDGE_PRINCIPAL_SECRET: secret }))).toEqual({});
    expect(
      edgeTrustFromEnv(
        loadEnv(edgeEnvSchema, {
          EDGE_PRINCIPAL_SECRET: secret,
          EDGE_PRINCIPAL_PUBLIC_KEY: key,
          EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '60',
          EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: '5',
        }),
      ),
    ).toEqual({ edgePublicKey: key, principalLimits: { maxLifetimeSeconds: 60, clockSkewSeconds: 5 } });
    expect(edgeTrustFromEnv(loadEnv(edgeEnvSchema, { EDGE_PRINCIPAL_SECRET: secret, EDGE_PRINCIPAL_PUBLIC_KEY: key }))).toEqual({
      edgePublicKey: key,
    });
    expect(() => loadEnv(edgeEnvSchema, { EDGE_PRINCIPAL_SECRET: secret, EDGE_PRINCIPAL_PUBLIC_KEY: 'short' })).toThrow(EnvError);
  });

  // Catches: a receiver refusing to boot without EDGE_PRINCIPAL_SECRET once compose stops handing it out (#12633); the schema runs at boot only
  it('boots a receiver on EDGE_PRINCIPAL_PUBLIC_KEY and limits alone without EDGE_PRINCIPAL_SECRET', () => {
    const key = 'A'.repeat(43);
    const loaded = loadEnv(edgeEnvSchema, {
      EDGE_PRINCIPAL_PUBLIC_KEY: key,
      EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '30',
      EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: '5',
    });
    expect(loaded.EDGE_PRINCIPAL_SECRET).toBeUndefined();
    expect(edgeTrustFromEnv(loaded)).toEqual({
      edgePublicKey: key,
      principalLimits: { maxLifetimeSeconds: 30, clockSkewSeconds: 5 },
    });
  });

  // Catches: edgeTrustFromEnv leaving the shared-secret fallback on in prod or staging (#12633); posture is read from the environment at runtime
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
