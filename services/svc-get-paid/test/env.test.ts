import { afterEach, expect, it, vi } from 'vitest';
import { readSettings } from '../src/env.js';

afterEach(() => vi.unstubAllEnvs());
const ALL = {
  NODE_ENV: 'development',
  APP_ENV: 'dev',
  DATABASE_URL: 'postgres://a:b@127.0.0.1:1/c',
  GET_PAID_RPC_URL: 'http://127.0.0.1:1',
  GET_PAID_TOKEN: `0x${'d0'.repeat(20)}`,
  GET_PAID_PRACTICE: 'on',
  IDENTITY_URL: 'http://127.0.0.1:2',
  PROTOCOL_URL: 'http://127.0.0.1:3',
  INTERNAL_SERVICE_SECRET: 'x'.repeat(32),
  GET_PAID_MONEY_URL: 'http://127.0.0.1:4',
};
const reads = (more: Record<string, string> = {}) => {
  for (const [name, value] of Object.entries({ ...ALL, ...more })) vi.stubEnv(name, value);
  return readSettings();
};

// Catches: a room that is open while nobody counts what the other parts of the app have promised from the same wallets.
it('doesn’t start anywhere without the one that knows what the wallets have promised', () => {
  expect(reads().moneyUrl).toBe(ALL.GET_PAID_MONEY_URL);
  const places: Record<string, string>[] = [{}, { APP_ENV: 'staging' }, { APP_ENV: 'test' }, { NODE_ENV: 'production' }];
  for (const where of places) expect(() => reads({ ...where, GET_PAID_MONEY_URL: '' })).toThrow('get_paid.money_unset');
});
