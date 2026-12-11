import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv, serviceEnvSchema } from './env.js';

const validServiceEnv = {
  SERVICE_NAME: 'svc-ledger',
  DATABASE_URL: 'postgres://svc_ledger:svc_ledger@localhost:5432/intafaced',
  DATABASE_POOL_MAX: '10',
};

describe('loadEnv', () => {
  it.each(['', ' ', '\t\n'])('refuses an explicitly blank NATS_URL (%j)', (NATS_URL) => {
    expect(() => loadEnv(serviceEnvSchema, { ...validServiceEnv, NATS_URL })).toThrow(EnvError);
  });




});

