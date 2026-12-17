import { describe, expect, it } from 'vitest';
import { EDGE_PRINCIPAL_REFUSE_CODE, EdgePostureError, assertEdgePosture } from './edge-posture.js';
import { loadEnv, edgeEnvSchema } from './env.js';

const secret = 'a-real-looking-edge-secret-0123456789abcdef';
const key = 'A'.repeat(43);

describe('edge posture (#12633)', () => {
  it('refuses a prod or staging service that verifies forwarded principals with the shared secret alone', () => {
    for (const APP_ENV of ['prod', 'staging']) {
      expect(() => assertEdgePosture({ APP_ENV, EDGE_PRINCIPAL_SECRET: secret })).toThrow(EdgePostureError);
      expect(() => loadEnv(edgeEnvSchema, { APP_ENV, EDGE_PRINCIPAL_SECRET: secret })).toThrow(EDGE_PRINCIPAL_REFUSE_CODE);
    }
  });

  it('boots a prod service holding the edge public key, and svc-edge holding the private key', () => {
    expect(() => assertEdgePosture({ APP_ENV: 'prod', EDGE_PRINCIPAL_PUBLIC_KEY: key })).not.toThrow();
    expect(() => assertEdgePosture({ APP_ENV: 'prod', EDGE_PRINCIPAL_SECRET: secret, EDGE_PRINCIPAL_PUBLIC_KEY: key })).not.toThrow();
    expect(() => assertEdgePosture({ APP_ENV: 'prod', EDGE_PRINCIPAL_SECRET: secret, EDGE_PRINCIPAL_PRIVATE_KEY: key })).not.toThrow();
  });

  it('leaves dev, test and services without edge trust alone', () => {
    expect(() => assertEdgePosture({ APP_ENV: 'test', EDGE_PRINCIPAL_SECRET: secret })).not.toThrow();
    expect(() => assertEdgePosture({ APP_ENV: 'dev', EDGE_PRINCIPAL_SECRET: secret })).not.toThrow();
    expect(() => assertEdgePosture({ APP_ENV: 'prod' })).not.toThrow();
  });
});
