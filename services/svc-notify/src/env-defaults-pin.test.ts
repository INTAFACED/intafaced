import { beforeAll, describe, expect, it } from 'vitest';
import { MAX_GATEWAY_TIMEOUT_MS } from './channel-store.js';

const BASE = {
  DATABASE_URL: 'postgres://svc_notify:svc_notify@localhost:5432/intafaced_notify_test',
  DATABASE_POOL_MAX: '10',
  EDGE_PRINCIPAL_SECRET: 'e'.repeat(40),
  SERVICE_NAME: 'svc-notify',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let envSchema: any;

beforeAll(async () => {
  Object.assign(process.env, BASE);
  ({ envSchema } = await import('./env.js'));
});

describe('NOTIFY_VERIFY_TTL_MINUTES unpublished pin', () => {
  it('unset is unpublished — never 15', () => {
    const result = envSchema.safeParse({ ...BASE });
    expect(result.success).toBe(true);
    expect(result.data.NOTIFY_VERIFY_TTL_MINUTES).toBeUndefined();
  });

  it('blank is unpublished', () => {
    const result = envSchema.safeParse({ ...BASE, NOTIFY_VERIFY_TTL_MINUTES: '' });
    expect(result.success).toBe(true);
    expect(result.data.NOTIFY_VERIFY_TTL_MINUTES).toBeUndefined();
  });

  it('refuses outside 1–120', () => {
    expect(envSchema.safeParse({ ...BASE, NOTIFY_VERIFY_TTL_MINUTES: '0' }).success).toBe(false);
    expect(envSchema.safeParse({ ...BASE, NOTIFY_VERIFY_TTL_MINUTES: '121' }).success).toBe(false);
  });
});

describe('NOTIFY_GATEWAY_TIMEOUT_MS default pin', () => {
  it('refuses outside 250–MAX_GATEWAY_TIMEOUT_MS (not bus ack_wait)', () => {
    expect(envSchema.safeParse({ ...BASE, NOTIFY_GATEWAY_TIMEOUT_MS: '100' }).success).toBe(false);
    expect(envSchema.safeParse({ ...BASE, NOTIFY_GATEWAY_TIMEOUT_MS: '30000' }).success).toBe(false);
    expect(envSchema.safeParse({ ...BASE, NOTIFY_GATEWAY_TIMEOUT_MS: String(MAX_GATEWAY_TIMEOUT_MS + 1) }).success).toBe(false);
    expect(envSchema.safeParse({ ...BASE, NOTIFY_GATEWAY_TIMEOUT_MS: String(MAX_GATEWAY_TIMEOUT_MS) }).success).toBe(true);
  });
});
