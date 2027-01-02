import { expect, it } from 'vitest';
import { tradeEnvSchema } from './env.js';

const BASE = {
  APP_ENV: 'test',
  DATABASE_POOL_MAX: '2',
  DATABASE_URL: 'postgres://nobody@127.0.0.1:1/never-dialled',
  EDGE_PRINCIPAL_SECRET: 'an-env-test-edge-secret-that-is-long-enough',
  INTERNAL_SERVICE_SECRET: 'an-env-test-internal-secret-that-is-long-enough',
};

// Catches: a server whose settings leave these out starting without a word, and no stop ever following a fill there. Only the beta named them.
it('guards trades at the pace of the beta when nobody sets one, and only a plain 0 stops it', () => {
  for (const blank of [{}, { TRADE_PROTECTION_ENGINE_INTERVAL_MS: '', TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS: ' ' }])
    expect(tradeEnvSchema.parse({ ...BASE, ...blank })).toMatchObject({
      TRADE_PROTECTION_ENGINE_INTERVAL_MS: 1_000,
      TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS: 15_000,
      TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE: '8',
      TRADE_PROFIT_LOCK_READ_EVERY_MS: 300_000,
      TRADE_BUILDER_FEE_POSTER_INTERVAL_MS: 30_000,
      TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE: '3',
      TRADE_BUILDER_FEE_RECON_INTERVAL_MS: 3_600_000,
      TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE: '2',
    });
  const engine = (value: string) => tradeEnvSchema.safeParse({ ...BASE, TRADE_PROTECTION_ENGINE_INTERVAL_MS: value });
  expect(engine('0').data?.TRADE_PROTECTION_ENGINE_INTERVAL_MS).toBe(0);
  expect(engine('250').data?.TRADE_PROTECTION_ENGINE_INTERVAL_MS).toBe(250);
  for (const wrong of ['off', '1s', '-1', '1.5']) expect(engine(wrong).success).toBe(false);
});
